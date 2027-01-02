import type { ExtensionFactory } from '@mariozechner/pi-coding-agent';
import type { FetchFn } from './api.js';
import { hasVexonCredentials, readConfig } from './config.js';
import { EXIT_CODE } from './constants.js';
import { getMessages, resolveLang } from './i18n.js';
import { promptEmailOtpLogin } from './interactive-auth.js';
import { resolveVexonPaths } from './paths.js';
import { readSyncedVexonSummary, repairVexonAgentFiles } from './pi-sync.js';
import { ensureSearchTools } from './tools-bootstrap.js';
import { runVexonCommand } from './vexon-commands.js';
import { createVexonExtension } from './vexon-extension.js';

export interface RunEngineInput {
  args: string[];
  extensionFactories: ExtensionFactory[];
}

export interface RunCliDeps {
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  fetchImpl?: FetchFn;
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  isTty?: boolean;
  now?: Date;
  promptLogin?: () => Promise<boolean>;
  runEngine?: (input: RunEngineInput) => Promise<void>;
}

const VEXON_COMMANDS = new Set([
  'login',
  'logout',
  'sync',
  'status',
  'models',
  'balance',
  'keys',
  'profile',
  'setup',
  'config',
  'download',
  'desktop',
  'doctor',
  'update',
  'help',
]);

function shouldBypassAutoLogin(argv: readonly string[]): boolean {
  return argv.some((arg) =>
    arg === '--api-key'
    || arg === '--list-models'
    || arg === '--export'
    || arg === '--offline'
    || arg === '--help-all'
    || arg === '--version'
    || arg === '-v',
  );
}

export async function runCli(argv: readonly string[], deps: RunCliDeps = {}): Promise<number> {
  const env = deps.env ?? process.env;
  const stdout = deps.stdout ?? ((text: string) => { process.stdout.write(text); });
  const stderr = deps.stderr ?? ((text: string) => { process.stderr.write(text); });
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const isTty = deps.isTty ?? Boolean(process.stdout.isTTY && process.stdin.isTTY);
  const now = deps.now ?? new Date();
  const paths = resolveVexonPaths(env, deps.homeDir);

  env.VEXON_CODING_AGENT_DIR = paths.agentDir;
  if (!env.PI_SKIP_VERSION_CHECK) {
    env.PI_SKIP_VERSION_CHECK = '1';
  }
  repairVexonAgentFiles(paths);
  const config = readConfig(paths);
  const lang = resolveLang(undefined, env, config.lang);
  const messages = getMessages(lang);

  const first = argv[0];
  if (first === '--help' || first === '-h' || first === '--version' || first === '-v') {
    return runVexonCommand(first, argv.slice(1), {
      paths, lang, messages, fetchImpl, stdout, stderr, isTty, now, promptLogin: deps.promptLogin,
    });
  }
  if (first && VEXON_COMMANDS.has(first)) {
    return runVexonCommand(first, argv.slice(1), {
      paths, lang, messages, fetchImpl, stdout, stderr, isTty, now, promptLogin: deps.promptLogin,
    });
  }

  const piArgs = argv.map((arg) => (arg === '--help-all' ? '--help' : arg));

  const summary = readSyncedVexonSummary(paths);
  const needsLogin = !hasVexonCredentials(config) || summary.modelCount === 0;

  if (needsLogin && isTty && !shouldBypassAutoLogin(argv)) {
    if (deps.promptLogin) {
      const ok = await deps.promptLogin();
      if (!ok) return EXIT_CODE.ERROR;
    } else {
      const res = await promptEmailOtpLogin({ paths, lang, messages, fetchImpl, now });
      if (!res) return EXIT_CODE.ERROR;
    }
  }

  const hasExplicitModelFlag = argv.some((arg) =>
    arg === '--model'
    || arg.startsWith('--model=')
    || arg === '--provider'
    || arg.startsWith('--provider='),
  );
  const extensionFactories: ExtensionFactory[] = [
    createVexonExtension({ paths, fetchImpl, hasExplicitModelFlag }),
  ];

  if (deps.runEngine) {
    await deps.runEngine({ args: piArgs, extensionFactories });
    return EXIT_CODE.OK;
  }

  if (!shouldBypassAutoLogin(argv)) {
    await ensureSearchTools({
      agentDir: paths.agentDir,
      env,
      fetchImpl,
      offline: env.PI_OFFLINE === '1' || env.PI_OFFLINE === 'true',
      stdout,
    });
  }

  const { main } = await import('@mariozechner/pi-coding-agent');
  await main(piArgs, { extensionFactories });
  return EXIT_CODE.OK;
}
