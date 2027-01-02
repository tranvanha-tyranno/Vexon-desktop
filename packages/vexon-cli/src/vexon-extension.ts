import type { ExtensionContext, ExtensionFactory } from '@mariozechner/pi-coding-agent';
import {
  discoverAllVexonProviders,
  fetchVexonBalance,
  formatVexonBalance,
  registerOtpAccount,
  requestOtpCode,
  verifyOtpCode,
  type FetchFn,
  type VexonBalanceSnapshot,
} from './api.js';
import { readConfig, resolveEffectiveApiKey, resolveEffectiveBaseUrl, writeConfig } from './config.js';
import { CLI_VERSION } from './constants.js';
import type { VexonPaths } from './paths.js';
import { isVexonProviderId, readSyncedVexonSummary, syncVexonToPiAgentDir } from './pi-sync.js';
import { registerVexonTools } from './vexon-tools.js';
import {
  formatDuration,
  formatTokens,
  padEndVisible,
  renderContextBar,
  renderSplitBox,
  shortenPath,
  truncateVisible,
  VEXON_WORDMARK,
  visibleWidth,
} from './ui.js';
import {
  openCommandPalette,
  openDashboardModal,
  openModelPricingPicker,
  type CommandPaletteItem,
  type ModelPickerEntry,
} from './vexon-overlays.js';

export interface VexonExtensionOptions {
  paths: VexonPaths;
  fetchImpl?: FetchFn;
  hasExplicitModelFlag?: boolean;
}

const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'] as const;
const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh'] as const;
type ThinkingLevel = (typeof THINKING_LEVELS)[number];

function isThinkingLevel(value: string): value is ThinkingLevel {
  return THINKING_LEVELS.some((level) => level === value);
}

interface TokenTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
  toolCalls: number;
}

interface ActiveModelRef {
  provider: string;
  id: string;
}

function readUsageNumber(record: object, key: string): number {
  const value = Reflect.get(record, key);
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function computeSessionTotals(entries: readonly object[]): TokenTotals {
  const totals: TokenTotals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, toolCalls: 0 };
  for (const entry of entries) {
    if (Reflect.get(entry, 'type') !== 'message') continue;
    const message: unknown = Reflect.get(entry, 'message');
    if (!message || typeof message !== 'object') continue;
    if (Reflect.get(message, 'role') !== 'assistant') continue;

    const content: unknown = Reflect.get(message, 'content');
    if (Array.isArray(content)) {
      for (const block of content) {
        if (block && typeof block === 'object' && Reflect.get(block, 'type') === 'toolCall') {
          totals.toolCalls += 1;
        }
      }
    }

    const usage: unknown = Reflect.get(message, 'usage');
    if (!usage || typeof usage !== 'object') continue;

    totals.input += readUsageNumber(usage, 'input');
    totals.output += readUsageNumber(usage, 'output');
    totals.cacheRead += readUsageNumber(usage, 'cacheRead');
    totals.cacheWrite += readUsageNumber(usage, 'cacheWrite');

    const cost: unknown = Reflect.get(usage, 'cost');
    if (cost && typeof cost === 'object') {
      totals.cost += readUsageNumber(cost, 'total');
    }
  }
  return totals;
}

function shortGatewayHost(baseUrl: string): string {
  return baseUrl.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
}

function describeToolActivity(toolName: string, args: unknown): string {
  const record = args && typeof args === 'object' ? args : undefined;
  const pathArg = record ? Reflect.get(record, 'path') : undefined;
  const filePath = typeof pathArg === 'string' && pathArg.trim() ? pathArg.trim() : undefined;
  if (toolName === 'read') return filePath ? `Reading ${filePath}` : 'Reading file';
  if (toolName === 'edit') return filePath ? `Editing ${filePath}` : 'Editing file';
  if (toolName === 'write') return filePath ? `Writing ${filePath}` : 'Writing file';
  if (toolName === 'bash') return 'Running bash command';
  if (toolName === 'grep') return 'Searching code';
  if (toolName === 'find') return 'Finding files';
  if (toolName === 'ls') return filePath ? `Listing ${filePath}` : 'Listing directory';
  if (toolName === 'vexon_account_keys') return 'Querying Vexon MCP account & keys';
  if (toolName === 'vexon_setup_client') return 'Configuring AI client with Vexon';
  if (toolName === 'vexon_download_desktop') return 'Downloading latest Vexon Desktop / Android';
  return `Running ${toolName}`;
}

