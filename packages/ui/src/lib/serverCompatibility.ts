import { z } from 'zod';
import { runtimeFetch } from './runtime-fetch';

const OPENCODE_2_CAPABILITY = 'api.session-index.v1';

const versionResponse = z.object({
  openchamberVersion: z.string(),
  compatibility: z.object({
    capabilities: z.array(z.string()).optional(),
  }).optional(),
});

const fetchVersionPayload = async (
  signal: AbortSignal,
  request: typeof runtimeFetch = runtimeFetch,
): Promise<{ version: string; capabilities: string[] } | null> => {
  const response = await request('/api/version', {
    signal,
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  if (!response.ok) return null;
  const parsed = versionResponse.safeParse(await response.json().catch(() => null));
  if (!parsed.success) return null;
  const version = parsed.data.openchamberVersion.trim();
  if (!version) return null;
  return { version, capabilities: parsed.data.compatibility?.capabilities ?? [] };
};

export const fetchConnectedServerVersion = async (
  signal: AbortSignal,
  request: typeof runtimeFetch = runtimeFetch,
): Promise<string | null> => {
  const payload = await fetchVersionPayload(signal, request);
  return payload?.version ?? null;
};

export const fetchOutdatedServerVersion = async (
  signal: AbortSignal,
  request: typeof runtimeFetch = runtimeFetch,
): Promise<string | null> => {
  const payload = await fetchVersionPayload(signal, request);
  if (!payload) return null;
  return isServerBeforeOpenCode2(payload.version, payload.capabilities) ? payload.version : null;
};

export const isServerBeforeOpenCode2 = (version: string, capabilities?: readonly string[]): boolean => {
  if (Array.isArray(capabilities) && capabilities.includes(OPENCODE_2_CAPABILITY)) {
    return false;
  }
  const major = /^(\d+)\./.exec(version)?.[1];
  return major !== undefined && Number(major) < 2;
};
