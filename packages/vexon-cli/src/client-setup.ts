import path from 'node:path';
import { z } from 'zod';
import type { FetchFn } from './api.js';
import {
  canonicalizeGatewayBaseUrl,
  maskApiKey,
  readConfig,
  resolveEffectiveBaseUrl,
  writeConfig,
  type VexonConfig,
} from './config.js';
import { VEXON_DEFAULT_BASE_URL } from './constants.js';
import { fileExists, readTextIfExists, writeFileAtomic } from './fs-utils.js';
import {
  fetchUserAccountViaMcp,
  matchVexonKeys,
  resolveKeySecretForSetup,
  type VexonKeyRecord,
  type VexonUserProfile,
} from './mcp-client.js';
import type { VexonPaths } from './paths.js';

export type SupportedClientId = 'codex' | 'claude' | 'opencode' | 'gemini' | 'aider' | 'vexon';

export interface SupportedClientDescriptor {
  id: SupportedClientId;
  label: string;
  aliases: readonly string[];
  defaultGroup: string;
  configSummary: string;
}

export const SUPPORTED_CLIENTS: readonly SupportedClientDescriptor[] = [
  {
    id: 'codex',
    label: 'OpenAI Codex CLI',
    aliases: ['codex', 'codex-cli', 'openai-codex', 'openai'],
    defaultGroup: 'codex',
    configSummary: '~/.codex/config.toml & ~/.codex/auth.json',
  },
  {
    id: 'claude',
    label: 'Claude Code',
    aliases: ['claude', 'claude-code', 'claudecode', 'anthropic'],
    defaultGroup: 'anthropic',
    configSummary: '~/.claude/settings.json',
  },
  {
    id: 'opencode',
    label: 'OpenCode CLI',
    aliases: ['opencode', 'open-code', 'openchamber'],
    defaultGroup: 'codex',
    configSummary: '~/.config/opencode/opencode.json & ~/.local/share/opencode/auth.json',
  },
  {
    id: 'gemini',
    label: 'Gemini CLI',
    aliases: ['gemini', 'gemini-cli'],
    defaultGroup: 'gemini',
    configSummary: '~/.gemini/.env',
  },
  {
    id: 'aider',
    label: 'Aider',
    aliases: ['aider'],
    defaultGroup: 'codex',
    configSummary: '~/.aider.conf.yml',
  },
  {
    id: 'vexon',
    label: 'Vexon CLI',
    aliases: ['vexon', 'vexon-cli', 'pi'],
    defaultGroup: 'codex',
    configSummary: '~/.vexon/config.json',
  },
];

export function normalizeClientId(raw: string): SupportedClientId | null {
  const needle = raw.trim().toLowerCase();
  if (!needle) return null;
  for (const client of SUPPORTED_CLIENTS) {
    if (client.id === needle || client.aliases.includes(needle)) {
      return client.id;
    }
  }
  return null;
}

export function getClientDescriptor(id: SupportedClientId): SupportedClientDescriptor {
  for (const client of SUPPORTED_CLIENTS) {
    if (client.id === id) return client;
  }
  return {
    id: 'codex',
    label: 'OpenAI Codex CLI',
    aliases: ['codex'],
    defaultGroup: 'codex',
    configSummary: '~/.codex/config.toml & ~/.codex/auth.json',
  };
}

export interface SetupFileChange {
  path: string;
  action: 'created' | 'updated' | 'would-create' | 'would-update';
  summary: string;
}

export interface ClientSetupSuccess {
  ok: true;
  client: SupportedClientId;
  clientLabel: string;
  baseUrl: string;
  dryRun: boolean;
  source: 'mcp' | 'local';
  mcpUrl?: string;
  mcpReachable: boolean;
  mcpWarning?: string;
  profile: VexonUserProfile;
  selectedKey: VexonKeyRecord;
  files: SetupFileChange[];
}