const PALETTE_ITEMS: readonly CommandPaletteItem[] = [
  { id: 'models', label: 'Models & Pricing', description: 'Search and switch model with prices', shortcut: '/vexon-models' },
  { id: 'thinking', label: 'Thinking Level', description: 'Change reasoning effort', shortcut: '/vexon-thinking' },
  { id: 'dashboard', label: 'Dashboard & Balance', description: 'Account, balance, session telemetry', shortcut: '/vexon-balance' },
  { id: 'setup', label: 'Setup AI Client', description: 'Auto-configure Codex, Claude, OpenCode...', shortcut: '/vexon-setup' },
  { id: 'keys', label: 'Keys & Profile (MCP)', description: 'Inspect account keys and expiry times', shortcut: '/vexon-keys' },
  { id: 'download', label: 'Download Desktop / Android', description: 'Download latest Vexon Desktop or Android APK installer', shortcut: '/vexon-download' },
  { id: 'sync', label: 'Sync Models', description: 'Refresh models and pricing from gateway', shortcut: '/vexon-sync' },
  { id: 'theme', label: 'Toggle Theme', description: 'Switch between dark and light theme', shortcut: '/vexon-theme' },
  { id: 'compact', label: 'Compact Context', description: 'Summarize session to free tokens', shortcut: '/compact' },
  { id: 'login', label: 'Switch Account', description: 'Sign in with Email + 6-digit OTP', shortcut: '/vexon-login' },
];

