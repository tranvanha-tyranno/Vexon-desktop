import type { ExtensionContext } from '@mariozechner/pi-coding-agent';
import { formatVexonBalance, type VexonBalanceSnapshot } from './api.js';
import { CLI_VERSION } from './constants.js';
import type { SyncedProviderSummaryItem } from './pi-sync.js';
import {
  formatDelta,
  formatModelPricing,
  formatTokens,
  padEndVisible,
  renderBox,
  renderContextBar,
  renderHorizontalRule,
  truncateVisible,
  visibleWidth,
} from './ui.js';

export interface PaletteTheme {
  fg: (color: 'accent' | 'borderMuted' | 'success' | 'warning' | 'error' | 'muted' | 'dim' | 'text', text: string) => string;
  bold: (text: string) => string;
}

interface OverlayComponent {
  render(width: number): string[];
  handleInput?(data: string): void;
  invalidate(): void;
}

export interface CommandPaletteItem {
  id: string;
  label: string;
  description: string;
  shortcut?: string;
}

export interface ModelPickerEntry {
  provider: string;
  id: string;
  name: string;
  contextWindow?: number;
  inputPrice?: number;
  outputPrice?: number;
  active?: boolean;
}

export interface DashboardModalData {
  account: string;
  signedIn: boolean;
  gatewayHost: string;
  balance: VexonBalanceSnapshot | null;
  balanceError?: string;
  activeModelLabel: string;
  thinkingLevel: string;
  contextPercent: number | null;
  contextWindow: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  sessionCost: number;
  toolCalls: number;
  providers: readonly SyncedProviderSummaryItem[];
}

export type DashboardAction = 'refresh' | 'sync' | 'models' | 'close';

const MAX_VISIBLE_MODEL_ROWS = 12;

export function renderCommandPaletteLines(
  items: readonly CommandPaletteItem[],
  selectedIndex: number,
  width: number,
  theme: PaletteTheme,
): string[] {
  const safeWidth = Math.max(36, Math.min(84, width));
  const innerWidth = Math.max(10, safeWidth - 4);
  const lines: string[] = [];

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (!item) continue;
    const isSelected = i === selectedIndex;
    const indexLabel = `[${i + 1}]`;
    const pointer = isSelected ? theme.fg('accent', '▸') : ' ';
    const keyTag = isSelected ? theme.fg('accent', theme.bold(indexLabel)) : theme.fg('dim', indexLabel);
    const labelText = isSelected ? theme.bold(theme.fg('text', item.label)) : theme.fg('text', item.label);
    const shortcutText = item.shortcut ? theme.fg('dim', item.shortcut) : '';
    const descText = theme.fg('muted', item.description);

    const leftPart = `${pointer} ${keyTag}  ${padEndVisible(labelText, 24)} ${descText}`;
    if (!shortcutText) {
      lines.push(truncateVisible(leftPart, innerWidth));
    } else {
      const gap = innerWidth - visibleWidth(leftPart) - visibleWidth(shortcutText);
      lines.push(
        gap >= 1
          ? `${leftPart}${' '.repeat(gap)}${shortcutText}`
          : truncateVisible(leftPart, innerWidth),
      );
    }
  }

  lines.push(renderHorizontalRule(innerWidth, (s) => theme.fg('borderMuted', s)));
  const maxJump = Math.min(9, items.length);
  lines.push(theme.fg('dim', `↑↓ move · 1-${maxJump} jump · Enter run · Esc close`));

  return renderBox({
    title: '◆ VEXON Palette',
    subtitle: 'Alt+V',
    lines,
    width: safeWidth,
    borderColor: (s) => theme.fg('borderMuted', s),
    titleColor: (s) => theme.fg('accent', theme.bold(s)),
    subtitleColor: (s) => theme.fg('dim', s),
  }).map((line) => truncateVisible(line, safeWidth));
}

