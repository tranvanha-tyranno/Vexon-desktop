import {
  compareSemver,
  discoverAllVexonProviders,
  fetchLatestNpmVersion,
  probeGateway,
  registerOtpAccount,
  requestOtpCode,
  verifyOtpCode,
  type FetchFn,
} from './api.js';
import {
  hasVexonCredentials,
  maskApiKey,
  readConfig,
  resetConfig,
  resolveEffectiveBaseUrl,
  validateApiKey,
  validateBaseUrl,
  writeConfig,
} from './config.js';
import { CLI_VERSION, EXIT_CODE, NPM_PACKAGE_NAME, VEXON_KEYS_URL } from './constants.js';
import type { Lang, Messages } from './i18n.js';
import { promptEmailOtpLogin } from './interactive-auth.js';
import type { VexonPaths } from './paths.js';
import { clearVexonFromPiAgentDir, readSyncedVexonSummary, syncVexonToPiAgentDir } from './pi-sync.js';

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
  channel: string;
  json: boolean;
  offline: boolean;
}

function parseSubFlags(argv: readonly string[]): ParsedSubFlags {
  const flags: ParsedSubFlags = {
    email: undefined,
    code: undefined,
    key: undefined,
    baseUrl: undefined,
    channel: 'latest',
    json: false,
    offline: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--json') flags.json = true;
    else if (token === '--offline') flags.offline = true;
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
    } else if (token === '--channel' && argv[i + 1]) {
      flags.channel = argv[i + 1] ?? 'latest';
      i += 1;
    }
  }
  return flags;
}

function emitJson<TPayload>(rt: CommandRuntime, payload: TPayload): void {
  rt.stdout(`${JSON.stringify(payload, null, 2)}\n`);
}

export function renderVexonHelp(): string {
  return [
    `vexon-cli v${CLI_VERSION} - Vexon AI coding agent harness for the terminal`,
    '',
    'USAGE:',
    '  vexon [options] [@files...] [prompt...]    (alias: vexon-cli)',
    '',
    'VEXON COMMANDS:',
    '  vexon                         Launch interactive coding agent (auto Email + OTP login)',
    '  vexon login                   Sign in with Email + 6-digit OTP and sync models',
    '  vexon login --email <e>       Send 6-digit OTP to email (add --code <otp> to finish)',
    '  vexon login -k <key>          Sign in with a Vexon API key (CI/scripts)',
    '  vexon sync                    Refresh models and pricing from Vexon Gateway',
    '  vexon status [--json]         Show signed-in account and synced model counts',
    '  vexon models [--json]         List synced Vexon models',
    '  vexon doctor [--offline]      Check Node version, auth, gateway, and agent files',
    '  vexon logout                  Clear Vexon credentials and model entries',
    '  vexon update [--check]        Check npm registry for newer vexon-cli version',
    '',
    'CODING AGENT OPTIONS:',
    '  -p, --print                   Non-interactive mode: run prompt and exit',
    '  -c, --continue                Continue the previous session',
    '  -r, --resume                  Pick a previous session to resume',
    '  --model <provider/id>         Choose model (e.g. vexon-codex/gpt-5)',
    '  --thinking <level>            off | minimal | low | medium | high | xhigh',
    '  --tools <list>                Allowlist tool names (read,bash,edit,write,grep,find,ls)',
    '  --no-session                  Run without saving session history',
    '  --list-models [query]         List all available models in the harness',
    '  --export <session.jsonl>      Export a session transcript to HTML',
    '  --help-all                    Show full coding agent engine help',
    '  -v, --version                 Print version',
    '  -h, --help                    Print this help',
    '',
    'IN-SESSION COMMANDS:',
    '  /model                        Switch between synced Vexon models',
    '  /resume                       Switch or resume a session',
    '  /vexon-status                 Show account and gateway status',
    '  /vexon-sync                   Re-sync models from Vexon Gateway',
    '  /vexon-login                  Sign in or switch Vexon account',
    '',
    `Dashboard: ${VEXON_KEYS_URL}`,
  ].join('\n') + '\n';
}