export function createVexonExtension(options: VexonExtensionOptions): ExtensionFactory {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  return (pi) => {
    const featureActions = registerVexonTools(pi, { paths: options.paths, fetchImpl });

    let activeModel: ActiveModelRef | undefined;
    let thinkingLevel: ThinkingLevel = 'off';
    let balance: VexonBalanceSnapshot | null = null;
    let balanceError: string | undefined;
    let requestTuiRender: (() => void) | undefined;

    let running = false;
    let runStartedAt = 0;
    let turnCount = 0;
    let toolCount = 0;
    let currentActivity = 'Thinking';
    let spinnerIndex = 0;
    let activityTimer: ReturnType<typeof setInterval> | undefined;

    const clearActivityTimer = () => {
      if (activityTimer !== undefined) {
        clearInterval(activityTimer);
        activityTimer = undefined;
      }
    };

    const renderActivityWidget = (ctx: ExtensionContext) => {
      if (!ctx.hasUI) return;
      if (!running) {
        ctx.ui.setWidget('vexon-activity', undefined, { placement: 'aboveEditor' });
        return;
      }
      ctx.ui.setWidget(
        'vexon-activity',
        (_tui, theme) => ({
          render: (width: number) => {
            const safeWidth = Math.max(24, width);
            const frame = SPINNER_FRAMES[spinnerIndex % SPINNER_FRAMES.length] ?? '⠋';
            const elapsed = formatDuration(Date.now() - runStartedAt);
            const left = `${theme.fg('accent', frame)} ${theme.fg('text', currentActivity)} ${theme.fg('dim', `· Turn ${Math.max(1, turnCount)} · ${toolCount} tools · ${elapsed}`)}`;
            const right = theme.fg('dim', 'Esc to stop');
            const gap = safeWidth - visibleWidth(left) - visibleWidth(right);
            const line = gap >= 2
              ? `${left}${' '.repeat(gap)}${right}`
              : truncateVisible(left, safeWidth);
            return [truncateVisible(line, safeWidth)];
          },
          invalidate: () => undefined,
        }),
        { placement: 'aboveEditor' },
      );
    };

    const refreshBalanceSilently = async () => {
      const config = readConfig(options.paths);
      const apiKey = resolveEffectiveApiKey(config);
      if (!apiKey) {
        balance = null;
        balanceError = 'not signed in';
        return;
      }
      const baseUrl = resolveEffectiveBaseUrl(config);
      const result = await fetchVexonBalance({ apiKey, baseUrl, fetchImpl, timeoutMs: 6000 });
      if (result.ok) {
        balance = result.balance;
        balanceError = undefined;
      } else {
        balanceError = result.error;
      }
      requestTuiRender?.();
    };

    const buildPickerEntries = (ctx: ExtensionContext): ModelPickerEntry[] => {
      const summary = readSyncedVexonSummary(options.paths);
      const metaMap = new Map<string, { contextWindow?: number; inputPrice?: number; outputPrice?: number }>();
      for (const prov of summary.providers) {
        for (const model of prov.models) {
          metaMap.set(`${prov.id}/${model.id}`, {
            contextWindow: model.contextWindow,
            inputPrice: model.inputPrice,
            outputPrice: model.outputPrice,
          });
        }
      }

      const current = ctx.model ?? activeModel;
      const allModels = ctx.modelRegistry.getAll().filter((m) => isVexonProviderId(m.provider));
      return allModels.map((m) => {
        const meta = metaMap.get(`${m.provider}/${m.id}`);
        const entry: ModelPickerEntry = {
          provider: m.provider,
          id: m.id,
          name: m.name || m.id,
          contextWindow: meta?.contextWindow ?? m.contextWindow,
          active: current?.provider === m.provider && current?.id === m.id,
        };
        if (meta?.inputPrice !== undefined) entry.inputPrice = meta.inputPrice;
        else if (m.cost.input !== undefined) entry.inputPrice = m.cost.input;
        if (meta?.outputPrice !== undefined) entry.outputPrice = meta.outputPrice;
        else if (m.cost.output !== undefined) entry.outputPrice = m.cost.output;
        return entry;
      });
    };

    const runSyncAction = async (ctx: ExtensionContext) => {
      const config = readConfig(options.paths);
      const baseUrl = resolveEffectiveBaseUrl(config);
      if (!config.keys && !config.apiKey) {
        if (ctx.hasUI) ctx.ui.notify('Not signed in. Run /vexon-login first.', 'warning');
        return;
      }
      const discovered = await discoverAllVexonProviders({
        keys: config.keys,
        apiKey: config.apiKey,
        baseUrl,
        fetchImpl,
      });
      const sync = syncVexonToPiAgentDir(options.paths, discovered.providers);
      ctx.modelRegistry.refresh();
      if (ctx.hasUI) {
        ctx.ui.notify(`Synced ${sync.providerCount} Vexon providers (${sync.modelCount} models).`, 'info');
      }
      requestTuiRender?.();
    };

    const runModelPickerAction = async (ctx: ExtensionContext) => {
      const entries = buildPickerEntries(ctx);
      if (entries.length === 0) {
        if (ctx.hasUI) ctx.ui.notify('No Vexon models synced. Run /vexon-sync first.', 'warning');
        return;
      }
      const chosen = await openModelPricingPicker(ctx, entries);
      if (!chosen) return;
      const model = ctx.modelRegistry.find(chosen.provider, chosen.id);
      if (!model) {
        if (ctx.hasUI) ctx.ui.notify(`Model ${chosen.provider}/${chosen.id} not found.`, 'error');
        return;
      }
      const ok = await pi.setModel(model);
      if (ok) {
        activeModel = { provider: model.provider, id: model.id };
        if (ctx.hasUI) ctx.ui.notify(`Switched to ${model.provider}/${model.id}`, 'info');
        requestTuiRender?.();
      } else if (ctx.hasUI) {
        ctx.ui.notify(`No API key available for ${model.provider}/${model.id}`, 'error');
      }
    };

    const runThinkingAction = async (ctx: ExtensionContext, rawArg?: string) => {
      const arg = rawArg?.trim().toLowerCase() ?? '';
      if (arg) {
        if (!isThinkingLevel(arg)) {
          if (ctx.hasUI) ctx.ui.notify(`Invalid thinking level "${arg}". Use: ${THINKING_LEVELS.join(', ')}`, 'warning');
          return;
        }
        pi.setThinkingLevel(arg);
        thinkingLevel = arg;
        if (ctx.hasUI) ctx.ui.notify(`Thinking level: ${arg}`, 'info');
        requestTuiRender?.();
        return;
      }
      if (!ctx.hasUI) return;
      const picked = await ctx.ui.select(
        `Thinking level (current: ${thinkingLevel})`,
        [...THINKING_LEVELS],
      );
      if (picked && isThinkingLevel(picked)) {
        pi.setThinkingLevel(picked);
        thinkingLevel = picked;
        ctx.ui.notify(`Thinking level: ${picked}`, 'info');
        requestTuiRender?.();
      }
    };

    const runThemeAction = (ctx: ExtensionContext, rawArg?: string) => {
      if (!ctx.hasUI) return;
      const arg = rawArg?.trim().toLowerCase() ?? '';
      const currentName = ctx.ui.theme.name?.toLowerCase() === 'light' ? 'light' : 'dark';
      const target = arg === 'light' || arg === 'dark' ? arg : currentName === 'dark' ? 'light' : 'dark';
      const res = ctx.ui.setTheme(target);
      if (res.success) {
        ctx.ui.notify(`Theme switched to ${target}`, 'info');
        requestTuiRender?.();
      } else {
        ctx.ui.notify(res.error ?? `Could not switch theme to ${target}`, 'error');
      }
    };

    const runLoginAction = async (ctx: ExtensionContext) => {
      if (!ctx.hasUI) return;
      const existing = readConfig(options.paths);
      const baseUrl = resolveEffectiveBaseUrl(existing);
      const emailRaw = await ctx.ui.input('Vexon email', existing.email ?? 'you@example.com');
      if (!emailRaw || !emailRaw.trim()) return;
      const email = emailRaw.trim().toLowerCase();

      const requested = await requestOtpCode({ email, baseUrl, fetchImpl });
      if (!requested.ok) {
        ctx.ui.notify(requested.error, 'error');
        return;
      }
      if (requested.status === 'account-not-found') {
        const registered = await registerOtpAccount({ email, baseUrl: requested.baseUrl, fetchImpl });
        if (!registered.ok) {
          ctx.ui.notify(registered.error, 'error');
          return;
        }
      }

      const codeRaw = await ctx.ui.input(`6-digit OTP sent to ${email}`, '123456');
      if (!codeRaw || !codeRaw.trim()) return;
      const verified = await verifyOtpCode({ email, code: codeRaw.trim(), baseUrl: requested.baseUrl, fetchImpl });
      if (!verified.ok) {
        ctx.ui.notify(verified.error, 'error');
        return;
      }
      const primaryKey = Object.values(verified.keys)[0];
      if (!primaryKey) {
        ctx.ui.notify('Gateway returned no API keys.', 'error');
        return;
      }

      writeConfig(options.paths, {
        email,
        baseUrl: verified.baseUrl,
        keys: verified.keys,
        apiKey: primaryKey,
        sessionToken: verified.sessionToken,
      });
      const discovered = await discoverAllVexonProviders({
        keys: verified.keys,
        baseUrl: verified.baseUrl,
        fetchImpl,
      });
      const sync = syncVexonToPiAgentDir(options.paths, discovered.providers);
      ctx.modelRegistry.refresh();
      ctx.ui.notify(`Signed in as ${email} (${sync.providerCount} providers, ${sync.modelCount} models).`, 'info');
      void refreshBalanceSilently().catch(() => undefined);
    };

    const runDashboardAction = async (ctx: ExtensionContext) => {
      const config = readConfig(options.paths);
      const summary = readSyncedVexonSummary(options.paths);
      const baseUrl = resolveEffectiveBaseUrl(config);
      const account = config.email ?? (config.apiKey ? 'API key configured' : 'Not signed in');
      if (!ctx.hasUI) {
        const balancePart = balance ? `Balance: ${formatVexonBalance(balance)}` : 'Balance: unavailable';
        void balancePart;
        return;
      }

      if (!balance && resolveEffectiveApiKey(config)) {
        await refreshBalanceSilently().catch(() => undefined);
      }

      let open = true;
      while (open) {
        const totals = computeSessionTotals(ctx.sessionManager.getEntries());
        const usage = ctx.getContextUsage();
        const currentModel = ctx.model ?? activeModel;
        const activeModelLabel = currentModel
          ? `${currentModel.provider}/${currentModel.id}`
          : summary.defaultProvider && summary.defaultModel
            ? `${summary.defaultProvider}/${summary.defaultModel}`
            : 'none';

        const action = await openDashboardModal(ctx, {
          account,
          signedIn: Boolean(config.keys || config.apiKey),
          gatewayHost: shortGatewayHost(baseUrl),
          balance,
          balanceError,
          activeModelLabel,
          thinkingLevel,
          contextPercent: usage?.percent ?? null,
          contextWindow: usage?.contextWindow ?? ctx.model?.contextWindow ?? 0,
          inputTokens: totals.input,
          outputTokens: totals.output,
          cacheReadTokens: totals.cacheRead,
          sessionCost: totals.cost,
          toolCalls: totals.toolCalls,
          providers: summary.providers,
        });

        if (action === 'refresh') {
          await refreshBalanceSilently().catch(() => undefined);
        } else if (action === 'sync') {
          await runSyncAction(ctx);
        } else if (action === 'models') {
          open = false;
          await runModelPickerAction(ctx);
        } else {
          open = false;
        }
      }
    };

    const openPaletteAndDispatch = async (ctx: ExtensionContext) => {
      const picked = await openCommandPalette(ctx, PALETTE_ITEMS);
      if (!picked) return;
      if (picked === 'models') await runModelPickerAction(ctx);
      else if (picked === 'thinking') await runThinkingAction(ctx);
      else if (picked === 'dashboard') await runDashboardAction(ctx);
      else if (picked === 'setup') await featureActions.runSetupAction(ctx);
      else if (picked === 'keys') await featureActions.runKeysAction(ctx);
      else if (picked === 'download') await featureActions.runDownloadDesktopAction(ctx);
      else if (picked === 'sync') await runSyncAction(ctx);
      else if (picked === 'theme') runThemeAction(ctx);
      else if (picked === 'compact') ctx.compact();
      else if (picked === 'login') await runLoginAction(ctx);
    };

    pi.on('model_select', (event) => {
      activeModel = { provider: event.model.provider, id: event.model.id };
      requestTuiRender?.();
    });

    pi.on('thinking_level_select', (event) => {
      if (isThinkingLevel(event.level)) {
        thinkingLevel = event.level;
        requestTuiRender?.();
      }
    });

    pi.on('agent_start', (_event, ctx) => {
      running = true;
      runStartedAt = Date.now();
      turnCount = 0;
      toolCount = 0;
      currentActivity = 'Thinking';
      spinnerIndex = 0;
      renderActivityWidget(ctx);
      clearActivityTimer();
      activityTimer = setInterval(() => {
        spinnerIndex += 1;
        renderActivityWidget(ctx);
      }, 250);
    });

    pi.on('turn_start', () => {
      turnCount += 1;
    });

    pi.on('tool_execution_start', (event, ctx) => {
      toolCount += 1;
      currentActivity = describeToolActivity(event.toolName, event.args);
      if (ctx.hasUI) ctx.ui.setWorkingMessage(currentActivity);
      renderActivityWidget(ctx);
    });

    pi.on('agent_end', (_event, ctx) => {
      running = false;
      clearActivityTimer();
      if (ctx.hasUI) ctx.ui.setWorkingMessage();
      renderActivityWidget(ctx);
      void refreshBalanceSilently().catch(() => undefined);
    });

    pi.on('session_shutdown', () => {
      running = false;
      clearActivityTimer();
    });

    pi.on('session_start', async (_event, ctx) => {
      if (!options.hasExplicitModelFlag) {
        const currentIsVexon = ctx.model ? isVexonProviderId(ctx.model.provider) : false;
        if (!currentIsVexon) {
          const summary = readSyncedVexonSummary(options.paths);
          const preferred = summary.defaultProvider && summary.defaultModel
            ? ctx.modelRegistry.find(summary.defaultProvider, summary.defaultModel)
            : undefined;
          const fallback = preferred ?? ctx.modelRegistry.getAll().find((m) => isVexonProviderId(m.provider));
          if (fallback) {
            await pi.setModel(fallback).catch(() => undefined);
            activeModel = { provider: fallback.provider, id: fallback.id };
          }
        }
      }
      if (ctx.model) {
        activeModel = { provider: ctx.model.provider, id: ctx.model.id };
      }
      const initialThinking = pi.getThinkingLevel();
      if (isThinkingLevel(initialThinking)) {
        thinkingLevel = initialThinking;
      }

      if (!ctx.hasUI) return;
      ctx.ui.setTitle('Vexon');
      ctx.ui.setWorkingIndicator({
        frames: SPINNER_FRAMES.map((frame) => ctx.ui.theme.fg('accent', frame)),
        intervalMs: 80,
      });

      void refreshBalanceSilently().catch(() => undefined);

      ctx.ui.setHeader((tui, theme) => {
        requestTuiRender = () => tui.requestRender();
        return {
          render: (width: number) => {
            const safeWidth = Math.max(24, width);
            const config = readConfig(options.paths);
            const summary = readSyncedVexonSummary(options.paths);
            const baseUrl = resolveEffectiveBaseUrl(config);
            const account = config.email ?? (config.apiKey ? 'API key' : 'Not signed in');
            const accountStyled = config.email || config.apiKey
              ? theme.fg('text', account)
              : theme.fg('warning', account);

            const modelLabel = activeModel
              ? `${activeModel.provider}/${activeModel.id}`
              : summary.defaultProvider && summary.defaultModel
                ? `${summary.defaultProvider}/${summary.defaultModel}`
                : 'none';
            const thinkingSuffix = thinkingLevel !== 'off' ? ` ${theme.fg('dim', `· ⚡ ${thinkingLevel}`)}` : '';

            const balanceRow = balance
              ? (() => {
                const text = `◈ ${formatVexonBalance(balance)}`;
                const tone = balance.balance <= 0 ? 'error' : balance.balance < 1 ? 'warning' : 'success';
                return `${theme.fg('dim', padEndVisible('Balance', 9))}${theme.fg(tone, theme.bold(text))}`;
              })()
              : `${theme.fg('dim', padEndVisible('Balance', 9))}${theme.fg('dim', '—')}`;

            const leftLines = safeWidth >= 76
              ? [
                theme.fg('accent', theme.bold(VEXON_WORDMARK[0] ?? 'VEXON')),
                theme.fg('accent', theme.bold(VEXON_WORDMARK[1] ?? '')),
                `${theme.fg('success', '●')} ${theme.fg('muted', shortGatewayHost(baseUrl))}`,
                `${theme.fg('dim', padEndVisible('Account', 9))}${accountStyled}`,
                balanceRow,
                `${theme.fg('dim', padEndVisible('Models', 9))}${theme.fg('text', `${summary.providerCount} providers`)} ${theme.fg('dim', '·')} ${theme.fg('text', `${summary.modelCount} models`)}`,
                `${theme.fg('dim', padEndVisible('Active', 9))}${theme.fg('accent', modelLabel)}${thinkingSuffix}`,
              ]
              : [
                `${theme.bold(theme.fg('text', 'Vexon Coding Agent'))}  ${theme.fg('success', '●')} ${theme.fg('muted', shortGatewayHost(baseUrl))}`,
                `${theme.fg('dim', padEndVisible('Account', 9))}${accountStyled}`,
                balanceRow,
                `${theme.fg('dim', padEndVisible('Active', 9))}${theme.fg('accent', modelLabel)}${thinkingSuffix}`,
              ];

            const rightLines = [
              theme.bold(theme.fg('muted', 'Quick Actions')),
              `${theme.fg('accent', padEndVisible('/vexon', 16))}${theme.fg('dim', 'Command palette (Alt+V)')}`,
              `${theme.fg('accent', padEndVisible('/vexon-models', 16))}${theme.fg('dim', 'Models & pricing')}`,
              `${theme.fg('accent', padEndVisible('/vexon-balance', 16))}${theme.fg('dim', 'Dashboard & balance')}`,
              `${theme.fg('accent', padEndVisible('/vexon-thinking', 16))}${theme.fg('dim', 'Thinking level')}`,
              `${theme.fg('accent', padEndVisible('/vexon-theme', 16))}${theme.fg('dim', 'Toggle dark/light')}`,
              `${theme.fg('accent', padEndVisible('/vexon-sync', 16))}${theme.fg('dim', 'Refresh models')}`,
            ];

            const box = renderSplitBox({
              title: '◆ VEXON',
              subtitle: `v${CLI_VERSION}`,
              leftLines,
              rightLines,
              width: safeWidth,
              borderColor: (s) => theme.fg('borderMuted', s),
              titleColor: (s) => theme.fg('accent', theme.bold(s)),
              subtitleColor: (s) => theme.fg('dim', s),
            });
            return [...box.map((line) => truncateVisible(line, safeWidth)), ''];
          },
          invalidate: () => undefined,
        };
      });

      ctx.ui.setFooter((tui, theme, footerData) => {
        const prevRender = requestTuiRender;
        requestTuiRender = () => {
          prevRender?.();
          tui.requestRender();
        };
        const unsubscribe = footerData.onBranchChange(() => tui.requestRender());
        return {
          render: (width: number) => {
            const safeWidth = Math.max(20, width);
            const separator = theme.fg('borderMuted', '─'.repeat(safeWidth));

            const brand = theme.fg('accent', theme.bold('◆ VEXON'));
            const branch = footerData.getGitBranch();
            const currentModel = ctx.model ?? activeModel;
            const modelText = currentModel ? `${currentModel.provider}/${currentModel.id}` : 'no model';
            const thinkingPill = thinkingLevel !== 'off' ? ` ${theme.fg('warning', `⚡ ${thinkingLevel}`)}` : '';
            const balancePill = balance
              ? (() => {
                const tone = balance.balance <= 0 ? 'error' : balance.balance < 1 ? 'warning' : 'success';
                return `${theme.fg(tone, `◈ ${formatVexonBalance(balance)}`)} ${theme.fg('dim', '·')} `;
              })()
              : '';
            const rightTop = `${balancePill}${theme.fg('accent', modelText)}${thinkingPill}`;
            const rightTopWidth = visibleWidth(rightTop);

            const branchText = branch ? ` ${theme.fg('dim', '⎇')} ${theme.fg('muted', branch)}` : '';
            const fixedLeftWidth = visibleWidth(brand) + 3 + visibleWidth(branchText);
            const maxPathWidth = Math.max(8, safeWidth - rightTopWidth - fixedLeftWidth - 2);
            const cwdDisplay = shortenPath(ctx.cwd, options.paths.homeDir, maxPathWidth);
            const leftTop = `${brand} ${theme.fg('dim', '·')} ${theme.fg('muted', cwdDisplay)}${branchText}`;

            const topGap = safeWidth - visibleWidth(leftTop) - rightTopWidth;
            const rowTop = topGap >= 1
              ? `${leftTop}${' '.repeat(topGap)}${rightTop}`
              : truncateVisible(`${leftTop}  ${rightTop}`, safeWidth);

            const usage = ctx.getContextUsage();
            const bar = renderContextBar(usage?.percent ?? null, safeWidth < 60 ? 6 : 8);
            const barColor = bar.level === 'error' ? 'error' : bar.level === 'warning' ? 'warning' : 'success';
            const ctxWindow = usage?.contextWindow ?? ctx.model?.contextWindow ?? 0;
            const ctxSuffix = ctxWindow > 0 ? theme.fg('dim', `/${formatTokens(ctxWindow)}`) : '';

            const totals = computeSessionTotals(ctx.sessionManager.getEntries());
            const stats: string[] = [];
            if (totals.input > 0 || totals.output > 0) {
              stats.push(`${theme.fg('dim', '↑')}${theme.fg('muted', formatTokens(totals.input))} ${theme.fg('dim', '↓')}${theme.fg('muted', formatTokens(totals.output))}`);
            }
            if (totals.cacheRead > 0) {
              stats.push(`${theme.fg('dim', 'R')}${theme.fg('muted', formatTokens(totals.cacheRead))}`);
            }
            if (totals.cost > 0) {
              stats.push(theme.fg('muted', `$${totals.cost.toFixed(3)}`));
            }

            const statsSuffix = stats.length > 0 ? `  ${stats.join(theme.fg('dim', ' · '))}` : '';
            const leftBottom = `${theme.fg(barColor, bar.bar)} ${theme.fg(barColor, bar.label)}${ctxSuffix}${statsSuffix}`;
            const rightBottom = theme.fg('dim', 'Alt+V menu · Ctrl+P model');
            const bottomGap = safeWidth - visibleWidth(leftBottom) - visibleWidth(rightBottom);
            const rowBottom = bottomGap >= 2
              ? `${leftBottom}${' '.repeat(bottomGap)}${rightBottom}`
              : truncateVisible(leftBottom, safeWidth);

            return [
              truncateVisible(separator, safeWidth),
              truncateVisible(rowTop, safeWidth),
              truncateVisible(rowBottom, safeWidth),
            ];
          },
          invalidate: () => undefined,
          dispose: () => {
            unsubscribe();
            clearActivityTimer();
          },
        };
      });
    });

    pi.registerShortcut('alt+v', {
      description: 'Open Vexon Command Palette',
      handler: async (ctx) => {
        await openPaletteAndDispatch(ctx);
      },
    });

    pi.registerCommand('vexon', {
      description: 'Open interactive Vexon Command Palette',
      handler: async (_args, ctx) => {
        await openPaletteAndDispatch(ctx);
      },
    });

    pi.registerCommand('vexon-models', {
      description: 'Open searchable Vexon model & pricing picker',
      handler: async (_args, ctx) => {
        await runModelPickerAction(ctx);
      },
    });

    pi.registerCommand('vexon-balance', {
      description: 'Open Vexon account, balance, and session dashboard',
      handler: async (_args, ctx) => {
        await runDashboardAction(ctx);
      },
    });

    pi.registerCommand('vexon-status', {
      description: 'Open Vexon account, balance, and session dashboard',
      handler: async (_args, ctx) => {
        if (!ctx.hasUI) return;
        await runDashboardAction(ctx);
      },
    });

    pi.registerCommand('vexon-thinking', {
      description: 'Change thinking level (off, minimal, low, medium, high, xhigh)',
      getArgumentCompletions: (prefix) => {
        const needle = prefix.trim().toLowerCase();
        return THINKING_LEVELS
          .filter((lvl) => lvl.startsWith(needle))
          .map((lvl) => ({ value: lvl, label: lvl }));
      },
      handler: async (args, ctx) => {
        await runThinkingAction(ctx, args);
      },
    });

    pi.registerCommand('vexon-theme', {
      description: 'Switch or toggle dark/light Vexon theme',
      getArgumentCompletions: (prefix) => {
        const needle = prefix.trim().toLowerCase();
        return (['dark', 'light'] as const)
          .filter((name) => name.startsWith(needle))
          .map((name) => ({ value: name, label: name }));
      },
      handler: async (args, ctx) => {
        runThemeAction(ctx, args);
      },
    });

    pi.registerCommand('vexon-sync', {
      description: 'Refresh Vexon models and pricing from Vexon Gateway',
      handler: async (_args, ctx) => {
        await runSyncAction(ctx);
      },
    });

    pi.registerCommand('vexon-login', {
      description: 'Sign in with Vexon Email + 6-digit OTP and sync models',
      handler: async (_args, ctx) => {
        await runLoginAction(ctx);
      },
    });
  };
}
