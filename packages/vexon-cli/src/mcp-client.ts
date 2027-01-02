import { z } from 'zod';
import type { FetchFn } from './api.js';
import {
  buildMcpUrlCandidates,
  canonicalizeGatewayBaseUrl,
  maskApiKey,
  resolveEffectiveBaseUrl,
  resolveEffectiveMcpUrl,
  resolveMcpAuthTokens,
  type VexonConfig,
} from './config.js';
import { CLI_VERSION, VEXON_DEFAULT_BASE_URL, VEXON_MCP_PROTOCOL_VERSION } from './constants.js';
import type { MatchableKeyRecord } from './key-matcher.js';
import {
  JsonRpcResponseSchema,
  McpToolCallResultSchema,
  RawDesktopReleaseSchema,
  RawKeyItemSchema,
  RawKeyListEnvelopeSchema,
  RawKeySecretSchema,
  RawProfileEnvelopeSchema,
  RawProfileSchema,
  type JsonObject,
  type JsonValue,
} from './mcp-schemas.js';

export { matchVexonKeys, type KeyMatchCandidate } from './key-matcher.js';

export interface VexonUserProfile {
  email?: string;
  displayName?: string;
  role: 'user';
  plan?: string;
  balance?: number;
  currency?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type VexonKeyRecord = MatchableKeyRecord;

export interface VexonKeyWithSecret extends VexonKeyRecord {
  apiKey?: string;
}

export interface VexonMcpAccountSnapshot {
  source: 'mcp' | 'local';
  mcpUrl?: string;
  mcpReachable: boolean;
  mcpError?: string;
  profile: VexonUserProfile;
  keys: VexonKeyRecord[];
  secretsById: Map<string, string>;
}

export interface VexonMcpDesktopRelease {
  version: string;
  tagName?: string;
  publishedAt?: string;
  releaseUrl?: string;
  assetName?: string;
  downloadUrl: string;
  sizeBytes?: number;
  sha256?: string;
  platform?: string;
  arch?: string;
}

function parseSseJsonRpc(bodyText: string, expectedId: number): JsonValue | null {
  const lines = bodyText.split(/\r?\n/);
  let dataLines: string[] = [];
  let lastParsed: JsonValue | null = null;

  const flush = (): JsonValue | null => {
    if (dataLines.length === 0) return null;
    const payload = dataLines.join('\n').trim();
    dataLines = [];
    if (!payload || payload === '[DONE]') return null;
    try {
      const parsed = z.json().safeParse(JSON.parse(payload));
      if (!parsed.success) return null;
      lastParsed = parsed.data;
      const rpc = JsonRpcResponseSchema.safeParse(parsed.data);
      if (rpc.success && rpc.data.id === expectedId) {
        return parsed.data;
      }
    } catch {
      return null;
    }
    return null;
  };

  for (const line of lines) {
    if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart());
    } else if (line.trim() === '') {
      const matched = flush();
      if (matched !== null) return matched;
    }
  }
  const matched = flush();
  return matched ?? lastParsed;
}

function extractMcpToolPayload(result: JsonValue | undefined): { ok: true; payload: JsonValue } | { ok: false; error: string } {
  const parsed = McpToolCallResultSchema.safeParse(result);
  if (!parsed.success) {
    return { ok: true, payload: result ?? null };
  }
  if (parsed.data.isError) {
    const errText = parsed.data.content?.map((c) => c.text).filter(Boolean).join('\n').trim();
    return { ok: false, error: errText || 'Vexon MCP tool returned an error' };
  }
  if (parsed.data.structuredContent !== undefined) {
    return { ok: true, payload: parsed.data.structuredContent };
  }
  const textBlocks: string[] = [];
  for (const item of parsed.data.content ?? []) {
    if (item.type === 'text' && item.text !== undefined) {
      textBlocks.push(item.text);
    }
  }
  const joined = textBlocks.join('\n').trim();
  if (!joined) {
    return { ok: true, payload: {} };
  }
  try {
    const jsonParsed = z.json().safeParse(JSON.parse(joined));
    return { ok: true, payload: jsonParsed.success ? jsonParsed.data : { text: joined } };
  } catch {
    return { ok: true, payload: { text: joined } };
  }
}