export async function runVexonCommand(
  command: string,
  rest: readonly string[],
  rt: CommandRuntime,
): Promise<number> {
  const flags = parseSubFlags(rest);
  const config = readConfig(rt.paths);
  let baseUrl = resolveEffectiveBaseUrl(config, flags.baseUrl);
  if (flags.baseUrl) {
    const check = validateBaseUrl(flags.baseUrl);
    if (!check.ok) {
      if (flags.json) emitJson(rt, { ok: false, error: check.reason });
      else rt.stderr(`Error: ${check.reason}\n`);
      return EXIT_CODE.CLI_ERROR;
    }
    baseUrl = check.url;
  }

  if (command === 'help' || command === '--help' || command === '-h') {
    rt.stdout(renderVexonHelp());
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
    else rt.stdout(`${rt.messages.loggedOut}\n`);
    return EXIT_CODE.OK;
  }

  if (command === 'login') {
    if (flags.email && flags.code) {
      const verified = await verifyOtpCode({ email: flags.email, code: flags.code, baseUrl, fetchImpl: rt.fetchImpl });
      if (!verified.ok) {
        if (flags.json) emitJson(rt, { ok: false, error: verified.error });
        else rt.stderr(`Error: ${verified.error}\n`);
        return EXIT_CODE.ERROR;
      }
      const primaryKey = Object.values(verified.keys)[0];
      if (!primaryKey) {
        if (flags.json) emitJson(rt, { ok: false, error: 'Gateway returned no API keys' });
        else rt.stderr('Error: Gateway returned no API keys\n');
        return EXIT_CODE.ERROR;
      }
      const email = flags.email.trim().toLowerCase();
      writeConfig(rt.paths, { email, baseUrl: verified.baseUrl, keys: verified.keys, apiKey: primaryKey, lang: rt.lang }, rt.now);
      const discovered = await discoverAllVexonProviders({ keys: verified.keys, baseUrl: verified.baseUrl, fetchImpl: rt.fetchImpl });
      const sync = syncVexonToPiAgentDir(rt.paths, discovered.providers);
      if (flags.json) {
        emitJson(rt, { ok: true, mode: 'otp', email, baseUrl: verified.baseUrl, ...sync, failed: discovered.failed });
      } else {
        rt.stdout(`${rt.messages.signedIn}: ${email} (${sync.providerCount} providers, ${sync.modelCount} models)\n`);
      }
      return EXIT_CODE.OK;
    }

    if (flags.email) {
      const requested = await requestOtpCode({ email: flags.email, baseUrl, fetchImpl: rt.fetchImpl });
      if (!requested.ok) {
        if (flags.json) emitJson(rt, { ok: false, error: requested.error });
        else rt.stderr(`Error: ${requested.error}\n`);
        return EXIT_CODE.ERROR;
      }
      if (requested.status === 'account-not-found') {
        const reg = await registerOtpAccount({ email: flags.email, baseUrl: requested.baseUrl, fetchImpl: rt.fetchImpl });
        if (!reg.ok) {
          if (flags.json) emitJson(rt, { ok: false, error: reg.error });
          else rt.stderr(`Error: ${reg.error}\n`);
          return EXIT_CODE.ERROR;
        }
      }
      if (flags.json) emitJson(rt, { ok: true, status: 'code-sent', email: flags.email.trim().toLowerCase(), baseUrl: requested.baseUrl });
      else rt.stdout(`${rt.messages.otpSent} ${flags.email}. Run: vexon login --email ${flags.email} --code 123456\n`);
      return EXIT_CODE.OK;
    }

    if (flags.key) {
      const check = validateApiKey(flags.key);
      if (!check.ok) {
        if (flags.json) emitJson(rt, { ok: false, error: `${rt.messages.invalidKey}: ${check.reason}` });
        else rt.stderr(`Error: ${rt.messages.invalidKey}: ${check.reason}\n`);
        return EXIT_CODE.CLI_ERROR;
      }
      writeConfig(rt.paths, { apiKey: check.key, baseUrl, lang: rt.lang }, rt.now);
      const discovered = await discoverAllVexonProviders({ apiKey: check.key, baseUrl, fetchImpl: rt.fetchImpl });
      const sync = syncVexonToPiAgentDir(rt.paths, discovered.providers);
      if (flags.json) emitJson(rt, { ok: true, mode: 'key', baseUrl, ...sync, failed: discovered.failed });
      else rt.stdout(`${rt.messages.signedIn}: ${maskApiKey(check.key)} (${sync.providerCount} providers, ${sync.modelCount} models)\n`);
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
    else rt.stderr(`Error: ${rt.messages.notSignedIn}\n`);
    return EXIT_CODE.CLI_ERROR;
  }

  if (command === 'sync') {
    if (!hasVexonCredentials(config)) {
      if (flags.json) emitJson(rt, { ok: false, error: rt.messages.notSignedIn });
      else rt.stderr(`Error: ${rt.messages.notSignedIn}\n`);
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
    else rt.stdout(`Synced ${sync.providerCount} providers (${sync.modelCount} models).\n`);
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
      rt.stdout(`Vexon CLI v${CLI_VERSION}\n`);
      rt.stdout(`  Account: ${config.email ?? payload.keyPreview ?? '(not signed in)'}\n`);
      rt.stdout(`  Gateway: ${baseUrl}\n`);
      rt.stdout(`  Synced:  ${summary.providerCount} providers, ${summary.modelCount} models\n`);
      if (summary.defaultProvider && summary.defaultModel) {
        rt.stdout(`  Default: ${summary.defaultProvider}/${summary.defaultModel}\n`);
      }
      rt.stdout(`  Dir:     ${rt.paths.agentDir}\n`);
    }
    return EXIT_CODE.OK;
  }

  if (command === 'models') {
    const summary = readSyncedVexonSummary(rt.paths);
    if (flags.json) {
      emitJson(rt, { ok: true, baseUrl, ...summary });
      return EXIT_CODE.OK;
    }
    if (summary.modelCount === 0) {
      rt.stdout(`${rt.messages.noModelsSynced}\n`);
      return EXIT_CODE.OK;
    }
    rt.stdout(`Synced Vexon models (${summary.modelCount}):\n`);
    for (const provider of summary.providers) {
      rt.stdout(`  [${provider.id}] ${provider.name} (${provider.modelCount})\n`);
      for (const model of provider.models) {
        rt.stdout(`    - ${provider.id}/${model.id}\n`);
      }
    }
    return EXIT_CODE.OK;
  }

  if (command === 'doctor') {
    const summary = readSyncedVexonSummary(rt.paths);
    const signedIn = hasVexonCredentials(config);
    const gateway = flags.offline
      ? { ok: true as const, baseUrl, latencyMs: 0, offline: true }
      : { ...(await probeGateway({ preferredBaseUrl: baseUrl, fetchImpl: rt.fetchImpl })), offline: false };
    const healthy = signedIn && summary.modelCount > 0 && gateway.ok;
    const payload = {
      ok: healthy,
      cliVersion: CLI_VERSION,
      nodeVersion: process.versions.node,
      signedIn,
      email: config.email,
      baseUrl,
      gateway,
      agentDir: rt.paths.agentDir,
      providerCount: summary.providerCount,
      modelCount: summary.modelCount,
    };
    if (flags.json) emitJson(rt, payload);
    else {
      rt.stdout(`Vexon Doctor (v${CLI_VERSION})\n`);
      rt.stdout(`  Node:    v${process.versions.node}\n`);
      rt.stdout(`  Auth:    ${signedIn ? 'OK' : 'MISSING'}\n`);
      rt.stdout(`  Gateway: ${gateway.ok ? `${rt.messages.gatewayOnline} (${gateway.baseUrl})` : `${rt.messages.gatewayOffline}: ${gateway.error}`}\n`);
      rt.stdout(`  Models:  ${summary.providerCount} providers, ${summary.modelCount} models\n`);
    }
    return healthy ? EXIT_CODE.OK : EXIT_CODE.ERROR;
  }

  if (command === 'update') {
    const latest = await fetchLatestNpmVersion({ channel: flags.channel, fetchImpl: rt.fetchImpl });
    if (!latest.ok) {
      if (flags.json) emitJson(rt, { ok: false, currentVersion: CLI_VERSION, error: latest.error });
      else rt.stderr(`Error: ${latest.error}\n`);
      return EXIT_CODE.ERROR;
    }
    const updateAvailable = compareSemver(latest.version, CLI_VERSION) > 0;
    const updateCommand = `npm install -g ${NPM_PACKAGE_NAME}@${latest.channel}`;
    if (flags.json) {
      emitJson(rt, { ok: true, currentVersion: CLI_VERSION, latestVersion: latest.version, updateAvailable, updateCommand });
    } else if (updateAvailable) {
      rt.stdout(`${rt.messages.updateAvailable}: ${CLI_VERSION} -> ${latest.version}\nRun: ${updateCommand}\n`);
    } else {
      rt.stdout(`${rt.messages.upToDate} (v${CLI_VERSION})\n`);
    }
    return EXIT_CODE.OK;
  }

  rt.stdout(renderVexonHelp());
  return EXIT_CODE.OK;
}
