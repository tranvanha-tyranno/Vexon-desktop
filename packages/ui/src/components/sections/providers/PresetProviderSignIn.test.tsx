import { afterAll, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';

const browser = new Window({ url: 'http://localhost' });
browser.localStorage.setItem('homeDirectory', '/home/fixture');
browser.localStorage.setItem('lastDirectory', '/home/fixture/project');
const descriptors = new Map<string, PropertyDescriptor | undefined>();
for (const [name, value] of Object.entries({
  window: browser, document: browser.document, navigator: browser.navigator, localStorage: browser.localStorage,
  HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node, Event: browser.Event,
  CustomEvent: browser.CustomEvent, MutationObserver: browser.MutationObserver, getComputedStyle: browser.getComputedStyle.bind(browser),
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { value, configurable: true });
}
const network = spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ home: '/home/fixture' }));
const { createRoot } = await import('react-dom/client');
const { I18nProvider } = await import('@/lib/i18n');
const { PresetProviderSignIn } = await import('./PresetProviderSignIn');

afterAll(async () => {
  network.mockRestore();
  await browser.happyDOM.close();
  for (const [name, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

const email = 'reader@example.com';
const renderForm = async (run: (host: HTMLElement) => Promise<void>) => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let connected = false;
  try {
    await act(async () => root.render(<I18nProvider>
      <PresetProviderSignIn directory={null} onConnected={() => { connected = true; }} />
    </I18nProvider>));
    await enter(host, email);
    await run(host);
    expect(connected).toBe(false);
  } finally {
    act(() => root.unmount());
    host.remove();
  }
};

const enter = (host: HTMLElement, value: string) => act(async () => {
  const input = host.querySelector('input');
  if (!input) throw new Error('Missing input');
  Object.getOwnPropertyDescriptor(browser.HTMLInputElement.prototype, 'value')?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});

const submit = (host: HTMLElement) => act(async () => {
  const button = host.querySelector<HTMLButtonElement>('button[type=submit]');
  if (!button || button.disabled) throw new Error('Cannot submit');
  button.click();
});

test('the submitted email stays locked until the sign-in request settles', async () => {
  let respond: (reply: Response) => void = () => {};
  const pending = new Promise<Response>((resolve) => { respond = resolve; });
  network.mockImplementation(async () => pending);
  await renderForm(async (host) => {
    await submit(host);
    const input = host.querySelector<HTMLInputElement>('input[type=email]');
    expect(input?.disabled).toBe(true);
    await act(async () => respond(Response.json({ code: 'gateway_unreachable' }, { status: 502 })));
    expect(input?.disabled).toBe(false);
    expect(input?.value).toBe(email);
  });
});

for (const [step, scenario, reply, notice] of [
  ['login', 'uncertain delivery', () => Response.json({ code: 'code_delivery_unknown' }, { status: 502 }), null],
  ['register', 'uncertain delivery', () => Response.json({ code: 'code_delivery_unknown' }, { status: 502 }), null],
  ['login', 'an admin send cooldown', () => Response.json({ code: 'too_many_requests', retryAfterSeconds: 47 }, { status: 429 }), '47 seconds'],
  ['register', 'a proxy cooldown', () => new Response('', { status: 429, headers: { 'Retry-After': '31' } }), '31 seconds'],
  ['login', 'a cooldown without a delay', () => new Response('', { status: 429 }), 'Too many attempts'],
  ['login', 'a runtime timeout', () => { throw new DOMException('late', 'TimeoutError'); }, null],
  ['register', 'a socket timeout', () => { throw new TypeError('fetch failed', { cause: { code: 'ETIMEDOUT' } }); }, null],
  ['register', 'an HTTP timeout', () => new Response('Gateway Timeout', { status: 504 }), null],
] as const) {
  test(`${step} after ${scenario} allows verification without claiming delivery or replaying the send`, async () => {
    const paths: string[] = [];
    let verified = false;
    network.mockImplementation(async (input, init) => {
      const path = new URL(String(input), 'http://localhost').pathname;
      if (!path.startsWith('/api/provider/presets/')) return Response.json({});
      paths.push(path);
      if (path.endsWith(`/${step}`)) return reply();
      if (path.endsWith('/login')) return Response.json({ status: 'account-not-found', email });
      const body = JSON.parse(String(init?.body));
      verified = body.email === email && body.code === '0'.repeat(6);
      return Response.json({ code: 'invalid_code' }, { status: 401 });
    });
    await renderForm(async (host) => {
      await submit(host);
      if (step === 'register') await submit(host);
      expect(host.querySelector('input[inputmode=numeric]')).not.toBeNull();
      expect(host.querySelector<HTMLButtonElement>('button[type=submit]')?.disabled).toBe(true);
      expect(host.textContent).toContain('could not confirm');
      expect(host.textContent).toContain(email);
      expect(host.textContent).not.toContain('on its way');
      expect(host.textContent).not.toContain('Account created');
      await enter(host, '0'.repeat(6));
      if (notice) expect(host.textContent).toContain(notice);
      expect(verified).toBe(false);
      await submit(host);
      expect(verified).toBe(true);
      expect(host.textContent).toContain('did not match');
      expect(host.textContent).not.toContain('on its way');
      expect(paths).toEqual((step === 'register' ? ['login', 'register', 'verify'] : ['login', 'verify'])
        .map((action) => `/api/provider/presets/${action}`));
    });
  });
}

test('a verification cooldown stays on the confirmed code step and does not request another code', async () => {
  const paths: string[] = [];
  network.mockImplementation(async (input) => {
    const path = new URL(String(input), 'http://localhost').pathname;
    if (!path.startsWith('/api/provider/presets/')) return Response.json({});
    paths.push(path);
    if (path.endsWith('/login')) return Response.json({ status: 'code-sent' });
    return Response.json({ code: 'too_many_requests', retryAfterSeconds: 18 }, { status: 429 });
  });
  await renderForm(async (host) => {
    await submit(host);
    await enter(host, '0'.repeat(6));
    await submit(host);
    expect(host.textContent).toContain('18 seconds');
    expect(host.textContent).toContain('on its way');
    expect(host.textContent).not.toContain('could not confirm');
    expect(paths).toEqual(['/api/provider/presets/login', '/api/provider/presets/verify']);
  });
});
