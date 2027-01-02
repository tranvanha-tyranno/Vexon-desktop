import { execFileSync } from 'node:child_process';
import {
  compareSemver,
  discoverAllVexonProviders,
  fetchLatestNpmVersion,
  fetchVexonBalance,
  formatVexonBalance,
  probeGateway,
  registerOtpAccount,
  requestOtpCode,
  verifyOtpCode,
  type FetchFn,
} from './api.js';
import { detectLocalClients } from './client-setup.js';
import {
  hasVexonCredentials,
  maskApiKey,
  readConfig,
  resetConfig,
  resolveEffectiveApiKey,
  resolveEffectiveBaseUrl,
  resolveEffectiveMcpUrl,
  validateApiKey,
  validateBaseUrl,
  writeConfig,
} from './config.js';
import {
  CLI_VERSION,
  EXIT_CODE,
  NPM_PACKAGE_NAME,
  VEXON_DASHBOARD_URL,
  VEXON_DEFAULT_BASE_URL,
  VEXON_KEYS_URL,
} from './constants.js';
import type { Lang, Messages } from './i18n.js';
import { promptEmailOtpLogin } from './interactive-auth.js';
import { fetchUserAccountViaMcp } from './mcp-client.js';
import type { VexonPaths } from './paths.js';
import { clearVexonFromPiAgentDir, readSyncedVexonSummary, syncVexonToPiAgentDir } from './pi-sync.js';
import {
  createPalette,
  formatDelta,
  formatModelPricing,
  formatTokens,
  padEndVisible,
  renderBox,
  renderHorizontalRule,
  shouldUseColor,
  VEXON_WORDMARK,
  visibleWidth,
  type Palette,
} from './ui.js';
import { runVexonFeatureCommand } from './vexon-feature-commands.js';

export interface CommandRuntime {
  paths: VexonPaths;
  lang: Lang;
  messages: Messages;
  fetchImpl: FetchFn;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  isTty: boolean;
  now: Date;
  promptLogin?: () => Promise<boolean>;
}

interface ParsedSubFlags {
  email: string | undefined;
  code: string | undefined;
  key: string | undefined;
  baseUrl: string | undefined;
  mcpUrl: string | undefined;
  query: string | undefined;
  keyId: string | undefined;
  provider: string | undefined;
  model: string | undefined;
  wireApi: 'responses' | 'chat' | undefined;
  platform: string | undefined;
  arch: string | undefined;
  dir: string | undefined;
  channel: string;
  json: boolean;
  offline: boolean;
  dryRun: boolean;
  check: boolean;
  install: boolean;
  includeInactive: boolean;
  allowExpired: boolean;
  positionals: string[];
}

function parseSubFlags(argv: readonly string[]): ParsedSubFlags {
  const flags: ParsedSubFlags = {
    email: undefined,
    code: undefined,
    key: undefined,
    baseUrl: undefined,
    mcpUrl: undefined,
    query: undefined,
    keyId: undefined,
    provider: undefined,
    model: undefined,
    wireApi: undefined,
    platform: undefined,
    arch: undefined,
    dir: undefined,
    channel: 'latest',
    json: false,
    offline: false,
    dryRun: false,
    check: false,
    install: false,
    includeInactive: false,
    allowExpired: false,
    positionals: [],
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i] ?? '';
    if (token === '--json') flags.json = true;
    else if (token === '--offline') flags.offline = true;
    else if (token === '--dry-run') flags.dryRun = true;
    else if (token === '--check') flags.check = true;
    else if (token === '--install' || token === '--apply') flags.install = true;
    else if (token === '--all' || token === '--include-inactive') flags.includeInactive = true;
    else if (token === '--allow-expired') flags.allowExpired = true;
    else if ((token === '--email' || token === '-e') && argv[i + 1]) {
      flags.email = argv[i + 1];
      i += 1;
    } else if (token === '--code' && argv[i + 1]) {
      flags.code = argv[i + 1];
      i += 1;
    } else if ((token === '--key' || token === '-k' || token === '--api-key') && argv[i + 1]) {
      flags.key = argv[i + 1];
      i += 1;
    } else if (token === '--base-url' && argv[i + 1]) {
      flags.baseUrl = argv[i + 1];
      i += 1;
    } else if (token === '--mcp-url' && argv[i + 1]) {
      flags.mcpUrl = argv[i + 1];
      i += 1;
    } else if ((token === '--query' || token === '-q' || token === '--key-query') && argv[i + 1]) {
      flags.query = argv[i + 1];
      i += 1;
    } else if (token === '--key-id' && argv[i + 1]) {
      flags.keyId = argv[i + 1];
      i += 1;
    } else if (token === '--provider' && argv[i + 1]) {
      flags.provider = argv[i + 1];
      i += 1;
    } else if (token === '--model' && argv[i + 1]) {
      flags.model = argv[i + 1];
      i += 1;
    } else if (token === '--wire-api' && argv[i + 1]) {
      const val = argv[i + 1]?.trim().toLowerCase();
      if (val === 'responses' || val === 'chat') flags.wireApi = val;
      i += 1;
    } else if ((token === '--os' || token === '--platform') && argv[i + 1]) {
      flags.platform = argv[i + 1];
      i += 1;
    } else if (token === '--arch' && argv[i + 1]) {
      flags.arch = argv[i + 1];
      i += 1;
    } else if ((token === '--dir' || token === '--out') && argv[i + 1]) {
      flags.dir = argv[i + 1];
      i += 1;
    } else if (token === '--channel' && argv[i + 1]) {
      flags.channel = argv[i + 1] ?? 'latest';
      i += 1;
    } else if (!token.startsWith('-')) {
      flags.positionals.push(token);
    }
  }
  return flags;
}

