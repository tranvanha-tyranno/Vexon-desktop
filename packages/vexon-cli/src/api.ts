import { z } from 'zod';
import { canonicalizeGatewayBaseUrl } from './config.js';
import { NPM_REGISTRY_URL, VEXON_GATEWAY_BASE_URLS, VEXON_PROVIDER_PRESETS } from './constants.js';

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export interface ModelEntry {
  id: string;
  name: string;
  ownedBy?: string;
  group?: string;
  contextLength?: number;
  maxTokens?: number;
  inputPrice?: number;
  outputPrice?: number;
  cacheRead?: number;
  cacheWrite?: number;
  reasoning?: boolean;
  supportsImage?: boolean;
}

export interface VexonBalanceTransaction {
  id?: string;
  delta: number;
  reason?: string;
  model?: string;
  createdAt?: string;
}

export interface VexonBalanceSnapshot {
  balance: number;
  currency: string;
  unit: string;
  updatedAt: string | null;
  lastTransaction?: VexonBalanceTransaction;
  transactions?: VexonBalanceTransaction[];
}

export interface SyncedVexonProvider {
  providerId: string;
  name: string;
  group: string;
  baseUrl: string;
  apiKey: string;
  models: ModelEntry[];
}

const RawModelSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  owned_by: z.string().optional(),
  group: z.string().optional(),
  context_length: z.number().optional(),
  max_tokens: z.number().optional(),
  reasoning: z.boolean().optional(),
  pricing: z.object({
    prompt: z.union([z.number(), z.string()]).optional(),
    completion: z.union([z.number(), z.string()]).optional(),
    input: z.number().optional(),
    output: z.number().optional(),
  }).optional(),
});

const ModelsResponseSchema = z.object({
  data: z.array(RawModelSchema),
});

const PricingItemSchema = z.object({
  id: z.string().optional(),
  model: z.string().optional(),
  name: z.string().optional(),
  group: z.string().optional(),
  input: z.number().optional(),
  output: z.number().optional(),
  input_price: z.number().optional(),
  output_price: z.number().optional(),
  cache_read: z.number().optional(),
  cache_write: z.number().optional(),
  cacheRead: z.number().optional(),
  cacheWrite: z.number().optional(),
  context_length: z.number().optional(),
});

const PricingResponseSchema = z.union([
  z.object({ data: z.array(PricingItemSchema) }),
  z.object({ models: z.array(PricingItemSchema) }),
  z.object({ models: z.record(z.string(), PricingItemSchema) }),
  z.array(PricingItemSchema),
]);

const CheckEmailSchema = z.object({
  valid: z.boolean().optional(),
  exists: z.boolean(),
});

const LoginAckSchema = z.object({
  pending: z.boolean().optional(),
  ok: z.boolean().optional(),
});

const RegisterAckSchema = z.object({
  ok: z.boolean(),
  created: z.boolean().optional(),
});

const OptionalBalanceStringSchema = z.string().trim().min(1).optional().catch(undefined);

const VerifyAckSchema = z.object({
  keys: z.record(z.string(), z.string()),
  token: OptionalBalanceStringSchema, sessionToken: OptionalBalanceStringSchema, session_token: OptionalBalanceStringSchema,
  accessToken: OptionalBalanceStringSchema, access_token: OptionalBalanceStringSchema,
});

const NpmRegistrySchema = z.object({ 'dist-tags': z.record(z.string(), z.string()) });

const BalanceNumberSchema = z.union([
  z.number().finite(),
  z.string().trim().min(1).transform((raw) => Number(raw)).pipe(z.number().finite()),
]);

const OptionalBalanceNumberSchema = BalanceNumberSchema.optional().catch(undefined);

const BalanceTransactionSchema = z.object({
  id: OptionalBalanceStringSchema,
  txId: OptionalBalanceStringSchema,
  tx_id: OptionalBalanceStringSchema,
  delta: OptionalBalanceNumberSchema,
  amount: OptionalBalanceNumberSchema,
  change: OptionalBalanceNumberSchema,
  reason: OptionalBalanceStringSchema,
  type: OptionalBalanceStringSchema,
  model: OptionalBalanceStringSchema,
  modelId: OptionalBalanceStringSchema,
  model_id: OptionalBalanceStringSchema,
  createdAt: OptionalBalanceStringSchema,
  created_at: OptionalBalanceStringSchema,
});