export interface ClientSetupFailure {
  ok: false;
  error: string;
  mcpReachable?: boolean;
  mcpUrl?: string;
  availableKeys?: VexonKeyRecord[];
}

export type ClientSetupResult = ClientSetupSuccess | ClientSetupFailure;

type JsonValue = z.infer<typeof z.json>;
type JsonObject = Record<string, JsonValue>;

const JsonObjectSchema = z.record(z.string(), z.json());

function parseExistingJsonObject(
  filePath: string,
): { ok: true; data: JsonObject; existed: boolean } | { ok: false; error: string } {
  const existed = fileExists(filePath);
  if (!existed) {
    return { ok: true, data: {}, existed: false };
  }
  const raw = readTextIfExists(filePath);
  if (raw === null || raw.trim() === '') {
    return { ok: true, data: {}, existed: true };
  }
  try {
    const parsed = JsonObjectSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      return { ok: false, error: `Existing file is not a JSON object: ${filePath}` };
    }
    return { ok: true, data: parsed.data, existed: true };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return { ok: false, error: `Could not parse existing JSON at ${filePath}: ${msg}` };
  }
}

function escapeTomlString(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n');
}

function formatTomlString(value: string): string {
  return `"${escapeTomlString(value)}"`;
}

function isTomlTableHeader(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('[') || trimmed.startsWith('[[')) return null;
  const closeIdx = trimmed.indexOf(']');
  if (closeIdx <= 1) return null;
  const after = trimmed.slice(closeIdx + 1).trim();
  if (after && !after.startsWith('#')) return null;
  return trimmed.slice(1, closeIdx).trim();
}

function upsertKeyInRange(
  lines: string[],
  startIdx: number,
  endIdx: number,
  key: string,
  formattedValue: string,
  onlyIfMissing = false,
): number {
  const keyRe = new RegExp(`^\\s*${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=`);
  for (let i = startIdx; i < endIdx; i += 1) {
    if (keyRe.test(lines[i] ?? '')) {
      if (!onlyIfMissing) {
        lines[i] = `${key} = ${formattedValue}`;
      }
      return endIdx;
    }
  }
  let insertAt = endIdx;
  while (insertAt > startIdx && (lines[insertAt - 1] ?? '').trim() === '') {
    insertAt -= 1;
  }
  lines.splice(insertAt, 0, `${key} = ${formattedValue}`);
  return endIdx + 1;
}

export function upsertCodexConfigToml(
  existingContent: string | null,
  options: {
    baseUrl: string;
    model?: string;
    providerId?: string;
    providerName?: string;
    wireApi?: 'responses' | 'chat';
  },
): string {
  const providerId = options.providerId?.trim() || 'vexon';
  const providerName = options.providerName?.trim() || 'Vexon';
  const baseUrl = canonicalizeGatewayBaseUrl(options.baseUrl) || VEXON_DEFAULT_BASE_URL;
  const wireApi = options.wireApi ?? 'responses';
  const sectionHeader = `model_providers.${providerId}`;

  const rawLines = existingContent ? existingContent.replace(/\r\n/g, '\n').split('\n') : [];
  while (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') {
    rawLines.pop();
  }

  let firstTableIdx = rawLines.findIndex((line) => {
    const trimmed = line.trim();
    return trimmed.startsWith('[');
  });
  if (firstTableIdx === -1) {
    firstTableIdx = rawLines.length;
  }

  let topEnd = firstTableIdx;
  topEnd = upsertKeyInRange(rawLines, 0, topEnd, 'model_provider', formatTomlString(providerId), false);
  if (options.model?.trim()) {
    topEnd = upsertKeyInRange(rawLines, 0, topEnd, 'model', formatTomlString(options.model.trim()), false);
  } else {
    topEnd = upsertKeyInRange(rawLines, 0, topEnd, 'model', formatTomlString('gpt-5.4'), true);
  }

  let sectionStart = -1;
  for (let i = topEnd; i < rawLines.length; i += 1) {
    const header = isTomlTableHeader(rawLines[i] ?? '');
    if (header === sectionHeader) {
      sectionStart = i;
      break;
    }
  }

  if (sectionStart === -1) {
    if (rawLines.length > 0 && rawLines[rawLines.length - 1] !== '') {
      rawLines.push('');
    }
    rawLines.push(`[${sectionHeader}]`);
    rawLines.push(`name = ${formatTomlString(providerName)}`);
    rawLines.push(`base_url = ${formatTomlString(baseUrl)}`);
    rawLines.push(`wire_api = ${formatTomlString(wireApi)}`);
    rawLines.push('requires_openai_auth = true');
  } else {
    let sectionEnd = rawLines.length;
    for (let i = sectionStart + 1; i < rawLines.length; i += 1) {
      const trimmed = (rawLines[i] ?? '').trim();
      if (trimmed.startsWith('[')) {
        sectionEnd = i;
        break;
      }
    }
    sectionEnd = upsertKeyInRange(rawLines, sectionStart + 1, sectionEnd, 'name', formatTomlString(providerName), false);
    sectionEnd = upsertKeyInRange(rawLines, sectionStart + 1, sectionEnd, 'base_url', formatTomlString(baseUrl), false);
    sectionEnd = upsertKeyInRange(rawLines, sectionStart + 1, sectionEnd, 'wire_api', formatTomlString(wireApi), false);
    upsertKeyInRange(rawLines, sectionStart + 1, sectionEnd, 'requires_openai_auth', 'true', false);
  }

  return `${rawLines.join('\n')}\n`;
}