function emitJson<TPayload>(rt: CommandRuntime, payload: TPayload): void {
  rt.stdout(`${JSON.stringify(payload, null, 2)}\n`);
}

function resolveCardWidth(defaultWidth = 74): number {
  const columns = process.stdout.columns;
  if (typeof columns === 'number' && columns >= 40) {
    return Math.min(defaultWidth, columns);
  }
  return defaultWidth;
}

function formatRow(palette: Palette, label: string, value: string, labelWidth = 12): string {
  return `${palette.dim(padEndVisible(label, labelWidth))}${value}`;
}

export function renderVexonHelp(useColor = false, width = 84): string {
  const palette = createPalette(useColor);
  const safeWidth = Math.max(48, Math.min(84, width));
  const bannerLines = safeWidth >= 60
    ? [
      palette.brand(VEXON_WORDMARK[0] ?? 'VEXON'),
      palette.brand(VEXON_WORDMARK[1] ?? ''),
      palette.muted('vexon-cli - Vexon AI coding agent harness for the terminal'),
      `${palette.dim('Gateway  ')}${palette.accent(VEXON_DEFAULT_BASE_URL)}`,
    ]
    : [
      palette.bold('vexon-cli - Vexon AI coding agent harness for the terminal'),
      `${palette.dim('Gateway  ')}${palette.accent(VEXON_DEFAULT_BASE_URL)}`,
    ];
  const banner = renderBox({
    title: '◆ VEXON',
    subtitle: `v${CLI_VERSION}`,
    lines: bannerLines,
    width: safeWidth,
    borderColor: palette.border,
    titleColor: palette.brand,
    subtitleColor: palette.dim,
  });

  const formatEntry = (cmd: string, desc: string, colWidth = 30) =>
    `  ${palette.accent(padEndVisible(cmd, colWidth))}${palette.muted(desc)}`;

  return [
    ...banner,
    '',
    palette.bold('USAGE'),
    `  ${palette.accent('vexon')} ${palette.dim('[options] [@files...] [prompt...]')}    ${palette.dim('(alias: vexon-cli)')}`,
    '',
    palette.bold('VEXON COMMANDS'),
    formatEntry('vexon', 'Launch interactive coding agent (auto Email + OTP login)'),
    formatEntry('vexon login', 'Sign in with Email + 6-digit OTP and sync models'),
    formatEntry('vexon login --email <e>', 'Send 6-digit OTP to email (add --code <otp> to finish)'),
    formatEntry('vexon login -k <key>', 'Sign in with a Vexon API key (CI/scripts)'),
    formatEntry('vexon sync', 'Refresh models and pricing from Vexon Gateway'),
    formatEntry('vexon balance [--json]', 'Show live Vexon credit balance and transactions'),
    formatEntry('vexon keys [--query <q>]', 'Read your Vexon profile, keys & expiry via MCP (user scope)'),
    formatEntry('vexon setup <client>', 'Auto-configure codex, claude, opencode, gemini, aider'),
    formatEntry('vexon config [subcommand]', 'Show config or set-lang/set-base-url/set-mcp-url'),
    formatEntry('vexon download [android]', 'Download latest Vexon Desktop or Android APK'),
    formatEntry('vexon status [--json]', 'Show signed-in account and synced model counts'),
    formatEntry('vexon models [--json]', 'List synced Vexon models with context and pricing'),
    formatEntry('vexon doctor [--offline]', 'Check Node, auth, gateway, MCP, and local clients'),
    formatEntry('vexon logout', 'Clear Vexon credentials and model entries'),
    formatEntry('vexon update [--install]', 'Check npm or install the latest vexon-cli version'),
    '',
    palette.bold('CODING AGENT OPTIONS'),
    formatEntry('-p, --print', 'Non-interactive mode: run prompt and exit'),
    formatEntry('-c, --continue', 'Continue the previous session'),
    formatEntry('-r, --resume', 'Pick a previous session to resume'),
    formatEntry('--model <provider/id>', 'Choose model (e.g. vexon-codex/gpt-5)'),
    formatEntry('--thinking <level>', 'off | minimal | low | medium | high | xhigh'),
    formatEntry('--tools <list>', 'Allowlist tool names (read,bash,edit,write,grep,find,ls)'),
    formatEntry('--no-session', 'Run without saving session history'),
    formatEntry('--list-models [query]', 'List all available models in the harness'),
    formatEntry('--export <session.jsonl>', 'Export a session transcript to HTML'),
    formatEntry('--help-all', 'Show full coding agent engine help'),
    formatEntry('-v, --version', 'Print version'),
    formatEntry('-h, --help', 'Print this help'),
    '',
    palette.bold('IN-SESSION COMMANDS'),
    formatEntry('/vexon  (Alt+V)', 'Open interactive Vexon Command Palette'),
    formatEntry('/vexon-models', 'Searchable model & pricing picker'),
    formatEntry('/vexon-balance', 'Dashboard with live balance & session stats'),
    formatEntry('/vexon-setup [client]', 'Auto-configure Codex, Claude, OpenCode, Gemini, Aider'),
    formatEntry('/vexon-keys [query]', 'Inspect account keys & expiry times via MCP'),
    formatEntry('/vexon-download [os]', 'Download latest Vexon Desktop or Android APK'),
    formatEntry('/vexon-thinking [level]', 'Change reasoning thinking level'),
    formatEntry('/vexon-theme [dark|light]', 'Switch or toggle Vexon TUI theme'),
    formatEntry('/vexon-status', 'Open account & session dashboard'),
    formatEntry('/vexon-sync', 'Re-sync models from Vexon Gateway'),
    formatEntry('/vexon-login', 'Sign in or switch Vexon account'),
    formatEntry('/model', 'Built-in model switcher'),
    formatEntry('/resume', 'Switch or resume a session'),
    '',
    `${palette.dim('Dashboard: ')}${palette.accent(VEXON_DASHBOARD_URL)}  ${palette.dim('Keys: ')}${palette.accent(VEXON_KEYS_URL)}`,
  ].join('\n') + '\n';
}

