import { z } from 'zod';
import {
  VEXON_DEFAULT_BASE_URL,
  VEXON_DEFAULT_MCP_URL,
  VEXON_FALLBACK_MCP_URLS,
  VEXON_LEGACY_BASE_URLS,
  VEXON_LEGACY_MCP_URLS,
} from './constants.js';
import { readTextIfExists, removeFileIfExists, writeFileAtomic } from './fs-utils.js';
import type { VexonPaths } from './paths.js';

export const VexonConfigSchema = z.object({
  apiKey: z.string().min(1).optional(),
  keys: z.record(z.string(), z.string()).optional(),
  sessionToken: z.string().min(1).optional(),
  baseUrl: z.string().min(1).optional(),
  mcpUrl: z.string().min(1).optional(),
  email: z.string().min(1).optional(),
  lang: z.enum(['vi', 'en']).optional(),
  updatedAt: z.string().min(1).optional(),
});

export type VexonConfig = z.infer<typeof VexonConfigSchema>;

export type ApiKeyValidation =
  | { ok: true; key: string; canonical: boolean }
  | { ok: false; reason: string };

export function validateApiKey(raw: string): ApiKeyValidation {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, reason: 'API key cannot be empty' };
  }
  if (/\s/.test(trimmed)) {
    return { ok: false, reason: 'API key must not contain whitespace' };
  }
  if (trimmed.length < 8) {
    return { ok: false, reason: 'API key is too short (minimum 8 characters)' };
  }
  if (trimmed.startsWith('sk-vexon-')) {
    return { ok: true, key: trimmed, canonical: true };
  }
  if (trimmed.startsWith('sk-')) {
    return { ok: true, key: trimmed, canonical: false };
  }
  return { ok: false, reason: 'API key must start with sk-vexon- or sk-' };
}

const LEGACY_BASE_URL_SET = new Set(
  VEXON_LEGACY_BASE_URLS.map((url) => url.trim().replace(/\/+$/, '').toLowerCase()),
);

const LEGACY_MCP_URL_SET = new Set(
  VEXON_LEGACY_MCP_URLS.map((url) => url.trim().replace(/\/+$/, '').toLowerCase()),
);

export function canonicalizeGatewayBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return trimmed;
  if (LEGACY_BASE_URL_SET.has(trimmed.toLowerCase())) {
    return VEXON_DEFAULT_BASE_URL;
  }
  return trimmed;
}

export function canonicalizeMcpUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return trimmed;
  if (LEGACY_MCP_URL_SET.has(trimmed.toLowerCase())) {
    return VEXON_DEFAULT_MCP_URL;
  }
  return trimmed;
}

export function validateBaseUrl(raw: string): { ok: true; url: string } | { ok: false; reason: string } {
  const trimmed = canonicalizeGatewayBaseUrl(raw);
  if (!trimmed) {
    return { ok: false, reason: 'Base URL cannot be empty' };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, reason: 'Base URL must use http:// or https://' };
    }
    return { ok: true, url: trimmed };
  } catch {
    return { ok: false, reason: `Invalid URL: ${raw}` };
  }
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 10) return '****';
  if (trimmed.startsWith('sk-vexon-')) {
    return `sk-vexon-...${trimmed.slice(-4)}`;
  }
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
}

export function readConfig(paths: VexonPaths): VexonConfig {
  const text = readTextIfExists(paths.configFile);
  if (!text) return {};
  try {
    const parsed = VexonConfigSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

export function writeConfig(paths: VexonPaths, patch: VexonConfig, now: Date = new Date()): VexonConfig {
  const current = readConfig(paths);
  const mergedKeys = patch.keys ? { ...current.keys, ...patch.keys } : current.keys;
  const next: VexonConfig = {
    ...current,
    ...patch,
    updatedAt: now.toISOString(),
  };
  if (mergedKeys && Object.keys(mergedKeys).length > 0) {
    next.keys = mergedKeys;
  }
  writeFileAtomic(paths.configFile, `${JSON.stringify(next, null, 2)}\n`, 0o600);
  return next;
}

export function resetConfig(paths: VexonPaths): boolean {
  return removeFileIfExists(paths.configFile);
}

export function hasVexonCredentials(config: VexonConfig): boolean {
  if (config.sessionToken && config.sessionToken.trim().length > 0) return true;
  if (config.apiKey && config.apiKey.trim().length > 0) return true;
  if (config.keys) {
    return Object.values(config.keys).some((value) => value.trim().length > 0);
  }
  return false;
}

export function resolveEffectiveBaseUrl(config: VexonConfig, explicitBaseUrl?: string): string {
  if (explicitBaseUrl) {
    const check = validateBaseUrl(explicitBaseUrl);
    if (check.ok) return check.url;
  }
  if (config.baseUrl) {
    const check = validateBaseUrl(config.baseUrl);
    if (check.ok) return check.url;
  }
  return VEXON_DEFAULT_BASE_URL;
}

export function resolveEffectiveApiKey(
  config: VexonConfig,
  explicitKey?: string,
): string | undefined {
  if (explicitKey && explicitKey.trim().length > 0) {
    return explicitKey.trim();
  }
  if (config.apiKey && config.apiKey.trim().length > 0) {
    return config.apiKey.trim();
  }
  if (config.keys) {
    return Object.values(config.keys).find((v) => v.trim().length > 0)?.trim();
  }
  return undefined;
}

export function resolveMcpAuthTokens(config: VexonConfig): string[] {
  const seen = new Set<string>();
  const tokens: string[] = [];
  const push = (raw: string | undefined) => {
    const trimmed = raw?.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    tokens.push(trimmed);
  };
  push(config.sessionToken);
  push(config.apiKey);
  if (config.keys) {
    for (const value of Object.values(config.keys)) {
      push(value);
    }
  }
  return tokens;
}

export function deriveMcpUrlFromBaseUrl(baseUrl: string): string {
  const canonical = canonicalizeGatewayBaseUrl(baseUrl);
  if (!canonical) return VEXON_DEFAULT_MCP_URL;
  if (/\/v1$/i.test(canonical)) {
    return canonical.replace(/\/v1$/i, '/mcp');
  }
  if (/\/mcp$/i.test(canonical)) {
    return canonical;
  }
  return `${canonical}/mcp`;
}

export function resolveEffectiveMcpUrl(
  config: VexonConfig,
  explicitMcpUrl?: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const explicit = explicitMcpUrl?.trim() || env.VEXON_MCP_URL?.trim() || config.mcpUrl?.trim();
  if (explicit) {
    const canonical = canonicalizeMcpUrl(explicit);
    const check = validateBaseUrl(canonical);
    if (check.ok) return check.url;
  }
  return deriveMcpUrlFromBaseUrl(resolveEffectiveBaseUrl(config));
}

export function buildMcpUrlCandidates(
  preferredMcpUrl?: string,
  preferredBaseUrl?: string,
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const push = (value: string | undefined) => {
    if (!value) return;
    const trimmed = canonicalizeMcpUrl(value);
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    result.push(trimmed);
  };
  push(preferredMcpUrl);
  if (preferredBaseUrl) {
    push(deriveMcpUrlFromBaseUrl(preferredBaseUrl));
  }
  push(VEXON_DEFAULT_MCP_URL);
  for (const fallback of VEXON_FALLBACK_MCP_URLS) {
    push(fallback);
  }
  return result;
}
