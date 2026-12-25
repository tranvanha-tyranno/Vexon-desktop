import { describe, expect, test } from 'bun:test';
import { configureRuntimeUrlResolver, getRuntimeUrlResolver, setRuntimeUrlResolver } from '@/lib/runtime-url';
import { serveTestHttp } from '@/lib/test-http-server';
import { registerVexonAccount, requestVexonCode, verifyVexonCode } from './vexon-sign-in';

const email = ' Reader@Example.com ';
const code = '0'.repeat(6);
const login = () => requestVexonCode(email);
const register = () => registerVexonAccount(email);
const verify = () => verifyVexonCode(email, code);

const withRuntime = async (handler: Parameters<typeof serveTestHttp>[0], run: () => Promise<void>) => {
  const previous = getRuntimeUrlResolver();
  const runtime = await serveTestHttp(handler);
  try {
    configureRuntimeUrlResolver({ apiBaseUrl: new URL('/instance', runtime.url).toString() });
    await run();
  } finally {
    setRuntimeUrlResolver(previous);
    runtime.close();
  }
};

describe('Vexon sign-in through the active runtime', () => {
  test('sends normalized JSON, handles an account created elsewhere and keeps partial verification results', async () => {
    const answers = [
      { status: 'account-not-found', email: 'reader@example.com' },
      { status: 'code-sent', created: false },
      {
        status: 'connected',
        providers: [{ providerID: 'vexon-custom', key: 'fixture' }],
        failed: [{ providerID: 'vexon-codex', error: 'No models', reason: 'empty_models' }],
      },
    ];
    const paths: string[] = [];
    const bodies: string[] = [];
    await withRuntime(async (req, res) => {
      paths.push(`${req.method} ${req.url}`);
      let body = '';
      for await (const chunk of req) body += chunk;
      bodies.push(body);
      res.end(JSON.stringify(answers[paths.length - 1]));
    }, async () => {
      expect(await login()).toMatchObject(answers[0]);
      expect(await register()).toMatchObject(answers[1]);
      expect(await verify()).toMatchObject(answers[2]);
    });
    expect(paths).toEqual(['login', 'register', 'verify'].map((step) => `POST /instance/api/provider/presets/${step}`));
    const address = { email: 'reader@example.com' };
    expect(bodies.slice(0, 2).map((body) => JSON.parse(body))).toEqual([address, address]);
    expect(JSON.parse(bodies[2]).code === code && JSON.parse(bodies[2]).email === address.email).toBe(true);
  });

  for (const [name, run, payload] of [
    ['login with an unknown status', login, { status: 'ok' }],
    ['login missing the address', login, { status: 'account-not-found' }],
    ['login for a different address', login, { status: 'account-not-found', email: 'other@example.com' }],
    ['registration without confirmation', register, { status: 'code-sent' }],
    ['registration with an error', register, { status: 'code-sent', created: true, error: 'register_failed' }],
    ['verification with a login response', verify, { status: 'code-sent' }],
    ['verification without results', verify, { status: 'connected' }],
    ['verification without any outcomes', verify, { status: 'connected', providers: [], failed: [] }],
    ['verification with a blank key', verify, { status: 'connected', providers: [{ providerID: 'vexon-custom', key: ' ' }], failed: [] }],
    ['verification for an unrelated provider', verify, { status: 'connected', providers: [{ providerID: 'custom', key: 'fixture' }], failed: [] }],
    ['an HTML page', login, '<html>private fixture detail</html>'],
  ] as const) {
    test(`rejects ${name} without exposing the reply`, async () => {
      await withRuntime((_, res) => res.end(typeof payload === 'string' ? payload : JSON.stringify(payload)), async () => {
        await expect(run()).rejects.toMatchObject({ name: 'gateway_unavailable' });
      });
    });
  }

  for (const [name, status, body, retryAfter, expected, cause] of [
    ['gateway cooldown', 429, { code: 'too_many_requests', retryAfterSeconds: 60 }, '', 'too_many_requests', 60],
    ['proxy cooldown', 429, 'Slow down', '31', 'too_many_requests', 31],
    ['invalid delay', 429, { code: 'too_many_requests', retryAfterSeconds: -1 }, 'invalid', 'too_many_requests', null],
    ['wrong code', 401, { code: 'invalid_code', error: 'invalid_code' }, '', 'invalid_code', null],
    ['gateway failure', 502, { code: 'gateway_unavailable', error: 'private fixture detail' }, '', 'gateway_unavailable', null],
    ['unreadable failure', 502, '<html>offline</html>', '', 'gateway_unavailable', null],
  ] as const) {
    test(`preserves ${name} for the localized sign-in message`, async () => {
      await withRuntime((_, res) => {
        res.writeHead(status, retryAfter ? { 'Retry-After': retryAfter } : {});
        res.end(typeof body === 'string' ? body : JSON.stringify(body));
      }, async () => {
        const failure = await verify().catch((error: unknown) => error);
        expect(failure).toMatchObject({ name: expected, cause });
        expect(String(failure)).not.toContain('private fixture detail');
      });
    });
  }

  test('reports a dropped connection as a network error', async () => {
    await withRuntime((req) => req.socket.destroy(), async () => {
      await expect(login()).rejects.toMatchObject({ name: 'gateway_unreachable' });
    });
  });

  test('only send requests can have an uncertain delivery after an HTTP timeout', async () => {
    await withRuntime((_, res) => {
      res.writeHead(504);
      res.end('Gateway Timeout');
    }, async () => {
      await expect(login()).rejects.toMatchObject({ name: 'code_delivery_unknown' });
      await expect(register()).rejects.toMatchObject({ name: 'code_delivery_unknown' });
      await expect(verify()).rejects.toMatchObject({ name: 'gateway_unavailable' });
    });
  });
});