function normalizeProfile(raw: JsonValue, fallbackEmail?: string): VexonUserProfile {
  const envParsed = RawProfileEnvelopeSchema.safeParse(raw);
  const directParsed = RawProfileSchema.safeParse(raw);
  const src = (envParsed.success ? (envParsed.data.profile ?? envParsed.data.user ?? envParsed.data.data) : undefined)
    ?? (directParsed.success ? directParsed.data : undefined);

  const profile: VexonUserProfile = {
    role: 'user',
  };
  const email = src?.email ?? fallbackEmail;
  if (email) profile.email = email;
  const displayName = src?.displayName ?? src?.display_name ?? src?.name;
  if (displayName) profile.displayName = displayName;
  const plan = src?.plan ?? src?.tier;
  if (plan) profile.plan = plan;
  const balance = src?.balance ?? src?.credits;
  if (balance !== undefined) profile.balance = balance;
  if (src?.currency) profile.currency = src.currency;
  const createdAt = src?.createdAt ?? src?.created_at;
  if (createdAt) profile.createdAt = createdAt;
  const updatedAt = src?.updatedAt ?? src?.updated_at;
  if (updatedAt) profile.updatedAt = updatedAt;
  return profile;
}

interface ExpiryRemaining {
  remainingSeconds?: number;
  remainingDays?: number;
}

function computeRemainingFromExpiry(
  expiresAt: string | undefined,
  now: Date,
): ExpiryRemaining {
  if (!expiresAt) return {};
  const ts = Date.parse(expiresAt);
  if (!Number.isFinite(ts)) return {};
  const diffSec = Math.max(0, Math.floor((ts - now.getTime()) / 1000));
  return {
    remainingSeconds: diffSec,
    remainingDays: Number((diffSec / 86_400).toFixed(2)),
  };
}

function normalizeKeyItem(
  raw: z.infer<typeof RawKeyItemSchema>,
  index: number,
  now: Date,
): VexonKeyWithSecret {
  const id = raw.id ?? raw.keyId ?? raw.key_id ?? `mcp-key-${index + 1}`;
  const plan = raw.plan ?? raw.packageName ?? raw.package_name ?? raw.productName ?? raw.product_name;
  const label = raw.label ?? raw.title;
  const group = raw.group ?? raw.provider;
  const name = raw.name ?? label ?? plan ?? (group ? `Vexon ${group}` : id);
  const secret = raw.apiKey ?? raw.api_key ?? raw.key ?? raw.secret;
  const masked = raw.maskedKey ?? raw.masked_key ?? raw.keyPreview ?? raw.key_preview
    ?? (secret ? maskApiKey(secret) : '****');
  const createdAt = raw.createdAt ?? raw.created_at;
  const purchasedAt = raw.purchasedAt ?? raw.purchased_at;
  const expiresAt = raw.expiresAt ?? raw.expires_at ?? raw.expiredAt ?? raw.expired_at;
  const lastUsedAt = raw.lastUsedAt ?? raw.last_used_at;
  const computed = computeRemainingFromExpiry(expiresAt, now);
  const remainingSeconds = raw.remainingSeconds ?? raw.remaining_seconds ?? computed.remainingSeconds;
  const remainingDays = raw.remainingDays ?? raw.remaining_days ?? computed.remainingDays;

  let status = (raw.status ?? (raw.active === false ? 'inactive' : 'active')).toLowerCase();
  if (status === 'active' && expiresAt) {
    const expTs = Date.parse(expiresAt);
    if (Number.isFinite(expTs) && expTs <= now.getTime()) {
      status = 'expired';
    }
  }

  const record: VexonKeyWithSecret = {
    id,
    name,
    status,
    maskedKey: masked,
    source: 'mcp',
  };
  if (label) record.label = label;
  if (plan) record.plan = plan;
  if (group) record.group = group;
  if (raw.provider) record.provider = raw.provider;
  if (createdAt) record.createdAt = createdAt;
  if (purchasedAt) record.purchasedAt = purchasedAt;
  if (expiresAt) record.expiresAt = expiresAt;
  if (lastUsedAt) record.lastUsedAt = lastUsedAt;
  if (remainingSeconds !== undefined) record.remainingSeconds = remainingSeconds;
  if (remainingDays !== undefined) record.remainingDays = remainingDays;
  if (raw.balance !== undefined) record.balance = raw.balance;
  if (raw.quota !== undefined) record.quota = raw.quota;
  if (raw.used !== undefined) record.used = raw.used;
  const baseUrl = raw.baseUrl ?? raw.base_url;
  if (baseUrl) record.baseUrl = canonicalizeGatewayBaseUrl(baseUrl);
  if (raw.models && raw.models.length > 0) record.models = raw.models;
  const notes = raw.notes ?? raw.description;
  if (notes) record.notes = notes;
  if (secret) record.apiKey = secret;
  return record;
}