export async function runVexonCommand(
  command: string,
  rest: readonly string[],
  rt: CommandRuntime,
): Promise<number> {
  const flags = parseSubFlags(rest);
  const useColor = !flags.json && shouldUseColor(rt.isTty);
  const palette = createPalette(useColor);
  const cardWidth = resolveCardWidth();
  const config = readConfig(rt.paths);
  let baseUrl = resolveEffectiveBaseUrl(config, flags.baseUrl);
  if (flags.baseUrl) {
    const check = validateBaseUrl(flags.baseUrl);
    if (!check.ok) {
      if (flags.json) emitJson(rt, { ok: false, error: check.reason });
      else rt.stderr(`${palette.error('✕')} ${check.reason}\n`);
      return EXIT_CODE.CLI_ERROR;
    }
    baseUrl = check.url;
  }

  if (command === 'help' || command === '--help' || command === '-h') {
    rt.stdout(renderVexonHelp(useColor, resolveCardWidth(84)));
    return EXIT_CODE.OK;
  }
  if (command === '--version' || command === '-v') {
    if (flags.json) emitJson(rt, { version: CLI_VERSION });
    else rt.stdout(`${CLI_VERSION}\n`);
    return EXIT_CODE.OK;
  }

  if (command === 'logout') {
    const removedConfig = resetConfig(rt.paths);
    const removedAgentEntries = clearVexonFromPiAgentDir(rt.paths);
    if (flags.json) emitJson(rt, { ok: true, removedConfig, removedAgentEntries });
    else rt.stdout(`${palette.success('✓')} ${rt.messages.loggedOut}\n`);
    return EXIT_CODE.OK;
  }

  if (command === 'login') {
    if (flags.email && flags.code) {
      const verified = await verifyOtpCode({ email: flags.email, code: flags.code, baseUrl, fetchImpl: rt.fetchImpl });
      if (!verified.ok) {
        if (flags.json) emitJson(rt, { ok: false, error: verified.error });
        else rt.stderr(`${palette.error('✕')} ${verified.error}\n`);
        return EXIT_CODE.ERROR;
      }
      const primaryKey = Object.values(verified.keys)[0];
      if (!primaryKey) {
        if (flags.json) emitJson(rt, { ok: false, error: 'Gateway returned no API keys' });
        else rt.stderr(`${palette.error('✕')} Gateway returned no API keys\n`);
        return EXIT_CODE.ERROR;
      }
      const email = flags.email.trim().toLowerCase();
      writeConfig(rt.paths, {
        email,
        baseUrl: verified.baseUrl,
        keys: verified.keys,
        apiKey: primaryKey,
        sessionToken: verified.sessionToken,
        lang: rt.lang,
      }, rt.now);
      const discovered = await discoverAllVexonProviders({ keys: verified.keys, baseUrl: verified.baseUrl, fetchImpl: rt.fetchImpl });
      const sync = syncVexonToPiAgentDir(rt.paths, discovered.providers);
      if (flags.json) {
        emitJson(rt, { ok: true, mode: 'otp', email, baseUrl: verified.baseUrl, ...sync, failed: discovered.failed });
      } else {
        rt.stdout(`${palette.success('✓')} ${rt.messages.signedIn}: ${palette.bold(email)} ${palette.dim(`(${sync.providerCount} providers, ${sync.modelCount} models)`)}\n`);
      }
      return EXIT_CODE.OK;
    }

    if (flags.email) {
      const requested = await requestOtpCode({ email: flags.email, baseUrl, fetchImpl: rt.fetchImpl });
      if (!requested.ok) {
        if (flags.json) emitJson(rt, { ok: false, error: requested.error });
        else rt.stderr(`${palette.error('✕')} ${requested.error}\n`);
        return EXIT_CODE.ERROR;
      }
      if (requested.status === 'account-not-found') {
        const reg = await registerOtpAccount({ email: flags.email, baseUrl: requested.baseUrl, fetchImpl: rt.fetchImpl });
        if (!reg.ok) {
          if (flags.json) emitJson(rt, { ok: false, error: reg.error });
          else rt.stderr(`${palette.error('✕')} ${reg.error}\n`);
          return EXIT_CODE.ERROR;
        }
      }
      if (flags.json) emitJson(rt, { ok: true, status: 'code-sent', email: flags.email.trim().toLowerCase(), baseUrl: requested.baseUrl });
      else rt.stdout(`${palette.success('✓')} ${rt.messages.otpSent} ${palette.bold(flags.email)}. Run: ${palette.accent(`vexon login --email ${flags.email} --code 123456`)}\n`);
      return EXIT_CODE.OK;
    }

    if (flags.key) {
      const check = validateApiKey(flags.key);
      if (!check.ok) {
        if (flags.json) emitJson(rt, { ok: false, error: `${rt.messages.invalidKey}: ${check.reason}` });
        else rt.stderr(`${palette.error('✕')} ${rt.messages.invalidKey}: ${check.reason}\n`);
        return EXIT_CODE.CLI_ERROR;
      }
      writeConfig(rt.paths, { apiKey: check.key, baseUrl, lang: rt.lang }, rt.now);
      const discovered = await discoverAllVexonProviders({ apiKey: check.key, baseUrl, fetchImpl: rt.fetchImpl });
      const sync = syncVexonToPiAgentDir(rt.paths, discovered.providers);
      if (flags.json) emitJson(rt, { ok: true, mode: 'key', baseUrl, ...sync, failed: discovered.failed });
      else rt.stdout(`${palette.success('✓')} ${rt.messages.signedIn}: ${palette.bold(maskApiKey(check.key))} ${palette.dim(`(${sync.providerCount} providers, ${sync.modelCount} models)`)}\n`);
      return EXIT_CODE.OK;
    }

    if (rt.isTty && !flags.json) {
      if (rt.promptLogin) {
        const ok = await rt.promptLogin();
        return ok ? EXIT_CODE.OK : EXIT_CODE.ERROR;
      }
      const res = await promptEmailOtpLogin(rt, baseUrl);
      return res ? EXIT_CODE.OK : EXIT_CODE.ERROR;
    }

    if (flags.json) emitJson(rt, { ok: false, error: rt.messages.notSignedIn });
    else rt.stderr(`${palette.error('✕')} ${rt.messages.notSignedIn}\n`);
    return EXIT_CODE.CLI_ERROR;
  }

  if (command === 'sync') {
    if (!hasVexonCredentials(config)) {
      if (flags.json) emitJson(rt, { ok: false, error: rt.messages.notSignedIn });
      else rt.stderr(`${palette.error('✕')} ${rt.messages.notSignedIn}\n`);
      return EXIT_CODE.ERROR;
    }
    const discovered = await discoverAllVexonProviders({
      keys: config.keys,
      apiKey: config.apiKey,
      baseUrl,
      fetchImpl: rt.fetchImpl,
    });
    const sync = syncVexonToPiAgentDir(rt.paths, discovered.providers);
    if (flags.json) emitJson(rt, { ok: true, baseUrl, ...sync, failed: discovered.failed });
    else rt.stdout(`${palette.success('✓')} Synced ${palette.bold(String(sync.providerCount))} providers (${palette.bold(String(sync.modelCount))} models) from ${palette.accent(baseUrl)}.\n`);
    return EXIT_CODE.OK;
  }

  if (command === 'status') {
    const summary = readSyncedVexonSummary(rt.paths);
    const signedIn = hasVexonCredentials(config);
    const payload = {
      ok: signedIn && summary.modelCount > 0,
      cliVersion: CLI_VERSION,
      signedIn,
      email: config.email,
      keyPreview: config.apiKey ? maskApiKey(config.apiKey) : undefined,
      baseUrl,
      agentDir: rt.paths.agentDir,
      modelsFile: rt.paths.modelsFile,
      authFile: rt.paths.authFile,
      ...summary,
    };
    if (flags.json) emitJson(rt, payload);
    else {
      const stateBadge = signedIn
        ? palette.success('● Signed in')
        : palette.warning('○ Not signed in');
      const lines = [
        stateBadge,
        palette.border('─'.repeat(Math.max(10, cardWidth - 4))),
        formatRow(palette, 'Account', config.email ?? payload.keyPreview ?? palette.dim('(not signed in)')),
        formatRow(palette, 'Gateway', palette.accent(baseUrl)),
        formatRow(palette, 'Synced', `${summary.providerCount} providers · ${summary.modelCount} models`),
      ];
      if (summary.defaultProvider && summary.defaultModel) {
        lines.push(formatRow(palette, 'Default', palette.accent(`${summary.defaultProvider}/${summary.defaultModel}`)));
      }
      lines.push(formatRow(palette, 'Config dir', palette.muted(rt.paths.agentDir)));

      const box = renderBox({
        title: '◆ VEXON Status',
        subtitle: `v${CLI_VERSION}`,
        lines,
        width: cardWidth,
        borderColor: palette.border,
        titleColor: palette.brand,
        subtitleColor: palette.dim,
      });
      rt.stdout(`${box.join('\n')}\n`);
    }
    return EXIT_CODE.OK;
  }

  if (command === 'balance') {
    const apiKey = resolveEffectiveApiKey(config);
    if (!apiKey) {
      if (flags.json) emitJson(rt, { ok: false, error: rt.messages.notSignedIn });
      else rt.stderr(`${palette.error('✕')} ${rt.messages.notSignedIn}\n`);
      return EXIT_CODE.ERROR;
    }
    const result = await fetchVexonBalance({ apiKey, baseUrl, fetchImpl: rt.fetchImpl });
    if (!result.ok) {
      if (flags.json) emitJson(rt, { ok: false, error: result.error });
      else rt.stderr(`${palette.error('✕')} ${result.error}\n`);
      return EXIT_CODE.ERROR;
    }
    if (flags.json) {
      emitJson(rt, { ok: true, baseUrl: result.baseUrl, ...result.balance });
      return EXIT_CODE.OK;
    }
    const formatted = `◈ ${formatVexonBalance(result.balance)}`;
    const balanceStyled = result.balance.balance <= 0
      ? palette.error(palette.bold(formatted))
      : result.balance.balance < 1
        ? palette.warning(palette.bold(formatted))
        : palette.success(palette.bold(formatted));
    const lines: string[] = [
      formatRow(palette, 'Account', config.email ?? maskApiKey(apiKey)),
      formatRow(palette, 'Gateway', palette.accent(result.baseUrl)),
      formatRow(palette, 'Balance', balanceStyled),
    ];
    if (result.balance.updatedAt) {
      lines.push(formatRow(palette, 'Updated', palette.dim(result.balance.updatedAt)));
    }
    const txs = result.balance.transactions?.slice(0, 5)
      ?? (result.balance.lastTransaction ? [result.balance.lastTransaction] : []);
    if (txs.length > 0) {
      lines.push(renderHorizontalRule(Math.max(10, cardWidth - 4), palette.border));
      lines.push(palette.bold('Recent Transactions'));
      for (const tx of txs) {
        const deltaText = formatDelta(tx.delta, result.balance.currency);
        const deltaStyled = tx.delta < 0
          ? palette.error(padEndVisible(deltaText, 11))
          : palette.success(padEndVisible(deltaText, 11));
        const detail = [tx.model, tx.reason].filter(Boolean).join(' · ') || 'usage';
        lines.push(`  ${deltaStyled}${palette.muted(detail)}`);
      }
    }
    const box = renderBox({
      title: '◆ VEXON Balance',
      subtitle: `v${CLI_VERSION}`,
      lines,
      width: cardWidth,
      borderColor: palette.border,
      titleColor: palette.brand,
      subtitleColor: palette.dim,
    });
    rt.stdout(`${box.join('\n')}\n`);
    return EXIT_CODE.OK;
  }

  const featureExit = await runVexonFeatureCommand(command, flags, config, rt, palette, cardWidth);
  if (featureExit !== null) {
    return featureExit;
  }

  if (command === 'models') {
    const summary = readSyncedVexonSummary(rt.paths);
    if (flags.json) {
      emitJson(rt, { ok: true, baseUrl, ...summary });
      return EXIT_CODE.OK;
    }
    if (summary.modelCount === 0) {
      rt.stdout(`${palette.warning('○')} ${rt.messages.noModelsSynced}\n`);
      return EXIT_CODE.OK;
    }
    const lines: string[] = [
      `${palette.brand('◆ VEXON Models')} ${palette.dim(`(${summary.providerCount} providers · ${summary.modelCount} models)`)}`,
      '',
    ];
    for (const provider of summary.providers) {
      lines.push(`${palette.accent('◆')} ${palette.bold(`[${provider.id}]`)} ${palette.muted(provider.name)} ${palette.dim(`(${provider.modelCount})`)}`);
      let maxIdLen = 16;
      for (const model of provider.models) {
        maxIdLen = Math.max(maxIdLen, visibleWidth(`${provider.id}/${model.id}`));
      }
      maxIdLen = Math.min(maxIdLen + 2, 46);
      for (const model of provider.models) {
        const isDefault = summary.defaultProvider === provider.id && summary.defaultModel === model.id;
        const ctx = model.contextWindow ? palette.dim(padEndVisible(formatTokens(model.contextWindow), 6)) : '';
        const priceRaw = formatModelPricing(model.inputPrice, model.outputPrice);
        const price = priceRaw
          ? priceRaw === 'free'
            ? palette.success(padEndVisible(priceRaw, 12))
            : palette.muted(padEndVisible(priceRaw, 12))
          : '';
        const meta = `${ctx}${price}`.trimEnd();
        const marker = isDefault ? ` ${palette.warning('★ default')}` : '';
        const idStyled = `${provider.id}/${palette.accent(model.id)}`;
        lines.push(`  ${palette.dim('·')} ${padEndVisible(idStyled, maxIdLen)}${meta}${marker}`);
      }
      lines.push('');
    }
    rt.stdout(`${lines.join('\n').trimEnd()}\n`);
    return EXIT_CODE.OK;
  }

  if (command === 'doctor') {
    const summary = readSyncedVexonSummary(rt.paths);
    const signedIn = hasVexonCredentials(config);
    const mcpUrl = resolveEffectiveMcpUrl(config, flags.mcpUrl);
    const gateway = flags.offline
      ? { ok: true as const, baseUrl, latencyMs: 0, offline: true }
      : { ...(await probeGateway({ preferredBaseUrl: baseUrl, fetchImpl: rt.fetchImpl })), offline: false };
    const mcp = !signedIn || flags.offline
      ? { url: mcpUrl, reachable: false, skipped: true as const, error: undefined as string | undefined }
      : await (async () => {
        const snapshot = await fetchUserAccountViaMcp({
          config,
          mcpUrl: flags.mcpUrl,
          fetchImpl: rt.fetchImpl,
          now: rt.now,
        });
        return {
          url: snapshot.mcpUrl ?? mcpUrl,
          reachable: snapshot.mcpReachable,
          skipped: false as const,
          error: snapshot.mcpReachable ? undefined : snapshot.mcpError,
        };
      })();
    const clients = detectLocalClients(rt.paths);
    const legacyClients = clients.filter((c) => c.usesLegacyDomain);
    const healthy = signedIn && summary.modelCount > 0 && gateway.ok;
    const payload = {
      ok: healthy,
      cliVersion: CLI_VERSION,
      nodeVersion: process.versions.node,
      signedIn,
      email: config.email,
      baseUrl,
      gateway,
      mcp,
      clients,
      agentDir: rt.paths.agentDir,
      providerCount: summary.providerCount,
      modelCount: summary.modelCount,
    };
    if (flags.json) emitJson(rt, payload);
    else {
      const okMark = palette.success('✓');
      const warnMark = palette.warning('!');
      const failMark = palette.error('✕');
      const gatewayDetail = gateway.ok
        ? gateway.offline
          ? `${palette.dim('offline check skipped')} ${palette.accent(`(${gateway.baseUrl})`)}`
          : `${palette.success(rt.messages.gatewayOnline)} ${palette.dim(`(${gateway.latencyMs}ms)`)} ${palette.accent(gateway.baseUrl)}`
        : `${palette.error(rt.messages.gatewayOffline)}: ${gateway.error}`;
      const mcpDetail = mcp.skipped
        ? `${palette.dim(flags.offline ? 'offline check skipped' : 'sign in first')} ${palette.accent(`(${mcp.url})`)}`
        : mcp.reachable
          ? `${palette.success('reachable')} ${palette.accent(mcp.url)}`
          : `${palette.warning('unreachable')} ${palette.dim(mcp.error ? `(${mcp.error})` : '')}`.trimEnd();
      const clientSummary = legacyClients.length > 0
        ? `${palette.warning(`${legacyClients.length} legacy`)} ${palette.dim(`(${legacyClients.map((c) => c.id).join(', ')})`)}`
        : `${clients.filter((c) => c.usesVexonAiVn).length} on vexon.ai.vn · ${clients.filter((c) => c.exists).length}/${clients.length} configured`;

      const lines = [
        `${okMark} ${padEndVisible('Node.js', 10)}${palette.muted(`v${process.versions.node}`)}`,
        `${signedIn ? okMark : failMark} ${padEndVisible('Auth', 10)}${signedIn ? palette.success('OK') : palette.error('MISSING')}`,
        `${gateway.ok ? okMark : failMark} ${padEndVisible('Gateway', 10)}${gatewayDetail}`,
        `${mcp.skipped ? palette.dim('○') : mcp.reachable ? okMark : warnMark} ${padEndVisible('MCP', 10)}${mcpDetail}`,
        `${legacyClients.length > 0 ? warnMark : okMark} ${padEndVisible('Clients', 10)}${clientSummary}`,
        `${summary.modelCount > 0 ? okMark : failMark} ${padEndVisible('Models', 10)}${summary.providerCount} providers · ${summary.modelCount} models`,
      ];
      if (!healthy) {
        lines.push(palette.border('─'.repeat(Math.max(10, cardWidth - 4))));
        lines.push(`${palette.dim('Next: ')}${palette.accent(!signedIn ? 'vexon login' : summary.modelCount === 0 ? 'vexon sync' : 'Check network / gateway')}`);
      } else if (legacyClients.length > 0) {
        lines.push(palette.border('─'.repeat(Math.max(10, cardWidth - 4))));
        lines.push(`${palette.dim('Migrate: ')}${palette.accent(`vexon setup ${legacyClients[0]?.id ?? 'codex'}`)}`);
      }

      const box = renderBox({
        title: '◆ VEXON Doctor',
        subtitle: `v${CLI_VERSION}`,
        lines,
        width: cardWidth,
        borderColor: palette.border,
        titleColor: palette.brand,
        subtitleColor: palette.dim,
      });
      rt.stdout(`${box.join('\n')}\n`);
    }
    return healthy ? EXIT_CODE.OK : EXIT_CODE.ERROR;
  }

  if (command === 'update') {
    const latest = await fetchLatestNpmVersion({ channel: flags.channel, fetchImpl: rt.fetchImpl });
    if (!latest.ok) {
      if (flags.json) emitJson(rt, { ok: false, currentVersion: CLI_VERSION, error: latest.error });
      else rt.stderr(`${palette.error('✕')} ${latest.error}\n`);
      return EXIT_CODE.ERROR;
    }
    const updateAvailable = compareSemver(latest.version, CLI_VERSION) > 0;
    const targetSpec = `${NPM_PACKAGE_NAME}@${latest.channel}`;
    const updateCommand = `npm install -g ${targetSpec}`;
    if (flags.install && !flags.check && updateAvailable) {
      const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
      try {
        execFileSync(npmBin, ['install', '-g', targetSpec], {
          encoding: 'utf8',
          shell: process.platform === 'win32',
          windowsHide: true,
          stdio: flags.json ? 'pipe' : 'inherit',
        });
        if (flags.json) {
          emitJson(rt, {
            ok: true,
            installed: true,
            currentVersion: CLI_VERSION,
            latestVersion: latest.version,
            updateAvailable: false,
            updateCommand,
          });
        } else {
          rt.stdout(`${palette.success('✓')} Updated ${NPM_PACKAGE_NAME} from v${CLI_VERSION} to v${latest.version}.\n`);
        }
        return EXIT_CODE.OK;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (flags.json) {
          emitJson(rt, {
            ok: false,
            installed: false,
            currentVersion: CLI_VERSION,
            latestVersion: latest.version,
            updateAvailable,
            updateCommand,
            error: message,
          });
        } else {
          rt.stderr(`${palette.error('✕')} Auto-update failed: ${message}\n${palette.dim('Run manually: ')}${palette.accent(updateCommand)}\n`);
        }
        return EXIT_CODE.ERROR;
      }
    }
    if (flags.json) {
      emitJson(rt, { ok: true, currentVersion: CLI_VERSION, latestVersion: latest.version, updateAvailable, updateCommand });
    } else if (updateAvailable) {
      const box = renderBox({
        title: '◆ VEXON Update',
        subtitle: `${CLI_VERSION} → ${latest.version}`,
        lines: [
          palette.warning(rt.messages.updateAvailable),
          `${palette.dim('Run: ')}${palette.accent(updateCommand)}`,
          `${palette.dim('Or:  ')}${palette.accent('vexon update --install')}`,
        ],
        width: cardWidth,
        borderColor: palette.border,
        titleColor: palette.brand,
        subtitleColor: palette.warning,
      });
      rt.stdout(`${box.join('\n')}\n`);
    } else {
      rt.stdout(`${palette.success('✓')} ${rt.messages.upToDate} ${palette.dim(`(v${CLI_VERSION})`)}\n`);
    }
    return EXIT_CODE.OK;
  }

  rt.stdout(renderVexonHelp(useColor, resolveCardWidth(84)));
  return EXIT_CODE.OK;
}