function stripTrailingV1(url: string): string {
  return url.trim().replace(/\/+$/, '').replace(/\/v1$/i, '');
}

function upsertKeyValueLines(
  existingContent: string | null,
  entries: ReadonlyArray<{ key: string; value: string; separator: '=' | ': ' }>,
): string {
  const lines = existingContent ? existingContent.replace(/\r\n/g, '\n').split('\n') : [];
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  for (const entry of entries) {
    const pattern = entry.separator === '='
      ? new RegExp(`^\\s*(?:export\\s+)?${entry.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=`)
      : new RegExp(`^\\s*${entry.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:`);
    const formatted = `${entry.key}${entry.separator}${entry.value}`;
    const idx = lines.findIndex((line) => pattern.test(line));
    if (idx >= 0) {
      lines[idx] = formatted;
    } else {
      lines.push(formatted);
    }
  }
  return `${lines.join('\n')}\n`;
}

function toAction(existed: boolean, dryRun: boolean): SetupFileChange['action'] {
  if (dryRun) return existed ? 'would-update' : 'would-create';
  return existed ? 'updated' : 'created';
}

export function applyClientConfigFiles(params: {
  client: SupportedClientId;
  apiKey: string;
  baseUrl: string;
  paths: VexonPaths;
  env?: NodeJS.ProcessEnv;
  model?: string;
  group?: string;
  wireApi?: 'responses' | 'chat';
  dryRun?: boolean;
  now?: Date;
}): { ok: true; files: SetupFileChange[]; effectiveBaseUrl: string } | { ok: false; error: string } {
  const env = params.env ?? process.env;
  const homeDir = params.paths.homeDir;
  const dryRun = Boolean(params.dryRun);
  const canonicalBaseUrl = canonicalizeGatewayBaseUrl(params.baseUrl) || VEXON_DEFAULT_BASE_URL;
  const masked = maskApiKey(params.apiKey);

  if (params.client === 'codex') {
    const codexDir = env.CODEX_HOME?.trim() ? path.resolve(env.CODEX_HOME.trim()) : path.join(homeDir, '.codex');
    const configPath = path.join(codexDir, 'config.toml');
    const authPath = path.join(codexDir, 'auth.json');

    const authParsed = parseExistingJsonObject(authPath);
    if (!authParsed.ok) return authParsed;

    const configExisted = fileExists(configPath);
    const existingToml = readTextIfExists(configPath);
    const nextToml = upsertCodexConfigToml(existingToml, {
      baseUrl: canonicalBaseUrl,
      model: params.model,
      wireApi: params.wireApi,
    });

    const nextAuth = {
      ...authParsed.data,
      OPENAI_API_KEY: params.apiKey,
    };

    if (!dryRun) {
      writeFileAtomic(configPath, nextToml, 0o600);
      writeFileAtomic(authPath, `${JSON.stringify(nextAuth, null, 2)}\n`, 0o600);
    }

    return {
      ok: true,
      effectiveBaseUrl: canonicalBaseUrl,
      files: [
        {
          path: configPath,
          action: toAction(configExisted, dryRun),
          summary: `model_provider="vexon", base_url="${canonicalBaseUrl}", requires_openai_auth=true`,
        },
        {
          path: authPath,
          action: toAction(authParsed.existed, dryRun),
          summary: `OPENAI_API_KEY=${masked}`,
        },
      ],
    };
  }

  if (params.client === 'claude') {
    const claudeDir = env.CLAUDE_CONFIG_DIR?.trim()
      ? path.resolve(env.CLAUDE_CONFIG_DIR.trim())
      : path.join(homeDir, '.claude');
    const settingsPath = path.join(claudeDir, 'settings.json');
    const parsed = parseExistingJsonObject(settingsPath);
    if (!parsed.ok) return parsed;

    const anthropicBaseUrl = stripTrailingV1(canonicalBaseUrl);
    const existingEnv = JsonObjectSchema.safeParse(parsed.data.env);
    const nextEnv = new Map<string, JsonValue>(existingEnv.success ? Object.entries(existingEnv.data) : []);
    nextEnv.set('ANTHROPIC_BASE_URL', anthropicBaseUrl);
    nextEnv.set('ANTHROPIC_AUTH_TOKEN', params.apiKey);
    nextEnv.set('ANTHROPIC_API_KEY', params.apiKey);
    const nextSettings = new Map<string, JsonValue>(Object.entries(parsed.data));
    nextSettings.set('env', Object.fromEntries(nextEnv));
    if (params.model?.trim()) {
      nextSettings.set('model', params.model.trim());
    }

    if (!dryRun) {
      writeFileAtomic(settingsPath, `${JSON.stringify(Object.fromEntries(nextSettings), null, 2)}\n`, 0o600);
    }

    return {
      ok: true,
      effectiveBaseUrl: anthropicBaseUrl,
      files: [
        {
          path: settingsPath,
          action: toAction(parsed.existed, dryRun),
          summary: `ANTHROPIC_BASE_URL="${anthropicBaseUrl}", ANTHROPIC_AUTH_TOKEN=${masked}`,
        },
      ],
    };
  }

  if (params.client === 'opencode') {
    const configHome = env.XDG_CONFIG_HOME?.trim()
      ? path.resolve(env.XDG_CONFIG_HOME.trim())
      : path.join(homeDir, '.config');
    const dataHome = env.XDG_DATA_HOME?.trim()
      ? path.resolve(env.XDG_DATA_HOME.trim())
      : path.join(homeDir, '.local', 'share');

    const configPath = path.join(configHome, 'opencode', 'opencode.json');
    const authPath = path.join(dataHome, 'opencode', 'auth.json');

    const cfgParsed = parseExistingJsonObject(configPath);
    if (!cfgParsed.ok) return cfgParsed;
    const authParsed = parseExistingJsonObject(authPath);
    if (!authParsed.ok) return authParsed;

    const slug = params.group?.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const providerId = slug && slug !== 'default' ? `vexon-${slug}` : 'vexon-codex';

    const sectionKey = cfgParsed.data.providers !== undefined || cfgParsed.data.provider === undefined
      ? 'providers'
      : 'provider';
    const existingSection = JsonObjectSchema.safeParse(cfgParsed.data[sectionKey]);
    const sectionObj: JsonObject = existingSection.success ? { ...existingSection.data } : {};
    const existingProvider = JsonObjectSchema.safeParse(sectionObj[providerId]);
    const prevProviderObj: JsonObject = existingProvider.success ? existingProvider.data : {};
    const existingSettings = JsonObjectSchema.safeParse(prevProviderObj.settings);
    const existingOptions = JsonObjectSchema.safeParse(prevProviderObj.options);

    const prevName = z.string().safeParse(prevProviderObj.name);
    const prevPkg = z.string().safeParse(prevProviderObj.package);
    const nextProvider = new Map<string, JsonValue>(Object.entries(prevProviderObj));
    nextProvider.set('name', prevName.success ? prevName.data : `Vexon ${slug ? slug.toUpperCase() : 'Codex'}`);
    if (sectionKey === 'providers') {
      const nextProvSettings = new Map<string, JsonValue>(existingSettings.success ? Object.entries(existingSettings.data) : []);
      nextProvSettings.set('baseURL', canonicalBaseUrl);
      nextProvider.set('package', prevPkg.success ? prevPkg.data : 'aisdk:@ai-sdk/openai-compatible');
      nextProvider.set('settings', Object.fromEntries(nextProvSettings));
    } else {
      const nextProvOptions = new Map<string, JsonValue>(existingOptions.success ? Object.entries(existingOptions.data) : []);
      nextProvOptions.set('baseURL', canonicalBaseUrl);
      nextProvider.set('options', Object.fromEntries(nextProvOptions));
    }
    sectionObj[providerId] = Object.fromEntries(nextProvider);

    const nextCfg = {
      ...cfgParsed.data,
      [sectionKey]: sectionObj,
    };
    const nextAuth = {
      ...authParsed.data,
      [providerId]: {
        type: 'api',
        key: params.apiKey,
      },
    };

    if (!dryRun) {
      writeFileAtomic(configPath, `${JSON.stringify(nextCfg, null, 2)}\n`, 0o600);
      writeFileAtomic(authPath, `${JSON.stringify(nextAuth, null, 2)}\n`, 0o600);
    }

    return {
      ok: true,
      effectiveBaseUrl: canonicalBaseUrl,
      files: [
        {
          path: configPath,
          action: toAction(cfgParsed.existed, dryRun),
          summary: `${sectionKey}.${providerId}.baseURL="${canonicalBaseUrl}"`,
        },
        {
          path: authPath,
          action: toAction(authParsed.existed, dryRun),
          summary: `${providerId}=${masked}`,
        },
      ],
    };
  }

  if (params.client === 'gemini') {
    const geminiDir = path.join(homeDir, '.gemini');
    const envPath = path.join(geminiDir, '.env');
    const existed = fileExists(envPath);
    const nextEnv = upsertKeyValueLines(readTextIfExists(envPath), [
      { key: 'GOOGLE_GEMINI_BASE_URL', value: canonicalBaseUrl, separator: '=' },
      { key: 'GEMINI_API_KEY', value: params.apiKey, separator: '=' },
    ]);
    if (!dryRun) {
      writeFileAtomic(envPath, nextEnv, 0o600);
    }
    return {
      ok: true,
      effectiveBaseUrl: canonicalBaseUrl,
      files: [
        {
          path: envPath,
          action: toAction(existed, dryRun),
          summary: `GOOGLE_GEMINI_BASE_URL="${canonicalBaseUrl}", GEMINI_API_KEY=${masked}`,
        },
      ],
    };
  }

  if (params.client === 'aider') {
    const aiderPath = path.join(homeDir, '.aider.conf.yml');
    const existed = fileExists(aiderPath);
    const entries: Array<{ key: string; value: string; separator: '=' | ': ' }> = [
      { key: 'openai-api-base', value: canonicalBaseUrl, separator: ': ' },
      { key: 'openai-api-key', value: params.apiKey, separator: ': ' },
    ];
    if (params.model?.trim()) {
      entries.push({ key: 'model', value: params.model.trim(), separator: ': ' });
    }
    const nextYaml = upsertKeyValueLines(readTextIfExists(aiderPath), entries);
    if (!dryRun) {
      writeFileAtomic(aiderPath, nextYaml, 0o600);
    }
    return {
      ok: true,
      effectiveBaseUrl: canonicalBaseUrl,
      files: [
        {
          path: aiderPath,
          action: toAction(existed, dryRun),
          summary: `openai-api-base="${canonicalBaseUrl}", openai-api-key=${masked}`,
        },
      ],
    };
  }

  const existed = fileExists(params.paths.configFile);
  const group = params.group?.trim().toLowerCase();
  if (!dryRun) {
    const patch: VexonConfig = {
      apiKey: params.apiKey,
      baseUrl: canonicalBaseUrl,
    };
    if (group) {
      patch.keys = { [group]: params.apiKey };
    }
    writeConfig(params.paths, patch, params.now);
  }
  return {
    ok: true,
    effectiveBaseUrl: canonicalBaseUrl,
    files: [
      {
        path: params.paths.configFile,
        action: toAction(existed, dryRun),
        summary: `baseUrl="${canonicalBaseUrl}", apiKey=${masked}`,
      },
    ],
  };
}