export class VexonMcpClient {
  private readonly authTokens: readonly string[];
  private readonly candidates: readonly string[];
  private readonly fetchImpl: FetchFn;
  private readonly timeoutMs: number;
  private activeToken: string | undefined;
  private activeUrl: string | undefined;
  private sessionId: string | undefined;
  private initialized = false;
  private initPromise: Promise<{ ok: true; url: string } | { ok: false; error: string }> | undefined;
  private rpcId = 1;

  constructor(options: {
    apiKey?: string;
    authTokens?: readonly string[];
    mcpUrl?: string;
    baseUrl?: string;
    fetchImpl?: FetchFn;
    timeoutMs?: number;
  }) {
    const tokens: string[] = [];
    const seen = new Set<string>();
    const addToken = (raw: string | undefined) => {
      const trimmed = raw?.trim();
      if (!trimmed || seen.has(trimmed)) return;
      seen.add(trimmed);
      tokens.push(trimmed);
    };
    if (options.authTokens) {
      for (const t of options.authTokens) addToken(t);
    }
    addToken(options.apiKey);
    this.authTokens = tokens;
    this.activeToken = tokens[0];
    this.candidates = buildMcpUrlCandidates(options.mcpUrl, options.baseUrl);
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.timeoutMs = options.timeoutMs ?? 12_000;
  }

  getActiveUrl(): string | undefined {
    return this.activeUrl;
  }

