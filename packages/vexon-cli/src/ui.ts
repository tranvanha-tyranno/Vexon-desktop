const ESC = String.fromCharCode(0x1b);
const ANSI_SGR_RE = new RegExp(`${ESC}\\[[0-9;]*m`, 'g');
const ANSI_SGR_TOKEN_RE = new RegExp(`(${ESC}\\[[0-9;]*m)`);

export const VEXON_WORDMARK: readonly string[] = [
  '█░█ █▀▀ ▀▄▀ █▀█ █▄░█',
  '▀▄▀ ██▄ █░█ █▄█ █░▀█',
];

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0.0s';
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${seconds}s`;
}

function formatPriceNumber(price: number): string {
  if (price === 0) return '0';
  if (price < 0.1) return price.toFixed(3).replace(/0+$/, '');
  if (price < 10) return price.toFixed(2).replace(/\.?0+$/, '');
  return price.toFixed(price % 1 === 0 ? 0 : 2);
}

export function formatModelPricing(input?: number, output?: number): string {
  if (input === undefined && output === undefined) return '';
  const inVal = input ?? 0;
  const outVal = output ?? 0;
  if (inVal === 0 && outVal === 0) return 'free';
  return `$${formatPriceNumber(inVal)}/$${formatPriceNumber(outVal)}`;
}

export function formatDelta(delta: number, currency = 'USD'): string {
  if (!Number.isFinite(delta)) return '$0.00';
  const sign = delta > 0 ? '+' : delta < 0 ? '-' : '';
  const abs = Math.abs(delta);
  if (currency.toUpperCase() === 'USD') {
    if (abs === 0) return '$0.00';
    if (abs < 0.01) return `${sign}$${abs.toFixed(4)}`;
    return `${sign}$${abs.toFixed(2)}`;
  }
  return `${sign}${abs >= 100 ? abs.toFixed(0) : abs.toFixed(2)} ${currency}`;
}

export function renderHorizontalRule(width: number, color: (s: string) => string): string {
  return color('─'.repeat(Math.max(1, Math.floor(width))));
}

export function stripAnsi(text: string): string {
  return text.replace(ANSI_SGR_RE, '');
}

export function visibleWidth(text: string): number {
  return [...stripAnsi(text)].length;
}

export function truncateVisible(text: string, maxWidth: number): string {
  const limit = Math.max(0, Math.floor(maxWidth));
  if (limit === 0) return '';
  if (visibleWidth(text) <= limit) return text;
  if (limit === 1) return '…';

  const target = limit - 1;
  const parts = text.split(ANSI_SGR_TOKEN_RE);
  let out = '';
  let width = 0;
  let sawAnsi = false;

  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i] ?? '';
    if (!part) continue;
    if (i % 2 === 1) {
      out += part;
      sawAnsi = true;
      continue;
    }
    for (const ch of part) {
      if (width >= target) {
        return sawAnsi ? `${out}…\x1b[0m` : `${out}…`;
      }
      out += ch;
      width += 1;
    }
  }

  return sawAnsi ? `${out}\x1b[0m` : out;
}

export function padEndVisible(text: string, targetWidth: number): string {
  const target = Math.max(0, Math.floor(targetWidth));
  const clamped = truncateVisible(text, target);
  const gap = target - visibleWidth(clamped);
  return gap > 0 ? `${clamped}${' '.repeat(gap)}` : clamped;
}

export function shouldUseColor(isTty: boolean, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') {
    return false;
  }
  const force = env.FORCE_COLOR;
  if (force !== undefined && force !== '') {
    return force !== '0';
  }
  return isTty;
}

export interface Palette {
  accent: (s: string) => string;
  brand: (s: string) => string;
  bold: (s: string) => string;
  dim: (s: string) => string;
  muted: (s: string) => string;
  success: (s: string) => string;
  warning: (s: string) => string;
  error: (s: string) => string;
  border: (s: string) => string;
  badge: (s: string) => string;
}

const identity = (s: string): string => s;

function wrapAnsi(open: string, text: string): string {
  if (!text) return '';
  return `\x1b[${open}m${text}\x1b[0m`;
}

export function createPalette(useColor: boolean): Palette {
  if (!useColor) {
    return {
      accent: identity,
      brand: identity,
      bold: identity,
      dim: identity,
      muted: identity,
      success: identity,
      warning: identity,
      error: identity,
      border: identity,
      badge: identity,
    };
  }
  return {
    accent: (s) => wrapAnsi('38;5;75', s),
    brand: (s) => wrapAnsi('1;38;5;75', s),
    bold: (s) => wrapAnsi('1', s),
    dim: (s) => wrapAnsi('38;5;244', s),
    muted: (s) => wrapAnsi('38;5;250', s),
    success: (s) => wrapAnsi('38;5;78', s),
    warning: (s) => wrapAnsi('38;5;221', s),
    error: (s) => wrapAnsi('38;5;203', s),
    border: (s) => wrapAnsi('38;5;240', s),
    badge: (s) => wrapAnsi('1;38;5;15;48;5;32', s),
  };
}

export function formatTokens(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '0';
  if (count < 1000) return `${Math.round(count)}`;
  if (count < 10_000) return `${(count / 1000).toFixed(1)}k`;
  if (count < 1_000_000) return `${Math.round(count / 1000)}k`;
  return `${(count / 1_000_000).toFixed(1)}M`;
}

export function shortenPath(fullPath: string, homeDir: string, maxLen: number): string {
  const normalizedHome = homeDir.replace(/[\\/]+$/, '');
  let display = fullPath;
  if (normalizedHome && fullPath.startsWith(normalizedHome)) {
    const rest = fullPath.slice(normalizedHome.length);
    if (!rest || rest.startsWith('/') || rest.startsWith('\\')) {
      display = `~${rest}`;
    }
  }
  const limit = Math.max(4, Math.floor(maxLen));
  if (visibleWidth(display) <= limit) return display;

  const sep = display.includes('\\') && !display.includes('/') ? '\\' : '/';
  const segments = display.split(/[\\/]/).filter(Boolean);
  if (segments.length >= 2) {
    const prefix = display.startsWith('~') ? `~${sep}…${sep}` : `…${sep}`;
    const tail2 = segments.slice(-2).join(sep);
    if (visibleWidth(`${prefix}${tail2}`) <= limit) {
      return `${prefix}${tail2}`;
    }
    const tail1 = segments[segments.length - 1] ?? '';
    if (visibleWidth(`${prefix}${tail1}`) <= limit) {
      return `${prefix}${tail1}`;
    }
  }
  return truncateVisible(display, limit);
}

export function renderContextBar(
  percent: number | null,
  barWidth = 8,
): { bar: string; label: string; level: 'normal' | 'warning' | 'error' } {
  const width = Math.max(1, Math.floor(barWidth));
  if (percent === null || !Number.isFinite(percent)) {
    return {
      bar: '▱'.repeat(width),
      label: '?%',
      level: 'normal',
    };
  }
  const clamped = Math.max(0, Math.min(100, percent));
  const filled = Math.round((clamped / 100) * width);
  const empty = Math.max(0, width - filled);
  const level = clamped >= 90 ? 'error' : clamped >= 70 ? 'warning' : 'normal';
  return {
    bar: `${'▰'.repeat(filled)}${'▱'.repeat(empty)}`,
    label: `${Math.round(clamped)}%`,
    level,
  };
}

export interface BoxOptions {
  title?: string;
  subtitle?: string;
  lines: readonly string[];
  width: number;
  borderColor: (s: string) => string;
  titleColor?: (s: string) => string;
  subtitleColor?: (s: string) => string;
}

function buildTopBorder(
  width: number,
  borderColor: (s: string) => string,
  title?: string,
  subtitle?: string,
  titleColor?: (s: string) => string,
  subtitleColor?: (s: string) => string,
): string {
  const inner = Math.max(0, width - 2);
  if (!title && !subtitle) {
    return `${borderColor('╭')}${borderColor('─'.repeat(inner))}${borderColor('╮')}`;
  }
  const plainParts: string[] = [];
  if (title) plainParts.push(title);
  if (subtitle) plainParts.push(subtitle);
  const maxLabelWidth = Math.max(0, inner - 3);
  const rawLabel = ` ${plainParts.join(' ')} `;
  if (visibleWidth(rawLabel) > inner) {
    const clipped = truncateVisible(rawLabel.trim(), maxLabelWidth);
    const labelText = clipped ? ` ${clipped} ` : '';
    const fill = Math.max(0, inner - visibleWidth(labelText));
    const styled = titleColor ? titleColor(labelText) : labelText;
    return `${borderColor('╭')}${borderColor(fill > 0 ? '─' : '')}${styled}${borderColor('─'.repeat(Math.max(0, fill - 1)))}${borderColor('╮')}`;
  }

  const styledTitle = title ? (titleColor ? titleColor(title) : title) : '';
  const styledSubtitle = subtitle ? (subtitleColor ? subtitleColor(subtitle) : subtitle) : '';
  const label = title && subtitle ? ` ${styledTitle} ${styledSubtitle} ` : ` ${styledTitle || styledSubtitle} `;
  const used = visibleWidth(label);
  const leadDashes = inner > used ? 1 : 0;
  const trailDashes = Math.max(0, inner - used - leadDashes);
  return `${borderColor('╭')}${borderColor('─'.repeat(leadDashes))}${label}${borderColor('─'.repeat(trailDashes))}${borderColor('╮')}`;
}

export function renderBox(options: BoxOptions): string[] {
  const width = Math.max(10, Math.floor(options.width));
  const inner = width - 2;
  const contentWidth = Math.max(0, inner - 2);
  const out: string[] = [];

  out.push(
    buildTopBorder(
      width,
      options.borderColor,
      options.title,
      options.subtitle,
      options.titleColor,
      options.subtitleColor,
    ),
  );

  for (const line of options.lines) {
    const body = padEndVisible(line, contentWidth);
    out.push(`${options.borderColor('│')} ${body} ${options.borderColor('│')}`);
  }

  out.push(`${options.borderColor('╰')}${options.borderColor('─'.repeat(inner))}${options.borderColor('╯')}`);
  return out;
}

export interface SplitBoxOptions {
  title?: string;
  subtitle?: string;
  leftLines: readonly string[];
  rightLines: readonly string[];
  width: number;
  borderColor: (s: string) => string;
  titleColor?: (s: string) => string;
  subtitleColor?: (s: string) => string;
}

export function renderSplitBox(options: SplitBoxOptions): string[] {
  const width = Math.max(10, Math.floor(options.width));
  if (width < 76) {
    const innerDividerWidth = Math.max(1, width - 4);
    const stackedLines: string[] = [
      ...options.leftLines,
      options.borderColor('─'.repeat(innerDividerWidth)),
      ...options.rightLines,
    ];
    return renderBox({
      title: options.title,
      subtitle: options.subtitle,
      lines: stackedLines,
      width,
      borderColor: options.borderColor,
      titleColor: options.titleColor,
      subtitleColor: options.subtitleColor,
    });
  }

  const inner = width - 2;
  const usableInner = inner - 1;
  const leftWidth = Math.floor(usableInner * 0.54);
  const rightWidth = usableInner - leftWidth;
  const leftContent = Math.max(0, leftWidth - 2);
  const rightContent = Math.max(0, rightWidth - 2);
  const rowCount = Math.max(options.leftLines.length, options.rightLines.length);

  const out: string[] = [];
  out.push(
    buildTopBorder(
      width,
      options.borderColor,
      options.title,
      options.subtitle,
      options.titleColor,
      options.subtitleColor,
    ),
  );

  for (let i = 0; i < rowCount; i += 1) {
    const left = padEndVisible(options.leftLines[i] ?? '', leftContent);
    const right = padEndVisible(options.rightLines[i] ?? '', rightContent);
    out.push(
      `${options.borderColor('│')} ${left} ${options.borderColor('│')} ${right} ${options.borderColor('│')}`,
    );
  }

  out.push(
    `${options.borderColor('╰')}${options.borderColor('─'.repeat(leftWidth))}${options.borderColor('┴')}${options.borderColor('─'.repeat(rightWidth))}${options.borderColor('╯')}`,
  );
  return out;
}