export function filterModelEntries(entries: readonly ModelPickerEntry[], query: string): ModelPickerEntry[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...entries];
  const tokens = needle.split(/\s+/).filter(Boolean);
  return entries.filter((entry) => {
    const haystack = `${entry.provider}/${entry.id} ${entry.name}`.toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}

function shortProviderLabel(provider: string): string {
  return provider.startsWith('vexon-') ? provider.slice('vexon-'.length) : provider;
}

export function renderModelPickerLines(
  allEntries: readonly ModelPickerEntry[],
  filtered: readonly ModelPickerEntry[],
  query: string,
  selectedIndex: number,
  width: number,
  theme: PaletteTheme,
): string[] {
  const safeWidth = Math.max(40, Math.min(96, width));
  const innerWidth = Math.max(10, safeWidth - 4);

  const countLabel = `${filtered.length} / ${allEntries.length} models`;
  const filterLeft = `${theme.fg('dim', 'Filter: ')}${theme.fg('text', query)}${theme.fg('accent', '▏')}`;
  const filterRight = theme.fg('dim', countLabel);
  const filterGap = innerWidth - visibleWidth(filterLeft) - visibleWidth(filterRight);
  const filterRow = filterGap >= 1
    ? `${filterLeft}${' '.repeat(filterGap)}${filterRight}`
    : truncateVisible(filterLeft, innerWidth);

  const lines: string[] = [
    filterRow,
    renderHorizontalRule(innerWidth, (s) => theme.fg('borderMuted', s)),
  ];

  if (filtered.length === 0) {
    lines.push(theme.fg('warning', 'No models match your filter.'));
  } else {
    const clampedIdx = Math.max(0, Math.min(selectedIndex, filtered.length - 1));
    const half = Math.floor(MAX_VISIBLE_MODEL_ROWS / 2);
    let start = Math.max(0, clampedIdx - half);
    const end = Math.min(filtered.length, start + MAX_VISIBLE_MODEL_ROWS);
    if (end - start < MAX_VISIBLE_MODEL_ROWS) {
      start = Math.max(0, end - MAX_VISIBLE_MODEL_ROWS);
    }

    if (start > 0) {
      lines.push(theme.fg('dim', `  ↑ ${start} more above`));
    }

    for (let i = start; i < end; i += 1) {
      const entry = filtered[i];
      if (!entry) continue;
      const isSelected = i === clampedIdx;
      const pointer = isSelected ? theme.fg('accent', '▸') : ' ';
      const activeDot = entry.active ? theme.fg('success', '●') : theme.fg('dim', '·');
      const provTag = padEndVisible(shortProviderLabel(entry.provider), 10);
      const provStyled = isSelected ? theme.fg('accent', provTag) : theme.fg('muted', provTag);
      const ctxLabel = entry.contextWindow ? formatTokens(entry.contextWindow) : '';
      const priceLabel = formatModelPricing(entry.inputPrice, entry.outputPrice);
      const rightParts: string[] = [];
      if (ctxLabel) rightParts.push(theme.fg('dim', padEndVisible(ctxLabel, 4)));
      if (priceLabel) rightParts.push(priceLabel === 'free' ? theme.fg('success', priceLabel) : theme.fg('muted', priceLabel));
      const rightMeta = rightParts.join(' ');
      const rightWidth = visibleWidth(rightMeta);

      const prefix = `${pointer} ${activeDot} ${provStyled} `;
      const idMaxWidth = Math.max(10, innerWidth - visibleWidth(prefix) - rightWidth - (rightWidth > 0 ? 1 : 0));
      const idText = truncateVisible(entry.id, idMaxWidth);
      const idStyled = isSelected ? theme.bold(theme.fg('accent', idText)) : theme.fg('text', idText);
      const leftRow = `${prefix}${idStyled}`;

      if (rightWidth === 0) {
        lines.push(truncateVisible(leftRow, innerWidth));
      } else {
        const gap = innerWidth - visibleWidth(leftRow) - rightWidth;
        lines.push(
          gap >= 1
            ? `${leftRow}${' '.repeat(gap)}${rightMeta}`
            : truncateVisible(leftRow, innerWidth),
        );
      }
    }

    const below = filtered.length - end;
    if (below > 0) {
      lines.push(theme.fg('dim', `  ↓ ${below} more below`));
    }
  }

  lines.push(renderHorizontalRule(innerWidth, (s) => theme.fg('borderMuted', s)));
  lines.push(theme.fg('dim', 'Type to filter · ↑↓ move · PgUp/PgDn scroll · Enter select · Esc cancel'));

  return renderBox({
    title: '◆ VEXON Models & Pricing',
    subtitle: 'per 1M tokens',
    lines,
    width: safeWidth,
    borderColor: (s) => theme.fg('borderMuted', s),
    titleColor: (s) => theme.fg('accent', theme.bold(s)),
    subtitleColor: (s) => theme.fg('dim', s),
  }).map((line) => truncateVisible(line, safeWidth));
}

export function renderDashboardLines(
  data: DashboardModalData,
  width: number,
  theme: PaletteTheme,
): string[] {
  const safeWidth = Math.max(42, Math.min(88, width));
  const innerWidth = Math.max(10, safeWidth - 4);
  const label = (name: string) => theme.fg('dim', padEndVisible(name, 11));

  const balanceText = data.balance
    ? (() => {
      const formatted = `◈ ${formatVexonBalance(data.balance)}`;
      if (data.balance.balance <= 0) return theme.fg('error', theme.bold(formatted));
      if (data.balance.balance < 1) return theme.fg('warning', theme.bold(formatted));
      return theme.fg('success', theme.bold(formatted));
    })()
    : theme.fg('dim', data.balanceError ? `Unavailable (${data.balanceError})` : 'Unavailable');

  const bar = renderContextBar(data.contextPercent, 10);
  const barColor = bar.level === 'error' ? 'error' : bar.level === 'warning' ? 'warning' : 'success';
  const ctxWindowText = data.contextWindow > 0 ? theme.fg('dim', `/${formatTokens(data.contextWindow)}`) : '';

  const lines: string[] = [
    `${label('Account')}${data.signedIn ? theme.fg('text', data.account) : theme.fg('warning', 'Not signed in')}`,
    `${label('Gateway')}${theme.fg('success', '●')} ${theme.fg('muted', data.gatewayHost)}`,
    `${label('Balance')}${balanceText}`,
    `${label('Active')}${theme.fg('accent', data.activeModelLabel)} ${theme.fg('dim', '·')} ${theme.fg('muted', `thinking: ${data.thinkingLevel}`)}`,
    renderHorizontalRule(innerWidth, (s) => theme.fg('borderMuted', s)),
    `${label('Context')}${theme.fg(barColor, bar.bar)} ${theme.fg(barColor, bar.label)}${ctxWindowText}`,
    `${label('Tokens')}${theme.fg('muted', `↑${formatTokens(data.inputTokens)} ↓${formatTokens(data.outputTokens)} · R${formatTokens(data.cacheReadTokens)}`)} ${theme.fg('dim', '·')} ${theme.fg('muted', `$${data.sessionCost.toFixed(3)}`)}`,
    `${label('Tool calls')}${theme.fg('text', String(data.toolCalls))}`,
  ];

  if (data.providers.length > 0) {
    const pills = data.providers.map((p) => `${shortProviderLabel(p.id)}: ${p.modelCount}`).join(' · ');
    lines.push(`${label('Providers')}${theme.fg('muted', truncateVisible(pills, Math.max(10, innerWidth - 11)))}`);
  }

  const txs = data.balance?.transactions?.slice(0, 5) ?? (data.balance?.lastTransaction ? [data.balance.lastTransaction] : []);
  if (txs.length > 0) {
    lines.push(renderHorizontalRule(innerWidth, (s) => theme.fg('borderMuted', s)));
    lines.push(theme.bold(theme.fg('muted', 'Recent Transactions')));
    for (const tx of txs) {
      const deltaStr = formatDelta(tx.delta, data.balance?.currency ?? 'USD');
      const deltaStyled = tx.delta < 0 ? theme.fg('error', padEndVisible(deltaStr, 10)) : theme.fg('success', padEndVisible(deltaStr, 10));
      const detail = [tx.model, tx.reason].filter(Boolean).join(' · ') || 'usage';
      lines.push(`  ${deltaStyled}${theme.fg('dim', detail)}`);
    }
  }

  lines.push(renderHorizontalRule(innerWidth, (s) => theme.fg('borderMuted', s)));
  lines.push(theme.fg('dim', '[r] Refresh balance · [s] Sync models · [m] Models · [Esc] Close'));

  return renderBox({
    title: '◆ VEXON Dashboard',
    subtitle: `v${CLI_VERSION}`,
    lines,
    width: safeWidth,
    borderColor: (s) => theme.fg('borderMuted', s),
    titleColor: (s) => theme.fg('accent', theme.bold(s)),
    subtitleColor: (s) => theme.fg('dim', s),
  }).map((line) => truncateVisible(line, safeWidth));
}

function isArrowUp(data: string): boolean {
  return data === '\x1b[A' || data === '\x1bOA';
}

function isArrowDown(data: string): boolean {
  return data === '\x1b[B' || data === '\x1bOB';
}

function isPageUp(data: string): boolean {
  return data === '\x1b[5~';
}

function isPageDown(data: string): boolean {
  return data === '\x1b[6~';
}

function isEnter(data: string): boolean {
  return data === '\r' || data === '\n';
}

function isEscape(data: string): boolean {
  return data === '\x1b' || data === '\x03';
}

function isBackspace(data: string): boolean {
  return data === '\x7f' || data === '\b';
}

function isPrintableAscii(data: string): boolean {
  return data.length === 1 && data.charCodeAt(0) >= 32 && data.charCodeAt(0) <= 126;
}

export async function openCommandPalette(
  ctx: ExtensionContext,
  items: readonly CommandPaletteItem[],
): Promise<string | undefined> {
  if (!ctx.hasUI || items.length === 0) return undefined;
  return ctx.ui.custom<string | undefined>(
    (tui, theme, _keybindings, done) => {
      let selected = 0;
      const comp: OverlayComponent = {
        render: (width) => renderCommandPaletteLines(items, selected, width, theme),
        handleInput: (data) => {
          if (isEscape(data) || data === 'q' || data === 'Q') {
            done(undefined);
            return;
          }
          if (isEnter(data)) {
            done(items[selected]?.id);
            return;
          }
          if (isArrowUp(data) || data === 'k') {
            selected = (selected - 1 + items.length) % items.length;
            tui.requestRender();
            return;
          }
          if (isArrowDown(data) || data === 'j') {
            selected = (selected + 1) % items.length;
            tui.requestRender();
            return;
          }
          if (data.length === 1 && data >= '1' && data <= '9') {
            const idx = Number.parseInt(data, 10) - 1;
            const picked = items[idx];
            if (picked) {
              done(picked.id);
            }
          }
        },
        invalidate: () => undefined,
      };
      return comp;
    },
    { overlay: true, overlayOptions: { anchor: 'center', width: '80%' } },
  );
}

export async function openModelPricingPicker(
  ctx: ExtensionContext,
  entries: readonly ModelPickerEntry[],
): Promise<ModelPickerEntry | undefined> {
  if (!ctx.hasUI || entries.length === 0) return undefined;
  return ctx.ui.custom<ModelPickerEntry | undefined>(
    (tui, theme, _keybindings, done) => {
      let query = '';
      let filtered = [...entries];
      let selected = Math.max(0, filtered.findIndex((e) => e.active));

      const applyFilter = () => {
        filtered = filterModelEntries(entries, query);
        selected = Math.min(selected, Math.max(0, filtered.length - 1));
      };

      const comp: OverlayComponent = {
        render: (width) => renderModelPickerLines(entries, filtered, query, selected, width, theme),
        handleInput: (data) => {
          if (isEscape(data)) {
            done(undefined);
            return;
          }
          if (isEnter(data)) {
            done(filtered[selected]);
            return;
          }
          if (isArrowUp(data)) {
            if (filtered.length > 0) selected = (selected - 1 + filtered.length) % filtered.length;
            tui.requestRender();
            return;
          }
          if (isArrowDown(data)) {
            if (filtered.length > 0) selected = (selected + 1) % filtered.length;
            tui.requestRender();
            return;
          }
          if (isPageUp(data)) {
            selected = Math.max(0, selected - MAX_VISIBLE_MODEL_ROWS);
            tui.requestRender();
            return;
          }
          if (isPageDown(data)) {
            selected = Math.min(Math.max(0, filtered.length - 1), selected + MAX_VISIBLE_MODEL_ROWS);
            tui.requestRender();
            return;
          }
          if (isBackspace(data)) {
            if (query.length > 0) {
              query = query.slice(0, -1);
              applyFilter();
              tui.requestRender();
            }
            return;
          }
          if (isPrintableAscii(data)) {
            query += data;
            applyFilter();
            tui.requestRender();
          }
        },
        invalidate: () => undefined,
      };
      return comp;
    },
    { overlay: true, overlayOptions: { anchor: 'center', width: '85%' } },
  );
}

export async function openDashboardModal(
  ctx: ExtensionContext,
  data: DashboardModalData,
): Promise<DashboardAction> {
  if (!ctx.hasUI) return 'close';
  return ctx.ui.custom<DashboardAction>(
    (_tui, theme, _keybindings, done) => ({
      render: (width) => renderDashboardLines(data, width, theme),
      handleInput: (data) => {
        if (isEscape(data) || isEnter(data) || data === 'q' || data === 'Q') {
          done('close');
          return;
        }
        if (data === 'r' || data === 'R') {
          done('refresh');
          return;
        }
        if (data === 's' || data === 'S') {
          done('sync');
          return;
        }
        if (data === 'm' || data === 'M') {
          done('models');
        }
      },
      invalidate: () => undefined,
    }),
    { overlay: true, overlayOptions: { anchor: 'center', width: '82%' } },
  );
}
