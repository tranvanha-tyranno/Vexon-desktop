import { afterEach, beforeEach, expect, jest, test } from 'bun:test';
import { Window } from 'happy-dom';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nProvider } from '@/lib/i18n';
import { OpenChamberLogo } from './OpenChamberLogo';
import { OPEN_CHAMBER_LOGO_ART as ART } from './openChamberLogoArt';

const browser = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
  window: browser, document: browser.document, navigator: browser.navigator,
  HTMLElement: browser.HTMLElement, getComputedStyle: browser.getComputedStyle.bind(browser),
  IS_REACT_ACT_ENVIRONMENT: true,
});

let root: Root;
let host: HTMLDivElement;

const render = (element: React.ReactElement) => act(async () => {
  root.render(<I18nProvider>{element}</I18nProvider>);
});
const advance = (ms: number) => act(async () => {
  jest.advanceTimersByTime(ms);
});
const markOpacity = (logo = 0) => {
  const svg = host.querySelectorAll('svg')[logo];
  return Number(svg.querySelector(`path[d="${ART.combinedPath}"]`)?.getAttribute('fill-opacity'));
};

beforeEach(() => {
  jest.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  jest.useRealTimers();
});

test('a still logo renders the Vexon mark at full resting opacity', async () => {
  await render(<OpenChamberLogo />);
  expect(markOpacity()).toBe(ART.tierOpacity[0]);

  await advance(3000);
  expect(markOpacity()).toBe(ART.tierOpacity[0]);
});

test('a loading logo pulses opacity once a second', async () => {
  await render(<OpenChamberLogo isAnimated />);
  const first = markOpacity();
  expect([ART.tierRest[0], ART.tierLit[0]]).toContain(first);

  await advance(1000);
  const second = markOpacity();
  expect(second).not.toBe(first);
  expect([ART.tierRest[0], ART.tierLit[0]]).toContain(second);

  await advance(1000);
  expect(markOpacity()).toBe(first);
});
