import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildBaseUrlCandidates,
  discoverAllVexonProviders,
  fetchModels,
  fetchVexonBalance,
  formatVexonBalance,
  probeGateway,
  requestOtpCode,
  verifyOtpCode,
  type FetchFn,
} from './api.js';
import {
  buildMcpUrlCandidates,
  canonicalizeMcpUrl,
  maskApiKey,
  readConfig,
  resetConfig,
  validateApiKey,
  writeConfig,
} from './config.js';
import { resolveVexonPaths } from './paths.js';

const tempDirs: string[] = [];

function makeTempPaths() {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vexon-cli-cfg-'));
  tempDirs.push(homeDir);
  return resolveVexonPaths({}, homeDir);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('config validation and persistence', () => {
  test('accepts sk-vexon- and sk- keys and rejects invalid keys', () => {
    expect(validateApiKey('sk-vexon-abcdef1234')).toEqual({
      ok: true,
      key: 'sk-vexon-abcdef1234',
      canonical: true,
    });
    expect(validateApiKey('sk-abcdef1234')).toEqual({
      ok: true,
      key: 'sk-abcdef1234',
      canonical: false,
    });
    expect(validateApiKey('').ok).toBe(false);
    expect(validateApiKey('sk-bad key').ok).toBe(false);
    expect(validateApiKey('foo-12345678').ok).toBe(false);
    expect(validateApiKey('sk-12').ok).toBe(false);
  });

  test('masks keys and persists/resets config cleanly', () => {
    const paths = makeTempPaths();
    expect(maskApiKey('sk-vexon-1234567890')).toBe('sk-vexon-...7890');
    writeConfig(paths, { apiKey: 'sk-vexon-1234567890', keys: { codex: 'sk-codex-111' }, lang: 'en' });
    const loaded = readConfig(paths);
    expect(loaded.apiKey).toBe('sk-vexon-1234567890');
    expect(loaded.keys?.codex).toBe('sk-codex-111');
    expect(loaded.lang).toBe('en');
    expect(resetConfig(paths)).toBe(true);
    expect(readConfig(paths)).toEqual({});
  });
});

describe('api gateway fallback and discovery', () => {
  test('canonicalizes legacy Vexon gateway and MCP URLs to api.vexon.ai.vn with no legacy fallback', () => {
    expect(buildBaseUrlCandidates('https://api.vexonshop.shop/v1/')).toEqual([
      'https://api.vexon.ai.vn/v1',
    ]);
    expect(buildBaseUrlCandidates('https://vexonshop.shop/v1/')).toEqual([
      'https://api.vexon.ai.vn/v1',
    ]);
    expect(buildBaseUrlCandidates('https://vexon.luminostech.tech/v1')).toEqual([
      'https://api.vexon.ai.vn/v1',
    ]);
    expect(buildBaseUrlCandidates('https://custom.example/v1/')).toEqual([
      'https://custom.example/v1',
      'https://api.vexon.ai.vn/v1',
    ]);
    expect(canonicalizeMcpUrl('https://api.vexonshop.shop/mcp/')).toBe('https://api.vexon.ai.vn/mcp');
    expect(canonicalizeMcpUrl('https://vexonshop.shop/mcp')).toBe('https://api.vexon.ai.vn/mcp');
    expect(canonicalizeMcpUrl('https://vexon.luminostech.tech/mcp')).toBe('https://api.vexon.ai.vn/mcp');
    expect(buildMcpUrlCandidates('https://api.vexonshop.shop/mcp', 'https://vexonshop.shop/v1')).toEqual([
      'https://api.vexon.ai.vn/mcp',
    ]);
    expect(buildMcpUrlCandidates('https://custom.example/mcp')).toEqual([
      'https://custom.example/mcp',
      'https://api.vexon.ai.vn/mcp',
    ]);
  });

  test('probeGateway probes api.vexon.ai.vn/v1 directly and falls back from custom URL', async () => {
    const defaultSeen: string[] = [];
    const defaultFetch: FetchFn = async (url) => {
      defaultSeen.push(url);
      return new Response('down', { status: 503 });
    };
    const failed = await probeGateway({ fetchImpl: defaultFetch });
    expect(failed.ok).toBe(false);
    expect(defaultSeen).toEqual([
      'https://api.vexon.ai.vn/v1/pricing',
      'https://api.vexon.ai.vn/v1/models',
    ]);

    const fetchImpl: FetchFn = async (url) => {
      if (url.startsWith('https://custom.example/')) throw new Error('ECONNREFUSED');
      if (url === 'https://api.vexon.ai.vn/v1/pricing') {
        return new Response(JSON.stringify({ models: {} }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('not found', { status: 404 });
    };

    const result = await probeGateway({ preferredBaseUrl: 'https://custom.example/v1', fetchImpl });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.baseUrl).toBe('https://api.vexon.ai.vn/v1');
  });

  test('fetchModels merges /v1/models and array /v1/pricing', async () => {
    const fetchImpl: FetchFn = async (url) => {
      if (url.endsWith('/models')) {
        return new Response(
          JSON.stringify({ data: [{ id: 'gpt-5', owned_by: 'openai', context_length: 200000 }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ data: [{ id: 'gpt-5', group: 'codex', input: 1.5, output: 6.0 }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const result = await fetchModels({ apiKey: 'sk-vexon-12345678', fetchImpl });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.baseUrl).toBe('https://api.vexon.ai.vn/v1');
      expect(result.models[0]).toEqual({
        id: 'gpt-5',
        name: 'gpt-5',
        ownedBy: 'openai',
        group: 'codex',
        contextLength: 200000,
        inputPrice: 1.5,
        outputPrice: 6.0,
      });
    }
  });

  test('fetchModels merges object-map /v1/pricing including cache pricing', async () => {
    const fetchImpl: FetchFn = async (url) => {
      if (url.endsWith('/models')) {
        return new Response(
          JSON.stringify({ data: [{ id: 'gpt-5', owned_by: 'openai', context_length: 200000 }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          currency: 'USD',
          unit: 'credit',
          models: {
            'gpt-5': { input: 2.5, output: 10, cache_read: 0.25, cache_write: 3 },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const result = await fetchModels({ apiKey: 'sk-vexon-12345678', fetchImpl });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.models[0]).toEqual({
        id: 'gpt-5',
        name: 'gpt-5',
        ownedBy: 'openai',
        contextLength: 200000,
        inputPrice: 2.5,
        outputPrice: 10,
        cacheRead: 0.25,
        cacheWrite: 3,
      });
    }
  });

  test('discoverAllVexonProviders maps presets and dynamic groups', async () => {
    const fetchImpl: FetchFn = async (url) => {
      if (url.endsWith('/models')) {
        return new Response(
          JSON.stringify({ data: [{ id: 'model-a', name: 'Model A' }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    };

    const result = await discoverAllVexonProviders({
      keys: {
        codex: 'sk-vexon-codex-1',
        gork: 'sk-vexon-grok-1',
        custom_fast: 'sk-vexon-custom-1',
      },
      fetchImpl,
    });
    expect(result.failed).toEqual([]);
    expect(result.providers.map((p) => p.providerId)).toEqual([
      'vexon-codex',
      'vexon-grok',
      'vexon-custom-fast',
    ]);
  });

  test('OTP request and verify flow matches Vexon Gateway contract', async () => {
    const fetchImpl: FetchFn = async (url) => {
      if (url.endsWith('/auth/check-email')) {
        return new Response(JSON.stringify({ valid: true, exists: true }), { status: 200 });
      }
      if (url.endsWith('/auth/login')) {
        return new Response(JSON.stringify({ pending: true }), { status: 200 });
      }
      if (url.endsWith('/auth/verify')) {
        return new Response(
          JSON.stringify({ keys: { codex: 'sk-vexon-codex-1', anthropic: 'sk-vexon-anth-1' } }),
          { status: 200 },
        );
      }
      return new Response('missing', { status: 404 });
    };

    const req = await requestOtpCode({ email: 'dev@vexon.ai.vn', fetchImpl });
    expect(req.ok).toBe(true);
    const bad = await verifyOtpCode({ email: 'dev@vexon.ai.vn', code: '12', fetchImpl });
    expect(bad.ok).toBe(false);
    const verified = await verifyOtpCode({ email: 'dev@vexon.ai.vn', code: '123456', fetchImpl });
    expect(verified.ok).toBe(true);
    if (verified.ok) expect(Object.keys(verified.keys)).toEqual(['codex', 'anthropic']);
  });

  test('fetchVexonBalance parses direct and envelope payloads and formats balances', async () => {
    expect(formatVexonBalance({ balance: 14.82, currency: 'USD', unit: 'credit' })).toBe('$14.82');
    expect(formatVexonBalance({ balance: 0.0042, currency: 'USD', unit: 'credit' })).toBe('$0.0042');
    expect(formatVexonBalance({ balance: 0, currency: 'USD', unit: 'credit' })).toBe('$0.00');
    expect(formatVexonBalance({ balance: 250, currency: 'PTS', unit: 'pts' })).toBe('250 pts');

    const directFetch: FetchFn = async () =>
      new Response(JSON.stringify({
        balance: 12.5,
        currency: 'USD',
        unit: 'credit',
        updatedAt: '2026-12-28T00:00:00Z',
        transactions: [{ id: 'tx1', delta: -0.025, model: 'gpt-5-codex', reason: 'chat' }],
      }), { status: 200 });

    const direct = await fetchVexonBalance({ apiKey: 'sk-vexon-1', fetchImpl: directFetch });
    expect(direct.ok).toBe(true);
    if (direct.ok) {
      expect(direct.baseUrl).toBe('https://api.vexon.ai.vn/v1');
      expect(direct.balance.balance).toBe(12.5);
      expect(direct.balance.transactions?.[0]?.model).toBe('gpt-5-codex');
      expect(direct.balance.lastTransaction?.delta).toBe(-0.025);
    }

    const envelopeFetch: FetchFn = async () =>
      new Response(JSON.stringify({
        data: { credits: '7.25', currency: 'USD', unit: 'credit' },
      }), { status: 200 });

    const envelope = await fetchVexonBalance({ apiKey: 'sk-vexon-1', fetchImpl: envelopeFetch });
    expect(envelope.ok).toBe(true);
    if (envelope.ok) {
      expect(envelope.balance.balance).toBe(7.25);
    }
  });
});