const BalanceRootSchema = z.object({
  balance: OptionalBalanceNumberSchema,
  credits: OptionalBalanceNumberSchema,
  remaining: OptionalBalanceNumberSchema,
  amount: OptionalBalanceNumberSchema,
  currency: OptionalBalanceStringSchema,
  unit: OptionalBalanceStringSchema,
  updatedAt: OptionalBalanceStringSchema,
  updated_at: OptionalBalanceStringSchema,
  delta: OptionalBalanceNumberSchema,
  txId: OptionalBalanceStringSchema,
  tx_id: OptionalBalanceStringSchema,
  reason: OptionalBalanceStringSchema,
  model: OptionalBalanceStringSchema,
  modelId: OptionalBalanceStringSchema,
  lastTransaction: BalanceTransactionSchema.optional().catch(undefined),
  last_transaction: BalanceTransactionSchema.optional().catch(undefined),
  transaction: BalanceTransactionSchema.optional().catch(undefined),
  transactions: z.array(z.unknown()).optional().catch(undefined),
  recentTransactions: z.array(z.unknown()).optional().catch(undefined),
  recent_transactions: z.array(z.unknown()).optional().catch(undefined),
  history: z.array(z.unknown()).optional().catch(undefined),
});

const BalanceEnvelopeSchema = z.object({
  data: BalanceRootSchema,
});

function toBalanceTransaction(raw: z.infer<typeof BalanceTransactionSchema>): VexonBalanceTransaction | null {
  const delta = raw.delta ?? raw.amount ?? raw.change;
  if (delta === undefined) return null;
  const tx: VexonBalanceTransaction = { delta };
  const id = raw.id ?? raw.txId ?? raw.tx_id;
  const reason = raw.reason ?? raw.type;
  const model = raw.model ?? raw.modelId ?? raw.model_id;
  const createdAt = raw.createdAt ?? raw.created_at;
  if (id) tx.id = id;
  if (reason) tx.reason = reason;
  if (model) tx.model = model;
  if (createdAt) tx.createdAt = createdAt;
  return tx;
}

function normalizeBalancePayload(rawJson: unknown): VexonBalanceSnapshot | null {
  const envelope = BalanceEnvelopeSchema.safeParse(rawJson);
  const direct = envelope.success ? null : BalanceRootSchema.safeParse(rawJson);
  const root = envelope.success ? envelope.data.data : direct?.success ? direct.data : null;
  if (!root) return null;

  const balance = root.balance ?? root.credits ?? root.remaining ?? root.amount;
  if (balance === undefined) return null;

  const currency = root.currency ?? 'USD';
  const unit = root.unit ?? 'credit';
  const updatedAt = root.updatedAt ?? root.updated_at ?? null;

  const rawTx = root.lastTransaction ?? root.last_transaction ?? root.transaction;
  let lastTransaction: VexonBalanceTransaction | undefined;
  if (rawTx) {
    lastTransaction = toBalanceTransaction(rawTx) ?? undefined;
  } else if (root.delta !== undefined && root.delta !== 0) {
    const inlineTx: VexonBalanceTransaction = { delta: root.delta };
    const id = root.txId ?? root.tx_id;
    if (id) inlineTx.id = id;
    if (root.reason) inlineTx.reason = root.reason;
    const model = root.model ?? root.modelId;
    if (model) inlineTx.model = model;
    if (updatedAt) inlineTx.createdAt = updatedAt;
    lastTransaction = inlineTx;
  }

  const rawHistory = root.transactions ?? root.recentTransactions ?? root.recent_transactions ?? root.history;
  const transactions: VexonBalanceTransaction[] = [];
  if (Array.isArray(rawHistory)) {
    for (const item of rawHistory) {
      const parsed = BalanceTransactionSchema.safeParse(item);
      if (!parsed.success) continue;
      const tx = toBalanceTransaction(parsed.data);
      if (tx) transactions.push(tx);
      if (transactions.length >= 20) break;
    }
  }
  if (!lastTransaction && transactions.length > 0) {
    lastTransaction = transactions[0];
  }

  const snapshot: VexonBalanceSnapshot = {
    balance,
    currency,
    unit,
    updatedAt,
  };
  if (lastTransaction) snapshot.lastTransaction = lastTransaction;
  if (transactions.length > 0) snapshot.transactions = transactions;
  return snapshot;
}