export async function setupClientWithVexonKey(params: {
  client: SupportedClientId;
  paths: VexonPaths;
  keyId?: string;
  keyQuery?: string;
  baseUrl?: string;
  mcpUrl?: string;
  model?: string;
  wireApi?: 'responses' | 'chat';
  dryRun?: boolean;
  allowExpired?: boolean;
  fetchImpl?: FetchFn;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}): Promise<ClientSetupResult> {
  const config = readConfig(params.paths);
  const descriptor = getClientDescriptor(params.client);

  const account = await fetchUserAccountViaMcp({
    config,
    query: params.keyQuery,
    provider: params.keyQuery ? undefined : descriptor.defaultGroup,
    includeInactive: Boolean(params.allowExpired),
    mcpUrl: params.mcpUrl,
    fetchImpl: params.fetchImpl,
    env: params.env,
    now: params.now,
  });

  if (account.keys.length === 0) {
    return {
      ok: false,
      error: account.mcpError ?? 'No Vexon API keys found for this account. Run `vexon login` first.',
      mcpReachable: account.mcpReachable,
      mcpUrl: account.mcpUrl,
      availableKeys: [],
    };
  }

  const matched = matchVexonKeys({
    keys: account.keys,
    keyId: params.keyId,
    query: params.keyQuery,
    clientHint: params.client,
  });

  if (!matched.best) {
    const queryDesc = params.keyId ?? params.keyQuery ?? params.client;
    const mcpHint = account.mcpReachable
      ? ''
      : ` (Vexon MCP server at ${account.mcpUrl ?? 'https://api.vexon.ai.vn/mcp'} was unavailable: ${account.mcpError ?? 'unreachable'})`;
    return {
      ok: false,
      error: `Could not find a Vexon key matching "${queryDesc}" in your account${mcpHint}.`,
      mcpReachable: account.mcpReachable,
      mcpUrl: account.mcpUrl,
      availableKeys: account.keys,
    };
  }

  const selected = matched.best;
  if (!params.allowExpired && (selected.status === 'expired' || selected.status === 'revoked' || selected.status === 'disabled')) {
    const expiryInfo = selected.expiresAt ? ` (expired at ${selected.expiresAt})` : '';
    return {
      ok: false,
      error: `Matched key "${selected.name}" (${selected.maskedKey}) is ${selected.status}${expiryInfo}. Pick an active key or pass allowExpired.`,
      mcpReachable: account.mcpReachable,
      mcpUrl: account.mcpUrl,
      availableKeys: account.keys,
    };
  }

  const resolvedSecret = await resolveKeySecretForSetup({
    config,
    key: selected,
    secretsById: account.secretsById,
    mcpUrl: params.mcpUrl,
    fetchImpl: params.fetchImpl,
    env: params.env,
  });
  if (!resolvedSecret.ok) {
    return {
      ok: false,
      error: resolvedSecret.error,
      mcpReachable: account.mcpReachable,
      mcpUrl: account.mcpUrl,
      availableKeys: account.keys,
    };
  }

  const effectiveBaseUrl = params.baseUrl?.trim()
    ? canonicalizeGatewayBaseUrl(params.baseUrl.trim())
    : resolvedSecret.baseUrl || resolveEffectiveBaseUrl(config);

  const applied = applyClientConfigFiles({
    client: params.client,
    apiKey: resolvedSecret.apiKey,
    baseUrl: effectiveBaseUrl,
    paths: params.paths,
    env: params.env,
    model: params.model,
    group: selected.group ?? descriptor.defaultGroup,
    wireApi: params.wireApi,
    dryRun: params.dryRun,
    now: params.now,
  });
  if (!applied.ok) {
    return {
      ok: false,
      error: applied.error,
      mcpReachable: account.mcpReachable,
      mcpUrl: account.mcpUrl,
    };
  }

  return {
    ok: true,
    client: params.client,
    clientLabel: descriptor.label,
    baseUrl: applied.effectiveBaseUrl,
    dryRun: Boolean(params.dryRun),
    source: account.source,
    mcpUrl: account.mcpUrl,
    mcpReachable: account.mcpReachable,
    mcpWarning: account.mcpReachable ? undefined : account.mcpError,
    profile: account.profile,
    selectedKey: selected,
    files: applied.files,
  };
}