  private async postJsonRpc(
    url: string,
    method: string,
    params: JsonObject,
    isNotification = false,
    tokenOverride?: string,
  ): Promise<{ ok: true; result: JsonValue | undefined; sessionId?: string } | { ok: false; status?: number; error: string }> {
    const id = isNotification ? undefined : this.rpcId++;
    const body = isNotification
      ? { jsonrpc: '2.0', method, params }
      : { jsonrpc: '2.0', id, method, params };
    const bearer = tokenOverride ?? this.activeToken ?? '';

    const headers = new Headers({
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${bearer}`,
      'mcp-protocol-version': VEXON_MCP_PROTOCOL_VERSION,
      'x-vexon-scope': 'user',
    });
    if (this.sessionId) {
      headers.set('mcp-session-id', this.sessionId);
    }

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }

    const returnedSession = response.headers.get('mcp-session-id')?.trim() || undefined;
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        return {
          ok: false,
          status: response.status,
          error: `Vexon MCP authentication failed (HTTP ${response.status}). Check your login credentials.`,
        };
      }
      return {
        ok: false,
        status: response.status,
        error: `Vexon MCP endpoint returned HTTP ${response.status}`,
      };
    }

    if (isNotification || response.status === 202 || response.status === 204) {
      return { ok: true, result: null, sessionId: returnedSession };
    }

    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    const rawText = await response.text();
    let rawJson: JsonValue | null = null;
    if (contentType.includes('text/event-stream')) {
      rawJson = parseSseJsonRpc(rawText, id ?? 0);
    } else {
      try {
        const parsedJson = z.json().safeParse(JSON.parse(rawText));
        if (!parsedJson.success) {
          return { ok: false, error: 'Invalid JSON response from Vexon MCP server' };
        }
        rawJson = parsedJson.data;
      } catch {
        return { ok: false, error: 'Invalid JSON response from Vexon MCP server' };
      }
    }

    const parsed = JsonRpcResponseSchema.safeParse(rawJson);
    if (!parsed.success) {
      return { ok: false, error: 'Unexpected JSON-RPC response format from Vexon MCP server' };
    }
    if (parsed.data.error) {
      return {
        ok: false,
        error: `MCP error (${parsed.data.error.code}): ${parsed.data.error.message}`,
      };
    }
    return { ok: true, result: parsed.data.result, sessionId: returnedSession };
  }

  async ensureInitialized(): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
    if (this.initialized && this.activeUrl) {
      return { ok: true, url: this.activeUrl };
    }
    if (this.initPromise) {
      return this.initPromise;
    }
    this.initPromise = this.runInitialize().finally(() => {
      this.initPromise = undefined;
    });
    return this.initPromise;
  }

  private async runInitialize(): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
    if (this.authTokens.length === 0) {
      return { ok: false, error: 'Not signed in to Vexon. Run `vexon login` first.' };
    }

    let lastError = 'Could not reach Vexon MCP server';
    for (const candidate of this.candidates) {
      let authRejectedAll = false;
      for (const token of this.authTokens) {
        this.sessionId = undefined;
        const initRes = await this.postJsonRpc(
          candidate,
          'initialize',
          {
            protocolVersion: VEXON_MCP_PROTOCOL_VERSION,
            capabilities: {},
            clientInfo: {
              name: 'vexon-cli',
              version: CLI_VERSION,
            },
          },
          false,
          token,
        );
        if (initRes.ok) {
          this.activeToken = token;
          this.activeUrl = candidate;
          this.sessionId = initRes.sessionId;
          this.initialized = true;
          await this.postJsonRpc(candidate, 'notifications/initialized', {}, true, token).catch(() => undefined);
          return { ok: true, url: candidate };
        }
        lastError = `${candidate}: ${initRes.error}`;
        if (initRes.status === 401 || initRes.status === 403) {
          authRejectedAll = true;
          continue;
        }
        authRejectedAll = false;
        break;
      }
      if (authRejectedAll) {
        return { ok: false, error: lastError };
      }
    }

    return { ok: false, error: lastError };
  }

  async callTool(
    name: string,
    args: JsonObject = {},
  ): Promise<{ ok: true; url: string; payload: JsonValue } | { ok: false; error: string }> {
    const init = await this.ensureInitialized();
    if (!init.ok) return init;

    const callRes = await this.postJsonRpc(init.url, 'tools/call', {
      name,
      arguments: args,
    });
    if (!callRes.ok) {
      return { ok: false, error: callRes.error };
    }
    const extracted = extractMcpToolPayload(callRes.result);
    if (!extracted.ok) {
      return extracted;
    }
    return { ok: true, url: init.url, payload: extracted.payload };
  }

  async getProfile(fallbackEmail?: string): Promise<{ ok: true; url: string; profile: VexonUserProfile } | { ok: false; error: string }> {
    const res = await this.callTool('vexon_get_profile', {});
    if (!res.ok) return res;
    return { ok: true, url: res.url, profile: normalizeProfile(res.payload, fallbackEmail) };
  }

  async listKeys(params: {
    query?: string;
    provider?: string;
    includeInactive?: boolean;
    now?: Date;
  } = {}): Promise<
    | { ok: true; url: string; keys: VexonKeyWithSecret[]; profile?: VexonUserProfile }
    | { ok: false; error: string }
  > {
    const args: JsonObject = {};
    if (params.query?.trim()) args.query = params.query.trim();
    if (params.provider?.trim()) args.provider = params.provider.trim();
    if (params.includeInactive !== undefined) args.includeInactive = params.includeInactive;

    const res = await this.callTool('vexon_list_keys', args);
    if (!res.ok) return res;

    const parsed = RawKeyListEnvelopeSchema.safeParse(res.payload);
    if (!parsed.success) {
      return { ok: false, error: 'Unexpected key list format from Vexon MCP server' };
    }

    const now = params.now ?? new Date();
    const rawItems = Array.isArray(parsed.data)
      ? parsed.data
      : 'keys' in parsed.data
        ? parsed.data.keys
        : 'data' in parsed.data
          ? parsed.data.data
          : parsed.data.items;

    const rawProfile = !Array.isArray(parsed.data) && 'profile' in parsed.data ? parsed.data.profile : undefined;
    const keys = rawItems.map((item, idx) => normalizeKeyItem(item, idx, now));
    return {
      ok: true,
      url: res.url,
      keys,
      profile: rawProfile ? normalizeProfile(rawProfile) : undefined,
    };
  }

  async getKeySecret(keyId: string): Promise<
    | { ok: true; url: string; id: string; apiKey: string; baseUrl?: string; group?: string; name?: string }
    | { ok: false; error: string }
  > {
    const res = await this.callTool('vexon_get_key_secret', { keyId });
    if (!res.ok) return res;
    const parsed = RawKeySecretSchema.safeParse(res.payload);
    if (!parsed.success) {
      return { ok: false, error: 'Unexpected key secret payload from Vexon MCP server' };
    }
    const apiKey = parsed.data.apiKey ?? parsed.data.api_key ?? parsed.data.key ?? parsed.data.secret;
    if (!apiKey) {
      return { ok: false, error: `MCP server did not return an API key for keyId "${keyId}"` };
    }
    const baseUrl = parsed.data.baseUrl ?? parsed.data.base_url;
    return {
      ok: true,
      url: res.url,
      id: parsed.data.id ?? parsed.data.keyId ?? parsed.data.key_id ?? keyId,
      apiKey,
      baseUrl: baseUrl ? canonicalizeGatewayBaseUrl(baseUrl) : undefined,
      group: parsed.data.group,
      name: parsed.data.name,
    };
  }

  async getLatestDesktopRelease(params: {
    os?: string;
    arch?: string;
  } = {}): Promise<{ ok: true; release: VexonMcpDesktopRelease } | { ok: false; error: string }> {
    const args: JsonObject = {};
    if (params.os) args.os = params.os;
    if (params.arch) args.arch = params.arch;
    const res = await this.callTool('vexon_get_latest_desktop_release', args);
    if (!res.ok) return res;
    const parsed = RawDesktopReleaseSchema.safeParse(res.payload);
    if (!parsed.success) {
      return { ok: false, error: 'Unexpected desktop release payload from Vexon MCP server' };
    }
    const downloadUrl = parsed.data.downloadUrl ?? parsed.data.download_url ?? parsed.data.url;
    const version = parsed.data.version ?? parsed.data.tagName?.replace(/^v/i, '') ?? parsed.data.tag_name?.replace(/^v/i, '');
    if (!downloadUrl || !version) {
      return { ok: false, error: 'Vexon MCP desktop release payload missing version or downloadUrl' };
    }
    return {
      ok: true,
      release: {
        version,
        tagName: parsed.data.tagName ?? parsed.data.tag_name,
        publishedAt: parsed.data.publishedAt ?? parsed.data.published_at,
        releaseUrl: parsed.data.releaseUrl ?? parsed.data.release_url,
        assetName: parsed.data.assetName ?? parsed.data.asset_name,
        downloadUrl,
        sizeBytes: parsed.data.sizeBytes ?? parsed.data.size_bytes ?? parsed.data.size,
        sha256: parsed.data.sha256,
        platform: parsed.data.platform ?? parsed.data.os,
        arch: parsed.data.arch,
      },
    };
  }
}

export interface LocalFallbackKeys {
  keys: VexonKeyRecord[];
  secretsById: Map<string, string>;
}

export function buildLocalFallbackKeys(config: VexonConfig): LocalFallbackKeys {
  const keys: VexonKeyRecord[] = [];
  const secretsById = new Map<string, string>();
  const baseUrl = resolveEffectiveBaseUrl(config);

  if (config.keys && Object.keys(config.keys).length > 0) {
    for (const [group, rawKey] of Object.entries(config.keys)) {
      const secret = rawKey.trim();
      if (!secret) continue;
      const slug = group.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'default';
      const id = `local-${slug}`;
      secretsById.set(id, secret);
      const localRecord: VexonKeyRecord = {
        id,
        name: `Vexon ${group}`,
        group: group.trim().toLowerCase(),
        provider: `vexon-${slug}`,
        status: 'active',
        maskedKey: maskApiKey(secret),
        baseUrl,
        source: 'local',
      };
      if (config.updatedAt) localRecord.createdAt = config.updatedAt;
      keys.push(localRecord);
    }
    return { keys, secretsById };
  }

  if (config.apiKey && config.apiKey.trim()) {
    const secret = config.apiKey.trim();
    const id = 'local-default';
    secretsById.set(id, secret);
    keys.push({
      id,
      name: 'Vexon Primary Key',
      group: 'default',
      status: 'active',
      maskedKey: maskApiKey(secret),
      createdAt: config.updatedAt,
      baseUrl,
      source: 'local',
    });
  }

  return { keys, secretsById };
}

function stripKeySecret(entry: VexonKeyWithSecret): VexonKeyRecord {
  const { apiKey: _secret, ...publicRecord } = entry;
  void _secret;
  return publicRecord;
}

export async function fetchUserAccountViaMcp(params: {
  config: VexonConfig;
  query?: string;
  provider?: string;
  includeInactive?: boolean;
  mcpUrl?: string;
  fetchImpl?: FetchFn;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}): Promise<VexonMcpAccountSnapshot> {
  const authTokens = resolveMcpAuthTokens(params.config);
  const baseUrl = resolveEffectiveBaseUrl(params.config);
  const mcpUrl = resolveEffectiveMcpUrl(params.config, params.mcpUrl, params.env);
  const fallbackProfile: VexonUserProfile = {
    role: 'user',
    email: params.config.email,
  };

  if (authTokens.length === 0) {
    return {
      source: 'local',
      mcpUrl,
      mcpReachable: false,
      mcpError: 'Not signed in to Vexon. Run `vexon login` first.',
      profile: fallbackProfile,
      keys: [],
      secretsById: new Map(),
    };
  }

  const client = new VexonMcpClient({
    authTokens,
    mcpUrl,
    baseUrl,
    fetchImpl: params.fetchImpl,
  });

  const [profileRes, keysRes] = await Promise.all([
    client.getProfile(params.config.email),
    client.listKeys({
      query: params.query,
      provider: params.provider,
      includeInactive: params.includeInactive,
      now: params.now,
    }),
  ]);

  if (keysRes.ok) {
    const secretsById = new Map<string, string>();
    const publicKeys: VexonKeyRecord[] = [];
    for (const item of keysRes.keys) {
      if (item.apiKey) {
        secretsById.set(item.id, item.apiKey);
      }
      publicKeys.push(stripKeySecret(item));
    }
    const profile = profileRes.ok
      ? profileRes.profile
      : keysRes.profile ?? fallbackProfile;

    return {
      source: 'mcp',
      mcpUrl: keysRes.url,
      mcpReachable: true,
      profile,
      keys: publicKeys,
      secretsById,
    };
  }

  const local = buildLocalFallbackKeys(params.config);
  return {
    source: 'local',
    mcpUrl: client.getActiveUrl() ?? mcpUrl,
    mcpReachable: profileRes.ok,
    mcpError: keysRes.error,
    profile: profileRes.ok ? profileRes.profile : fallbackProfile,
    keys: local.keys,
    secretsById: local.secretsById,
  };
}

export async function resolveKeySecretForSetup(params: {
  config: VexonConfig;
  key: VexonKeyRecord;
  secretsById: ReadonlyMap<string, string>;
  mcpUrl?: string;
  fetchImpl?: FetchFn;
  env?: NodeJS.ProcessEnv;
}): Promise<{ ok: true; apiKey: string; baseUrl: string } | { ok: false; error: string }> {
  const defaultBaseUrl = params.key.baseUrl ?? resolveEffectiveBaseUrl(params.config) ?? VEXON_DEFAULT_BASE_URL;
  const cached = params.secretsById.get(params.key.id);
  if (cached && cached.trim().length > 0) {
    return { ok: true, apiKey: cached.trim(), baseUrl: defaultBaseUrl };
  }

  const authTokens = resolveMcpAuthTokens(params.config);
  if (authTokens.length === 0) {
    return { ok: false, error: 'Not signed in to Vexon. Run `vexon login` first.' };
  }

  const client = new VexonMcpClient({
    authTokens,
    mcpUrl: resolveEffectiveMcpUrl(params.config, params.mcpUrl, params.env),
    baseUrl: resolveEffectiveBaseUrl(params.config),
    fetchImpl: params.fetchImpl,
  });
  const secretRes = await client.getKeySecret(params.key.id);
  if (!secretRes.ok) {
    return { ok: false, error: secretRes.error };
  }
  return {
    ok: true,
    apiKey: secretRes.apiKey,
    baseUrl: secretRes.baseUrl ?? defaultBaseUrl,
  };
}
