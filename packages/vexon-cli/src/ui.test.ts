import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createPalette,
  formatDelta,
  formatDuration,
  formatModelPricing,
  formatTokens,
  padEndVisible,
  renderBox,
  renderContextBar,
  renderSplitBox,
  shortenPath,
  shouldUseColor,
  stripAnsi,
  truncateVisible,
  visibleWidth,
} from './ui.js';
import {
  filterModelEntries,
  renderCommandPaletteLines,
  renderDashboardLines,
  renderModelPickerLines,
  type PaletteTheme,
} from './vexon-overlays.js';

const cliRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('vexon-cli ui helpers', () => {
  test('ANSI width, truncation, and padding handle escape sequences cleanly', () => {
    const palette = createPalette(true);
    const styled = `${palette.accent('vexon-codex')}/${palette.bold('gpt-5-codex')}`;
    expect(stripAnsi(styled)).toBe('vexon-codex/gpt-5-codex');
    expect(visibleWidth(styled)).toBe('vexon-codex/gpt-5-codex'.length);

    const truncated = truncateVisible(styled, 12);
    expect(visibleWidth(truncated)).toBeLessThanOrEqual(12);
    expect(stripAnsi(truncated).endsWith('…')).toBe(true);

    const padded = padEndVisible(palette.accent('ok'), 6);
    expect(visibleWidth(padded)).toBe(6);
    expect(stripAnsi(padded)).toBe('ok    ');
  });

  test('shouldUseColor respects NO_COLOR and FORCE_COLOR', () => {
    expect(shouldUseColor(true, { NO_COLOR: '1' })).toBe(false);
    expect(shouldUseColor(false, { FORCE_COLOR: '1' })).toBe(true);
    expect(shouldUseColor(true, { FORCE_COLOR: '0' })).toBe(false);
    expect(shouldUseColor(false, {})).toBe(false);
    expect(shouldUseColor(true, {})).toBe(true);
  });

  test('formatTokens, shortenPath, and renderContextBar return expected shapes', () => {
    expect(formatTokens(842)).toBe('842');
    expect(formatTokens(1400)).toBe('1.4k');
    expect(formatTokens(128000)).toBe('128k');
    expect(formatTokens(1_000_000)).toBe('1.0M');

    const shortened = shortenPath('/home/user/very/deep/nested/project/packages/vexon-cli', '/home/user', 28);
    expect(visibleWidth(shortened)).toBeLessThanOrEqual(28);
    expect(shortened.startsWith('~')).toBe(true);
    expect(shortened.endsWith('vexon-cli')).toBe(true);

    expect(renderContextBar(null, 8)).toEqual({ bar: '▱▱▱▱▱▱▱▱', label: '?%', level: 'normal' });
    expect(renderContextBar(25, 8).level).toBe('normal');
    expect(renderContextBar(75, 8).level).toBe('warning');
    expect(renderContextBar(95, 8).level).toBe('error');
  });

  test('renderBox and renderSplitBox stay within requested width on narrow and wide terminals', () => {
    const palette = createPalette(true);
    for (const width of [48, 76, 100]) {
      const box = renderBox({
        title: '◆ VEXON Status',
        subtitle: 'v1.3.2',
        lines: [
          `${palette.success('● Signed in')} with a very long status line that should clamp safely`,
          `${palette.dim('Gateway')} ${palette.accent('https://api.vexonshop.shop/v1')}`,
        ],
        width,
        borderColor: palette.border,
        titleColor: palette.brand,
        subtitleColor: palette.dim,
      });
      for (const line of box) {
        expect(visibleWidth(line)).toBeLessThanOrEqual(width);
      }

      const split = renderSplitBox({
        title: '◆ VEXON',
        subtitle: 'v1.3.2',
        leftLines: [
          palette.bold('Vexon Coding Agent'),
          `${palette.dim('Active')} ${palette.accent('vexon-codex/gpt-5-codex-super-long-name')}`,
        ],
        rightLines: [
          palette.bold('Quick Commands'),
          `${palette.accent('/model')} Switch model`,
          `${palette.accent('/vexon-sync')} Refresh models`,
        ],
        width,
        borderColor: palette.border,
        titleColor: palette.brand,
        subtitleColor: palette.dim,
      });
      for (const line of split) {
        expect(visibleWidth(line)).toBeLessThanOrEqual(width);
      }
    }
  });

  test('custom Vexon dark and light themes load cleanly via Pi loadThemeFromPath', async () => {
    const piRealDir = fs.realpathSync(path.join(cliRoot, 'node_modules', '@mariozechner', 'pi-coding-agent'));
    const themeModUrl = pathToFileURL(path.join(piRealDir, 'dist', 'modes', 'interactive', 'theme', 'theme.js')).href;
    const themeMod = await import(themeModUrl) as { loadThemeFromPath: (p: string) => { name?: string } };
    const dark = themeMod.loadThemeFromPath(path.join(cliRoot, 'themes', 'dark.json'));
    const light = themeMod.loadThemeFromPath(path.join(cliRoot, 'themes', 'light.json'));
    expect(dark.name).toBe('dark');
    expect(light.name).toBe('light');
  });

  test('formatDuration, formatModelPricing, formatDelta, and overlay renderers stay within width', () => {
    expect(formatDuration(400)).toBe('0.4s');
    expect(formatDuration(4200)).toBe('4.2s');
    expect(formatDuration(72_000)).toBe('1m 12s');
    expect(formatModelPricing(2.5, 10)).toBe('$2.5/$10');
    expect(formatModelPricing(0, 0)).toBe('free');
    expect(formatModelPricing(undefined, undefined)).toBe('');
    expect(formatDelta(-0.025, 'USD')).toBe('-$0.03');
    expect(formatDelta(5, 'USD')).toBe('+$5.00');

    const theme: PaletteTheme = {
      fg: (_color, text) => text,
      bold: (text) => text,
    };

    const entries = [
      { provider: 'vexon-codex', id: 'gpt-5-codex', name: 'GPT-5 Codex', contextWindow: 1_000_000, inputPrice: 2.5, outputPrice: 10, active: true },
      { provider: 'vexon-anthropic', id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6', contextWindow: 1_000_000, inputPrice: 3, outputPrice: 15 },
      { provider: 'vexon-deepseek', id: 'deepseek-v4-flash', name: 'DeepSeek Flash', contextWindow: 1_000_000, inputPrice: 0, outputPrice: 0 },
    ];
    expect(filterModelEntries(entries, 'claude').map((e) => e.id)).toEqual(['claude-sonnet-4-6']);

    for (const width of [56, 96]) {
      const paletteLines = renderCommandPaletteLines(
        [
          { id: 'models', label: 'Models & Pricing', description: 'Search and switch model', shortcut: '/vexon-models' },
          { id: 'balance', label: 'Dashboard & Balance', description: 'Live credits & stats', shortcut: '/vexon-balance' },
        ],
        0,
        width,
        theme,
      );
      for (const line of paletteLines) expect(visibleWidth(line)).toBeLessThanOrEqual(width);

      const pickerLines = renderModelPickerLines(entries, entries, 'vexon', 0, width, theme);
      for (const line of pickerLines) expect(visibleWidth(line)).toBeLessThanOrEqual(width);

      const dashboardLines = renderDashboardLines(
        {
          account: 'dev@vexonshop.shop',
          signedIn: true,
          gatewayHost: 'api.vexonshop.shop/v1',
          balance: {
            balance: 14.82,
            currency: 'USD',
            unit: 'credit',
            updatedAt: '2026-12-28T00:00:00Z',
            transactions: [{ delta: -0.012, model: 'gpt-5-codex', reason: 'chat' }],
          },
          activeModelLabel: 'vexon-codex/gpt-5-codex',
          thinkingLevel: 'medium',
          contextPercent: 14,
          contextWindow: 1_000_000,
          inputTokens: 12000,
          outputTokens: 1800,
          cacheReadTokens: 4200,
          sessionCost: 0.042,
          toolCalls: 6,
          providers: [
            { id: 'vexon-codex', name: 'Vexon Codex', baseUrl: 'https://api.vexonshop.shop/v1', modelCount: 12, models: [] },
            { id: 'vexon-anthropic', name: 'Vexon Anthropic', baseUrl: 'https://api.vexonshop.shop/v1', modelCount: 13, models: [] },
          ],
        },
        width,
        theme,
      );
      for (const line of dashboardLines) expect(visibleWidth(line)).toBeLessThanOrEqual(width);
    }
  });
});
