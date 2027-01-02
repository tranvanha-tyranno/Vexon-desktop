import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import type { FetchFn } from './api.js';
import {
  applyClientConfigFiles,
  detectLocalClients,
  setupClientWithVexonKey,
  upsertCodexConfigToml,
} from './client-setup.js';
import { writeConfig } from './config.js';
import { resolveVexonPaths } from './paths.js';

const RpcReqSchema = z.object({
  id: z.number().optional(),
  method: z.string().optional(),
  params: z.object({ name: z.string().optional() }).optional(),
});

function parseRpcBody(init?: RequestInit) {
  const parsed = RpcReqSchema.safeParse(JSON.parse(String(init?.body ?? '{}')));
  return parsed.success ? parsed.data : {};
}

const tempDirs: string[] = [];

function makeSandbox() {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vexon-cli-setup-'));
  tempDirs.push(homeDir);
  const paths = resolveVexonPaths({}, homeDir);
  return { homeDir, paths };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('upsertCodexConfigToml', () => {
  test('creates a clean Codex config.toml when file does not exist', () => {
    const out = upsertCodexConfigToml(null, { baseUrl: 'https://api.vexon.ai.vn/v1' });
    expect(out).toContain('model_provider = "vexon"');
    expect(out).toContain('model = "gpt-5.4"');
    expect(out).toContain('[model_providers.vexon]');
    expect(out).toContain('base_url = "https://api.vexon.ai.vn/v1"');
    expect(out).toContain('wire_api = "responses"');
    expect(out).toContain('requires_openai_auth = true');
  });

  test('updates existing config.toml in place while preserving unrelated sections and user model', () => {
    const existing = [
      '# user comment',
      'model_provider = "openai"',
      'model = "gpt-5.3-codex"',
      '',
      '[model_providers.vexon]',
      'name = "Old Vexon"',
      'base_url = "https://api.vexonshop.shop/v1"',
      'wire_api = "chat"',
      '',
      '[projects."/workspace/app"]',
      'trust_level = "trusted"',
    ].join('\r\n');

    const out = upsertCodexConfigToml(existing, { baseUrl: 'https://api.vexon.ai.vn/v1' });
    expect(out).toContain('# user comment');
    expect(out).toContain('model_provider = "vexon"');
    expect(out).toContain('model = "gpt-5.3-codex"');
    expect(out).toContain('name = "Vexon"');
    expect(out).toContain('base_url = "https://api.vexon.ai.vn/v1"');
    expect(out).toContain('wire_api = "responses"');
    expect(out).toContain('requires_openai_auth = true');
    expect(out).toContain('[projects."/workspace/app"]');
    expect(out).toContain('trust_level = "trusted"');
  });
});

describe('setupClientWithVexonKey and multi-client config writers', () => {
  test('setupClientWithVexonKey queries Vexon MCP for "6.3 astra tôi vừa mua" and writes ~/.codex/{config.toml,auth.json}', async () => {
    const { homeDir, paths } = makeSandbox();
    writeConfig(paths, {
      email: 'user@vexon.ai.vn',
      apiKey: 'sk-vexon-user-login-key',
      baseUrl: 'https://api.vexon.ai.vn/v1',
    });

    // Seed an existing unrelated field in ~/.codex/auth.json to prove preservation
    const codexDir = path.join(homeDir, '.codex');
    fs.mkdirSync(codexDir, { recursive: true });
    fs.writeFileSync(path.join(codexDir, 'auth.json'), JSON.stringify({ customField: 'keep-me' }), 'utf8');

    const fetchImpl: FetchFn = async (_url, init) => {
      const body = parseRpcBody(init);
      if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
      if (body.method === 'initialize') {
        return Response.json({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-03-26', capabilities: {} } });
      }
      if (body.method === 'tools/call' && body.params?.name === 'vexon_get_profile') {
        return Response.json({
          jsonrpc: '2.0',
          id: body.id,
          result: { structuredContent: { email: 'user@vexon.ai.vn', role: 'user', balance: 25 } },
        });
      }
      if (body.method === 'tools/call' && body.params?.name === 'vexon_list_keys') {
        return Response.json({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            structuredContent: {
              keys: [
                {
                  id: 'key_astra_63',
                  name: '6.3 Astra',
                  group: 'codex',
                  status: 'active',
                  maskedKey: 'sk-vexon-...6363',
                  purchasedAt: '2026-12-31T08:00:00Z',
                  expiresAt: '2027-01-30T08:00:00Z',
                },
              ],
            },
          },
        });
      }
      if (body.method === 'tools/call' && body.params?.name === 'vexon_get_key_secret') {
        return Response.json({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            structuredContent: {
              id: 'key_astra_63',
              apiKey: 'sk-vexon-real-astra-secret-6363',
              baseUrl: 'https://api.vexon.ai.vn/v1',
            },
          },
        });
      }
      return new Response('missing', { status: 404 });
    };

    const result = await setupClientWithVexonKey({
      client: 'codex',
      paths,
      keyQuery: '6.3 astra tôi vừa mua',
      fetchImpl,
      now: new Date('2026-12-31T10:00:00Z'),
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.source).toBe('mcp');
    expect(result.baseUrl).toBe('https://api.vexon.ai.vn/v1');
    expect(result.selectedKey.id).toBe('key_astra_63');
    // Raw secret must never be exposed in the returned result JSON
    expect(JSON.stringify(result)).not.toContain('sk-vexon-real-astra-secret-6363');

    const configToml = fs.readFileSync(path.join(codexDir, 'config.toml'), 'utf8');
    expect(configToml).toContain('model_provider = "vexon"');
    expect(configToml).toContain('base_url = "https://api.vexon.ai.vn/v1"');

    const authJson = JSON.parse(fs.readFileSync(path.join(codexDir, 'auth.json'), 'utf8'));
    expect(authJson.OPENAI_API_KEY).toBe('sk-vexon-real-astra-secret-6363');
    expect(authJson.customField).toBe('keep-me');
  });

  test('refuses expired keys by default and refuses malformed existing JSON files', async () => {
    const { homeDir, paths } = makeSandbox();
    writeConfig(paths, { email: 'user@vexon.ai.vn', apiKey: 'sk-vexon-auth-1' });

    const expiredFetch: FetchFn = async (_url, init) => {
      const body = parseRpcBody(init);
      if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
      if (body.method === 'initialize') return Response.json({ jsonrpc: '2.0', id: body.id, result: {} });
      if (body.params?.name === 'vexon_get_profile') {
        return Response.json({ jsonrpc: '2.0', id: body.id, result: { structuredContent: { email: 'user@vexon.ai.vn', role: 'user' } } });
      }
      return Response.json({
        jsonrpc: '2.0',
        id: body.id,
        result: {
          structuredContent: {
            keys: [
              {
                id: 'key_old',
                name: '6.3 Astra',
                group: 'codex',
                status: 'active',
                maskedKey: 'sk-vexon-...old1',
                expiresAt: '2026-01-01T00:00:00Z',
              },
            ],
          },
        },
      });
    };

    const expiredRes = await setupClientWithVexonKey({
      client: 'codex',
      paths,
      keyQuery: '6.3 astra',
      fetchImpl: expiredFetch,
      now: new Date('2026-12-31T10:00:00Z'),
    });
    expect(expiredRes.ok).toBe(false);
    if (!expiredRes.ok) {
      expect(expiredRes.error).toContain('expired');
    }

    const codexDir = path.join(homeDir, '.codex');
    fs.mkdirSync(codexDir, { recursive: true });
    fs.writeFileSync(path.join(codexDir, 'auth.json'), '{broken json', 'utf8');
    const brokenRes = applyClientConfigFiles({
      client: 'codex',
      apiKey: 'sk-vexon-test-1234',
      baseUrl: 'https://api.vexon.ai.vn/v1',
      paths,
    });
    expect(brokenRes.ok).toBe(false);
  });

  test('configures Claude Code, OpenCode, Gemini CLI, Aider, and supports dryRun', () => {
    const { homeDir, paths } = makeSandbox();

    const dry = applyClientConfigFiles({
      client: 'claude',
      apiKey: 'sk-vexon-anth-1234',
      baseUrl: 'https://api.vexon.ai.vn/v1',
      paths,
      env: {},
      dryRun: true,
    });
    expect(dry.ok).toBe(true);
    expect(fs.existsSync(path.join(homeDir, '.claude', 'settings.json'))).toBe(false);

    const claude = applyClientConfigFiles({
      client: 'claude',
      apiKey: 'sk-vexon-anth-1234',
      baseUrl: 'https://api.vexon.ai.vn/v1',
      paths,
      env: {},
      model: 'claude-sonnet-4-6',
    });
    expect(claude.ok).toBe(true);
    const claudeJson = JSON.parse(fs.readFileSync(path.join(homeDir, '.claude', 'settings.json'), 'utf8'));
    expect(claudeJson.env.ANTHROPIC_BASE_URL).toBe('https://api.vexon.ai.vn');
    expect(claudeJson.env.ANTHROPIC_AUTH_TOKEN).toBe('sk-vexon-anth-1234');
    expect(claudeJson.model).toBe('claude-sonnet-4-6');

    const opencode = applyClientConfigFiles({
      client: 'opencode',
      apiKey: 'sk-vexon-codex-5555',
      baseUrl: 'https://api.vexon.ai.vn/v1',
      paths,
      env: {},
      group: 'codex',
    });
    expect(opencode.ok).toBe(true);
    const ocConfig = JSON.parse(fs.readFileSync(path.join(homeDir, '.config', 'opencode', 'opencode.json'), 'utf8'));
    const ocAuth = JSON.parse(fs.readFileSync(path.join(homeDir, '.local', 'share', 'opencode', 'auth.json'), 'utf8'));
    expect(ocConfig.providers['vexon-codex'].settings.baseURL).toBe('https://api.vexon.ai.vn/v1');
    expect(ocAuth['vexon-codex'].key).toBe('sk-vexon-codex-5555');

    const gemini = applyClientConfigFiles({
      client: 'gemini',
      apiKey: 'sk-vexon-gem-7777',
      baseUrl: 'https://api.vexon.ai.vn/v1',
      paths,
      env: {},
    });
    expect(gemini.ok).toBe(true);
    const geminiEnv = fs.readFileSync(path.join(homeDir, '.gemini', '.env'), 'utf8');
    expect(geminiEnv).toContain('GOOGLE_GEMINI_BASE_URL=https://api.vexon.ai.vn/v1');
    expect(geminiEnv).toContain('GEMINI_API_KEY=sk-vexon-gem-7777');

    const aider = applyClientConfigFiles({
      client: 'aider',
      apiKey: 'sk-vexon-aid-8888',
      baseUrl: 'https://api.vexon.ai.vn/v1',
      paths,
      env: {},
    });
    expect(aider.ok).toBe(true);
    const aiderYml = fs.readFileSync(path.join(homeDir, '.aider.conf.yml'), 'utf8');
    expect(aiderYml).toContain('openai-api-base: https://api.vexon.ai.vn/v1');
    expect(aiderYml).toContain('openai-api-key: sk-vexon-aid-8888');
  });

  test('detectLocalClients flags canonical vexon.ai.vn and legacy domains', () => {
    const { homeDir, paths } = makeSandbox();
    fs.mkdirSync(path.join(homeDir, '.codex'), { recursive: true });
    fs.writeFileSync(path.join(homeDir, '.codex', 'config.toml'), 'base_url = "https://api.vexon.ai.vn/v1"\n', 'utf8');
    fs.mkdirSync(path.join(homeDir, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(homeDir, '.claude', 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://api.vexonshop.shop' } }), 'utf8');

    const detected = detectLocalClients(paths, {});
    const codex = detected.find((d) => d.id === 'codex');
    const claude = detected.find((d) => d.id === 'claude');
    const gemini = detected.find((d) => d.id === 'gemini');

    expect(codex?.exists).toBe(true);
    expect(codex?.usesVexonAiVn).toBe(true);
    expect(codex?.usesLegacyDomain).toBe(false);
    expect(claude?.exists).toBe(true);
    expect(claude?.usesVexonAiVn).toBe(false);
    expect(claude?.usesLegacyDomain).toBe(true);
    expect(gemini?.exists).toBe(false);
  });
});