export function formatVexonBalance(
  snapshot: Pick<VexonBalanceSnapshot, 'balance' | 'currency' | 'unit'>,
): string {
  const value = snapshot.balance;
  if (!Number.isFinite(value)) return '$0.00';
  const isUsd = snapshot.currency.toUpperCase() === 'USD' || snapshot.unit.toLowerCase() === 'usd';
  if (isUsd) {
    const abs = Math.abs(value);
    const sign = value < 0 ? '-' : '';
    if (abs === 0) return '$0.00';
    if (abs < 0.01) return `${sign}$${abs.toFixed(4)}`;
    return `${sign}$${abs.toFixed(2)}`;
  }
  const formatted = Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(2);
  return `${formatted} ${snapshot.unit}`;
}

export async function fetchVexonBalance(params: {
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: FetchFn;
  timeoutMs?: number;
}): Promise<{ ok: true; baseUrl: string; balance: VexonBalanceSnapshot } | { ok: false; error: string }> {
  const apiKey = params.apiKey.trim();
  if (!apiKey) {
    return { ok: false, error: 'Vexon API key is required' };
  }
  const fetchImpl = params.fetchImpl ?? globalThis.fetch;
  const timeoutMs = params.timeoutMs ?? 8000;
  const candidates = buildBaseUrlCandidates(params.baseUrl);
  let lastError = 'Could not reach Vexon balance endpoint';

  for (const baseUrl of candidates) {
    try {
      const response = await fetchImpl(`${baseUrl}/account/balance`, {
        method: 'GET',
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          return { ok: false, error: `Authentication failed (HTTP ${response.status})` };
        }
        lastError = `Balance request failed (HTTP ${response.status})`;
        continue;
      }
      const rawJson: unknown = await response.json().catch(() => null);
      const balance = normalizeBalancePayload(rawJson);
      if (!balance) {
        lastError = 'Invalid balance payload from Vexon';
        continue;
      }
      return { ok: true, baseUrl, balance };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  return { ok: false, error: lastError };
}

const VEXON_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeBaseUrl(url: string): string {
  return canonicalizeGatewayBaseUrl(url);
}

export function buildBaseUrlCandidates(preferredBaseUrl?: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const push = (value: string | undefined, canonicalize = false) => {
    if (!value) return;
    const normalized = canonicalize ? normalizeBaseUrl(value) : value.trim().replace(/\/+$/, '');
    if (!normalized || seen.has(normalized)) return;
    seen.add(normalized);
    result.push(normalized);
  };
  push(preferredBaseUrl, true);
  for (const fallback of VEXON_GATEWAY_BASE_URLS) {
    push(fallback);
  }
  return result;
}

function toFiniteNumber(value: number | string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function slugifyGroup(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function titleCaseGroup(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'Custom';
  return `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}`;
}

export async function probeGateway(params: {
  preferredBaseUrl?: string;
  fetchImpl?: FetchFn;
  timeoutMs?: number;
}): Promise<{ ok: true; baseUrl: string; latencyMs: number } | { ok: false; error: string }> {
  const fetchImpl = params.fetchImpl ?? globalThis.fetch;
  const timeoutMs = params.timeoutMs ?? 5000;
  const candidates = buildBaseUrlCandidates(params.preferredBaseUrl);
  let lastError = 'No reachable Vexon gateway';

  for (const baseUrl of candidates) {
    for (const endpoint of ['/pricing', '/models']) {
      const startedAt = Date.now();
      try {
        const response = await fetchImpl(`${baseUrl}${endpoint}`, {
          method: 'GET',
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(timeoutMs),
        });
        const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
        if (response.ok && (contentType.includes('application/json') || contentType === '')) {
          return { ok: true, baseUrl, latencyMs: Date.now() - startedAt };
        }
        if (endpoint === '/models' && (response.status === 401 || response.status === 403)) {
          return { ok: true, baseUrl, latencyMs: Date.now() - startedAt };
        }
        lastError = `${baseUrl}${endpoint} returned HTTP ${response.status}`;
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }
    }
  }
  return { ok: false, error: lastError };
}

function extractPricingMap(raw: z.infer<typeof PricingResponseSchema>): Map<string, z.infer<typeof PricingItemSchema>> {
  const map = new Map<string, z.infer<typeof PricingItemSchema>>();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const key = item.id ?? item.model;
      if (key) map.set(key, item);
    }
    return map;
  }
  if ('data' in raw) {
    for (const item of raw.data) {
      const key = item.id ?? item.model;
      if (key) map.set(key, item);
    }
    return map;
  }
  if (Array.isArray(raw.models)) {
    for (const item of raw.models) {
      const key = item.id ?? item.model;
      if (key) map.set(key, item);
    }
    return map;
  }
  for (const [key, item] of Object.entries(raw.models)) {
    const trimmed = key.trim();
    if (trimmed) map.set(trimmed, item);
  }
  return map;
}

export async function fetchModels(params: {
  apiKey?: string;
  baseUrl?: string;
  fetchImpl?: FetchFn;
  timeoutMs?: number;
}): Promise<{ ok: true; baseUrl: string; models: ModelEntry[] } | { ok: false; error: string }> {
  const fetchImpl = params.fetchImpl ?? globalThis.fetch;
  const timeoutMs = params.timeoutMs ?? 12000;
  const candidates = buildBaseUrlCandidates(params.baseUrl);
  const headers = new Headers({ accept: 'application/json' });
  if (params.apiKey) {
    headers.set('authorization', `Bearer ${params.apiKey}`);
  }

  let lastError = 'Failed to fetch models';
  for (const baseUrl of candidates) {
    try {
      const response = await fetchImpl(`${baseUrl}/models`, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        lastError = `HTTP ${response.status} from ${baseUrl}/models`;
        if (response.status === 401 || response.status === 403) {
          return { ok: false, error: `Authentication failed (HTTP ${response.status})` };
        }
        continue;
      }
      const rawJson = await response.json();
      const parsed = ModelsResponseSchema.safeParse(rawJson);
      if (!parsed.success) {
        lastError = `Unexpected /models response format from ${baseUrl}`;
        continue;
      }

      const pricingMap = new Map<string, z.infer<typeof PricingItemSchema>>();
      try {
        const pricingResp = await fetchImpl(`${baseUrl}/pricing`, {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(Math.min(timeoutMs, 5000)),
        });
        if (pricingResp.ok) {
          const pricingParsed = PricingResponseSchema.safeParse(await pricingResp.json());
          if (pricingParsed.success) {
            for (const [key, val] of extractPricingMap(pricingParsed.data).entries()) {
              pricingMap.set(key, val);
            }
          }
        }
      } catch {
        void 0;
      }

      const models: ModelEntry[] = parsed.data.data.map((m) => {
        const pricing = pricingMap.get(m.id);
        const inputPrice = m.pricing?.input ?? toFiniteNumber(m.pricing?.prompt) ?? pricing?.input ?? pricing?.input_price;
        const outputPrice = m.pricing?.output ?? toFiniteNumber(m.pricing?.completion) ?? pricing?.output ?? pricing?.output_price;
        const cacheRead = pricing?.cacheRead ?? pricing?.cache_read;
        const cacheWrite = pricing?.cacheWrite ?? pricing?.cache_write;
        const entry: ModelEntry = {
          id: m.id,
          name: m.name ?? pricing?.name ?? m.id,
        };
        if (m.owned_by) entry.ownedBy = m.owned_by;
        const group = m.group ?? pricing?.group;
        if (group) entry.group = group;
        const contextLength = m.context_length ?? pricing?.context_length;
        if (contextLength !== undefined) entry.contextLength = contextLength;
        if (m.max_tokens !== undefined) entry.maxTokens = m.max_tokens;
        if (m.reasoning !== undefined) entry.reasoning = m.reasoning;
        if (inputPrice !== undefined) entry.inputPrice = inputPrice;
        if (outputPrice !== undefined) entry.outputPrice = outputPrice;
        if (cacheRead !== undefined) entry.cacheRead = cacheRead;
        if (cacheWrite !== undefined) entry.cacheWrite = cacheWrite;
        return entry;
      });
      return { ok: true, baseUrl, models };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  return { ok: false, error: lastError };
}

interface ProviderTargetSpec {
  providerId: string;
  name: string;
  group: string;
  apiKey: string;
}

function buildProviderTargets(keys: Record<string, string> | undefined, apiKey: string | undefined): ProviderTargetSpec[] {
  const targets: ProviderTargetSpec[] = [];
  if (keys && Object.keys(keys).length > 0) {
    const normalized = new Map<string, { rawName: string; key: string }>();
    for (const [rawName, key] of Object.entries(keys)) {
      const trimmed = key.trim();
      if (!trimmed) continue;
      normalized.set(rawName.trim().toLowerCase(), { rawName, key: trimmed });
    }
    const claimed = new Set<string>();
    for (const preset of VEXON_PROVIDER_PRESETS) {
      const candidates = [preset.group, ...preset.aliases];
      for (const candidate of candidates) {
        const hit = normalized.get(candidate.toLowerCase());
        if (hit) {
          claimed.add(candidate.toLowerCase());
          targets.push({
            providerId: preset.providerId,
            name: preset.name,
            group: preset.group,
            apiKey: hit.key,
          });
          break;
        }
      }
    }
    for (const [normGroup, info] of normalized.entries()) {
      if (claimed.has(normGroup)) continue;
      const slug = slugifyGroup(normGroup);
      if (!slug) continue;
      const providerId = `vexon-${slug}`;
      if (targets.some((item) => item.providerId === providerId)) continue;
      targets.push({
        providerId,
        name: `Vexon ${titleCaseGroup(info.rawName)}`,
        group: normGroup,
        apiKey: info.key,
      });
    }
    return targets;
  }

  if (apiKey && apiKey.trim().length > 0) {
    targets.push({
      providerId: 'vexon',
      name: 'Vexon',
      group: 'default',
      apiKey: apiKey.trim(),
    });
  }
  return targets;
}

export async function discoverAllVexonProviders(params: {
  keys?: Record<string, string>;
  apiKey?: string;
  baseUrl?: string;
  fetchImpl?: FetchFn;
  timeoutMs?: number;
}) {
  const targets = buildProviderTargets(params.keys, params.apiKey);
  const providers: SyncedVexonProvider[] = [];
  const failed: { providerId: string; error: string }[] = [];

  const results = await Promise.all(
    targets.map(async (target) => {
      const fetched = await fetchModels({
        apiKey: target.apiKey,
        baseUrl: params.baseUrl,
        fetchImpl: params.fetchImpl,
        timeoutMs: params.timeoutMs,
      });
      if (!fetched.ok) {
        return { kind: 'failed' as const, providerId: target.providerId, error: fetched.error };
      }
      if (fetched.models.length === 0) {
        return { kind: 'failed' as const, providerId: target.providerId, error: 'Gateway returned no models' };
      }
      return {
        kind: 'ok' as const,
        provider: {
          providerId: target.providerId,
          name: target.name,
          group: target.group,
          baseUrl: fetched.baseUrl,
          apiKey: target.apiKey,
          models: fetched.models,
        } satisfies SyncedVexonProvider,
      };
    }),
  );

  for (const outcome of results) {
    if (outcome.kind === 'ok') providers.push(outcome.provider);
    else failed.push({ providerId: outcome.providerId, error: outcome.error });
  }

  return { providers, failed };
}

export async function requestOtpCode(params: {
  email: string;
  baseUrl?: string;
  fetchImpl?: FetchFn;
  timeoutMs?: number;
}): Promise<
  | { ok: true; status: 'code-sent'; baseUrl: string }
  | { ok: true; status: 'account-not-found'; baseUrl: string }
  | { ok: false; error: string }
> {
  const email = params.email.trim().toLowerCase();
  if (!VEXON_EMAIL_RE.test(email)) {
    return { ok: false, error: 'Invalid email address' };
  }
  const fetchImpl = params.fetchImpl ?? globalThis.fetch;
  const timeoutMs = params.timeoutMs ?? 20000;
  const candidates = buildBaseUrlCandidates(params.baseUrl);
  let chosenBaseUrl = candidates[0] ?? '';

  for (const baseUrl of candidates) {
    try {
      const checkResp = await fetchImpl(`${baseUrl}/auth/check-email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ email }),
        signal: AbortSignal.timeout(Math.min(timeoutMs, 10000)),
      });
      if (checkResp.status === 404 || checkResp.status === 405 || checkResp.status === 501) {
        chosenBaseUrl = baseUrl;
        break;
      }
      if (!checkResp.ok) {
        if (checkResp.status >= 500) continue;
        return { ok: false, error: `Email check failed (HTTP ${checkResp.status})` };
      }
      const parsed = CheckEmailSchema.safeParse(await checkResp.json());
      if (!parsed.success) return { ok: false, error: 'Unexpected email check response' };
      if (!parsed.data.exists) {
        return { ok: true, status: 'account-not-found', baseUrl };
      }
      chosenBaseUrl = baseUrl;
      break;
    } catch {
      continue;
    }
  }

  try {
    const loginResp = await fetchImpl(`${chosenBaseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ email }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!loginResp.ok) {
      return { ok: false, error: `Login code request failed (HTTP ${loginResp.status})` };
    }
    const parsed = LoginAckSchema.safeParse(await loginResp.json());
    if (!parsed.success || (!parsed.data.pending && !parsed.data.ok)) {
      return { ok: false, error: 'Vexon gateway did not confirm code delivery' };
    }
    return { ok: true, status: 'code-sent', baseUrl: chosenBaseUrl };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function registerOtpAccount(params: {
  email: string;
  baseUrl?: string;
  fetchImpl?: FetchFn;
  timeoutMs?: number;
}): Promise<{ ok: true; baseUrl: string } | { ok: false; error: string }> {
  const email = params.email.trim().toLowerCase();
  if (!VEXON_EMAIL_RE.test(email)) {
    return { ok: false, error: 'Invalid email address' };
  }
  const fetchImpl = params.fetchImpl ?? globalThis.fetch;
  const timeoutMs = params.timeoutMs ?? 20000;
  const candidates = buildBaseUrlCandidates(params.baseUrl);
  let lastError = 'Could not register Vexon account';

  for (const baseUrl of candidates) {
    try {
      const response = await fetchImpl(`${baseUrl}/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ email }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.status === 404 || response.status === 405 || response.status === 501) {
        continue;
      }
      if (!response.ok) {
        lastError = `Register failed (HTTP ${response.status})`;
        if (response.status >= 400 && response.status < 500) {
          return { ok: false, error: lastError };
        }
        continue;
      }
      const parsed = RegisterAckSchema.safeParse(await response.json());
      if (!parsed.success || !parsed.data.ok) {
        return { ok: false, error: 'Unexpected register response' };
      }
      return { ok: true, baseUrl };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  return { ok: false, error: lastError };
}

export async function verifyOtpCode(params: {
  email: string;
  code: string;
  baseUrl?: string;
  fetchImpl?: FetchFn;
  timeoutMs?: number;
}): Promise<{ ok: true; baseUrl: string; keys: Record<string, string>; sessionToken?: string } | { ok: false; error: string }> {
  const email = params.email.trim().toLowerCase();
  const code = params.code.trim();
  if (!VEXON_EMAIL_RE.test(email)) {
    return { ok: false, error: 'Invalid email address' };
  }
  if (!/^\d{6}$/.test(code)) {
    return { ok: false, error: 'OTP code must be 6 digits' };
  }
  const fetchImpl = params.fetchImpl ?? globalThis.fetch;
  const timeoutMs = params.timeoutMs ?? 15000;
  const candidates = buildBaseUrlCandidates(params.baseUrl);
  let lastError = 'Could not verify OTP code';

  for (const baseUrl of candidates) {
    try {
      const response = await fetchImpl(`${baseUrl}/auth/verify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ email, code }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.status === 404 || response.status === 405 || response.status === 501) {
        continue;
      }
      if (!response.ok) {
        return {
          ok: false,
          error: response.status === 401 ? 'Invalid or expired OTP code' : `Verify failed (HTTP ${response.status})`,
        };
      }
      const parsed = VerifyAckSchema.safeParse(await response.json());
      if (!parsed.success || Object.keys(parsed.data.keys).length === 0) {
        return { ok: false, error: 'Gateway returned no API keys' };
      }
      const d = parsed.data;
      const sessionToken = d.sessionToken ?? d.session_token ?? d.accessToken ?? d.access_token ?? d.token;
      return sessionToken ? { ok: true, baseUrl, keys: d.keys, sessionToken } : { ok: true, baseUrl, keys: d.keys };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  return { ok: false, error: lastError };
}

export async function fetchLatestNpmVersion(params: {
  channel?: string;
  fetchImpl?: FetchFn;
  timeoutMs?: number;
}): Promise<{ ok: true; version: string; channel: string } | { ok: false; error: string }> {
  const fetchImpl = params.fetchImpl ?? globalThis.fetch;
  const timeoutMs = params.timeoutMs ?? 8000;
  const channel = params.channel?.trim() || 'latest';
  try {
    const response = await fetchImpl(NPM_REGISTRY_URL, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      return { ok: false, error: `npm registry returned HTTP ${response.status}` };
    }
    const parsed = NpmRegistrySchema.safeParse(await response.json());
    if (!parsed.success) {
      return { ok: false, error: 'Unexpected npm registry response' };
    }
    const version = parsed.data['dist-tags'][channel];
    if (!version) {
      return { ok: false, error: `Channel "${channel}" not found on npm` };
    }
    return { ok: true, version, channel };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export function compareSemver(a: string, b: string): number {
  const parse = (v: string) => v.replace(/^v/, '').split(/[-+]/)[0]?.split('.').map((n) => Number.parseInt(n, 10) || 0) ?? [0, 0, 0];
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}