export interface DetectedLocalClient {
  id: Exclude<SupportedClientId, 'vexon'>;
  label: string;
  configPath: string;
  configSummary: string;
  exists: boolean;
  usesVexonAiVn: boolean;
  usesLegacyDomain: boolean;
}

const LEGACY_HOST_PATTERN = /vexonshop\.shop|luminostech\.tech/i;
const CANONICAL_HOST_PATTERN = /vexon\.ai\.vn/i;

export function detectLocalClients(
  paths: VexonPaths,
  env: NodeJS.ProcessEnv = process.env,
): DetectedLocalClient[] {
  const homeDir = paths.homeDir;
  const codexDir = env.CODEX_HOME?.trim() ? path.resolve(env.CODEX_HOME.trim()) : path.join(homeDir, '.codex');
  const claudeDir = env.CLAUDE_CONFIG_DIR?.trim()
    ? path.resolve(env.CLAUDE_CONFIG_DIR.trim())
    : path.join(homeDir, '.claude');
  const configHome = env.XDG_CONFIG_HOME?.trim()
    ? path.resolve(env.XDG_CONFIG_HOME.trim())
    : path.join(homeDir, '.config');

  const targets: { id: Exclude<SupportedClientId, 'vexon'>; configPath: string }[] = [
    { id: 'codex', configPath: path.join(codexDir, 'config.toml') },
    { id: 'claude', configPath: path.join(claudeDir, 'settings.json') },
    { id: 'opencode', configPath: path.join(configHome, 'opencode', 'opencode.json') },
    { id: 'gemini', configPath: path.join(homeDir, '.gemini', '.env') },
    { id: 'aider', configPath: path.join(homeDir, '.aider.conf.yml') },
  ];

  return targets.map(({ id, configPath }) => {
    const desc = getClientDescriptor(id);
    const content = readTextIfExists(configPath);
    if (content === null) {
      return {
        id,
        label: desc.label,
        configPath,
        configSummary: desc.configSummary,
        exists: false,
        usesVexonAiVn: false,
        usesLegacyDomain: false,
      };
    }
    return {
      id,
      label: desc.label,
      configPath,
      configSummary: desc.configSummary,
      exists: true,
      usesVexonAiVn: CANONICAL_HOST_PATTERN.test(content),
      usesLegacyDomain: LEGACY_HOST_PATTERN.test(content),
    };
  });
}
