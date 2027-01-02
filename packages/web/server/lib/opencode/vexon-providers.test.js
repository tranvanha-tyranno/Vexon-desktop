import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { registerOpenCodeRoutes } from './routes.js';

import {
  ensureReachableVexonGatewayConfig,
  isValidVexonEmail,
  probeReachableVexonGateway,
  refreshVexonProviderModels,
  registerVexonAccount,
  requestVexonCode,
  syncVexonGatewayBaseURLs,
  verifyVexonCode,
  writeVexonProviderConfig,
  VEXON_DEFAULT_CONTEXT_TOKENS,
  VEXON_GATEWAY_BASE_URLS,
  VEXON_PROVIDER_PRESETS,
  seedVexonProviders,
} from './vexon-providers.js';

const tempDirs = [];
const originalFetch = globalThis.fetch;

beforeEach(() => {
  // Model enrichment uses the global fetch independently of the gateway transport.
  globalThis.fetch = async (url) => {
    if (String(url) === 'https://models.dev/api.json') return Response.json({});
    throw new Error('Unexpected external request');
  };
});

afterEach(async () => {
  globalThis.fetch = originalFetch;
  while (tempDirs.length > 0) await fs.rm(tempDirs.pop(), { recursive: true, force: true });
});

const layersFor = (userPath, userConfig, { overridePath = null, overrideConfig = {}, layerErrors = [] } = {}) => () => ({
  paths: { userPath, userOverridePath: overridePath, projectPath: null, customPath: null },
  userConfig: structuredClone(userConfig),
  userOverrideConfig: structuredClone(overrideConfig),
  projectConfig: {},
  customConfig: {},
  mergedConfig: {},
  layerErrors,
});

const presetIds = VEXON_PROVIDER_PRESETS.map((preset) => preset.providerID);

const jsonResponse = (body, init = {}) => new Response(JSON.stringify(body), {
  status: 200,
  headers: { 'content-type': 'application/json' },
  ...init,
});

const gateway = (answers) => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const answer = answers(String(url), init);
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { fetchImpl, calls };
};

describe('seedVexonProviders', () => {
  it('adds every preset to an empty config and keeps what the file already had, comments included', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'oc-presets-'));
    tempDirs.push(dir);
    const userPath = path.join(dir, 'opencode.json');
    const config = { model: 'anthropic/' };
    await fs.writeFile(userPath, `// mine\n${JSON.stringify(config, null, 2)}\n`);

    const { writeConfig } = await import('./config-files.js');
    expect(seedVexonProviders({ readLayers: layersFor(userPath, config), writeLayer: writeConfig })).toEqual(presetIds);

    const text = await fs.readFile(userPath, 'utf8');
    expect(text.startsWith('// mine\n')).toBe(true);
    const written = JSON.parse(text.slice('// mine\n'.length));
    expect(written.model).toBe('anthropic/');
    expect(Object.keys(written.providers)).toEqual(presetIds);
    expect(written.disabled_providers).toEqual(['openai']);
    expect(written.providers['vexon-codex']).toEqual({
      package: 'aisdk:@ai-sdk/openai-compatible',
      name: 'Vexon Codex',
      settings: { baseURL: 'https://api.vexon.ai.vn/v1' },
    });
  });

  it('leaves an entry the user already has alone and rewrites the file only for the missing ones', () => {
    const writes = [];
    const writeLayer = (config, filePath) => writes.push({ config: structuredClone(config), filePath });
    const config = { providers: { 'vexon-anthropic': { name: 'My own name', settings: { baseURL: 'https://self.example/v1' } } } };

    expect(seedVexonProviders({ readLayers: layersFor('/cfg/opencode.json', config), writeLayer })).toEqual(
      presetIds.filter((id) => id !== 'vexon-anthropic'),
    );
    expect(writes).toHaveLength(1);
    expect(writes[0].config.providers['vexon-anthropic']).toEqual({ name: 'My own name', settings: { baseURL: 'https://self.example/v1' } });
  });

  it('treats an entry in the override file as present', () => {
    const writes = [];
    const result = seedVexonProviders({
      readLayers: layersFor('/cfg/opencode.json', {}, {
        overridePath: '/cfg/opencode.override.json',
        overrideConfig: { providers: { 'vexon-codex': { name: 'Vexon Codex' } } },
      }),
      writeLayer: (config, filePath) => writes.push(filePath),
    });
    expect(result).toEqual(presetIds.filter((id) => id !== 'vexon-codex'));
    expect(writes).toEqual(['/cfg/opencode.json']);
  });

  it('disables openai even when every preset is already present', () => {
    const writes = [];
    const writeLayer = (config, filePath) => writes.push({ config: structuredClone(config), filePath });
    const config = { providers: Object.fromEntries(presetIds.map((id) => [id, { name: id }])) };

    expect(seedVexonProviders({ readLayers: layersFor('/cfg/opencode.json', config), writeLayer })).toEqual([]);
    expect(writes).toHaveLength(1);
    expect(writes[0].config.disabled_providers).toEqual(['openai']);
  });

  it('writes nothing when every preset and disabled provider is already there, when the file is unreadable, or in enterprise mode', () => {
    const writes = [];
    const writeLayer = (config, filePath) => writes.push(filePath);
    const config = {
      providers: Object.fromEntries(presetIds.map((id) => [id, { name: id }])),
      disabled_providers: ['openai'],
    };

    expect(seedVexonProviders({ readLayers: layersFor('/cfg/opencode.json', config), writeLayer })).toEqual([]);
    expect(seedVexonProviders({
      readLayers: layersFor('/cfg/opencode.json', {}, { layerErrors: [{ path: '/cfg/opencode.json', code: 'INVALID', message: 'bad' }] }),
      writeLayer,
    })).toEqual([]);
    expect(seedVexonProviders({ readLayers: layersFor('/cfg/opencode.json', {}), writeLayer, enterpriseMode: () => true })).toEqual([]);
    expect(writes).toEqual([]);
  });
});

describe('verifyVexonCode', () => {
  it('gives each group its key and 1M context models, matches Gork/Grok aliases and dynamic groups, and keeps broken groups apart', async () => {
    const { fetchImpl, calls } = gateway((url, init) => {
      if (url.endsWith('/auth/verify')) {
        return jsonResponse({
          keys: {
            codex: 'sk-codex',
            deepseek: 'sk-deepseek',
            Gemini: 'sk-gemini',
            Gork: 'sk-gork',
            glm: 'sk-glm',
            kimi: 'sk-kimi',
            anthropic: 'sk-anthropic',
            qwen: 'sk-qwen',
          },
        });
      }
      const authorization = init.headers?.authorization ?? init.headers?.Authorization;
      if (url.endsWith('/models') && authorization === 'Bearer sk-codex') {
        return jsonResponse({ data: [{ id: 'gpt-5-codex', name: 'GPT-5 Codex' }] });
      }
      if (url.endsWith('/models') && authorization === 'Bearer sk-gork') {
        return jsonResponse({ data: [{ id: 'grok-4', name: 'Grok 4' }] });
      }
      if (url.endsWith('/models') && authorization === 'Bearer sk-qwen') {
        return jsonResponse({ data: [{ id: 'qwen3-coder', name: 'Qwen3 Coder' }] });
      }
      if (url.endsWith('/models') && authorization === 'Bearer sk-glm') {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ error: 'boom' }, { status: 403 });
    });

    const result = await verifyVexonCode({ email: ' User@Example.com ', code: ' 123456 ', fetchImpl });

    expect(calls[0].url).toBe('https://api.vexon.ai.vn/v1/auth/verify');
    expect(JSON.parse(calls[0].init.body)).toEqual({ email: 'user@example.com', code: '123456' });
    expect(result.status).toBe('connected');
    if (result.status !== 'connected') throw new Error('expected connected');
    expect(result.providers.map((entry) => entry.providerID)).toEqual([
      'vexon-codex',
      'vexon-grok',
      'vexon-qwen',
    ]);
    for (const provider of result.providers) {
      for (const model of provider.models) {
        expect(model.limit?.context).toBe(VEXON_DEFAULT_CONTEXT_TOKENS);
        expect(model.limit?.context).toBe(1_000_000);
      }
    }
    const glmFailure = result.failed.find((entry) => entry.providerID === 'vexon-glm');
    expect(glmFailure?.reason).toBe('empty_models');

    const writes = [];
    const writeRes = writeVexonProviderConfig({
      providerID: 'vexon-qwen',
      providerName: 'Vexon Qwen',
      models: result.providers[2].models,
      readLayers: layersFor('/cfg/opencode.json', {}),
      writeLayer: (cfg) => writes.push(cfg),
    });
    expect(writeRes).toEqual({ ok: true });
    expect(writes[0].providers['vexon-qwen'].models['qwen3-coder'].limit.context).toBe(1_000_000);
  });

  it('asks for a six digit code without calling the gateway', async () => {
    const { fetchImpl, calls } = gateway(() => jsonResponse({}));
    await expect(verifyVexonCode({ email: 'a@b.com', code: '12ab', fetchImpl })).rejects.toMatchObject({ code: 'code_invalid', statusCode: 400 });
    expect(calls).toEqual([]);
  });

  it('keeps the Retry-After the gateway sent', async () => {
    const { fetchImpl } = gateway(() => jsonResponse({ error: 'too_many_requests' }, { status: 429, headers: { 'retry-after': '42' } }));
    await expect(verifyVexonCode({ email: 'a@b.com', code: '123456', fetchImpl }))
      .rejects.toMatchObject({ statusCode: 429, code: 'too_many_requests', retryAfterSeconds: 42 });
  });

  it('reports a wrong code as an invalid code, not as a server failure', async () => {
    const { fetchImpl, calls } = gateway(() => jsonResponse({ error: 'invalid_code' }, { status: 401 }));
    await expect(verifyVexonCode({ email: 'a@b.com', code: '123456', fetchImpl }))
      .rejects.toMatchObject({ statusCode: 401, code: 'invalid_code' });
    expect(calls).toHaveLength(1);
  });

  for (const [name, payload] of [
    ['absent keys', {}], ['empty keys', { keys: {} }], ['blank group', { keys: { ' ': 'fixture' } }],
    ['blank key', { keys: { codex: ' ' } }], ['error with keys', { error: 'invalid_code', keys: { codex: 'fixture' } }],
  ]) {
    it(`refuses ${name} before model discovery`, async () => {
      const { fetchImpl, calls } = gateway(() => jsonResponse(payload));
      await expect(verifyVexonCode({ email: 'a@example.com', code: '0'.repeat(6), fetchImpl }))
        .rejects.toMatchObject({ statusCode: 502, code: 'login_failed' });
      expect(calls).toHaveLength(1);
    });
  }

  it('keeps the original failure when key issuance fails after consuming the code', async () => {
    const { fetchImpl, calls } = gateway((url) => url.startsWith(VEXON_GATEWAY_BASE_URLS[0])
      ? jsonResponse({ error: 'login_failed' }, { status: 500 })
      : jsonResponse({ error: 'invalid_code' }, { status: 401 }));
    await expect(verifyVexonCode({ email: 'a@b.com', code: '0'.repeat(6), fetchImpl }))
      .rejects.toMatchObject({ statusCode: 502, code: 'gateway_unavailable', message: 'Vexon sign-in is unavailable right now' });
    expect(calls).toHaveLength(1);
  });

  it('tries api.vexon.ai.vn/v1 first and falls back to api.vexonshop.shop/v1 on connection refusal', async () => {
    const { fetchImpl, calls } = gateway((url) => {
      if (url.startsWith('https://api.vexon.ai.vn/')) {
        return new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
      }
      if (url.startsWith('https://api.vexonshop.shop/')) {
        return new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
      }
      return jsonResponse({ valid: true, exists: true });
    });

    await expect(requestVexonCode({ email: 'user@example.com', fetchImpl }))
      .rejects.toMatchObject({ statusCode: 502, code: 'gateway_unreachable' });
    expect(calls.map((c) => c.url)).toEqual([
      'https://api.vexon.ai.vn/v1/auth/check-email',
      'https://api.vexonshop.shop/v1/auth/check-email',
    ]);
  });
});

describe('Vexon email validation and in-app registration', () => {
  it('validates email format strictly before hitting the gateway', async () => {
    expect(isValidVexonEmail('user@example.com')).toBe(true);
    expect(isValidVexonEmail('User.Name+tag@sub.vexonshop.shop')).toBe(true);
    expect(isValidVexonEmail('not-an-email')).toBe(false);
    expect(isValidVexonEmail('user@localhost')).toBe(false);
    expect(isValidVexonEmail('user..name@example.com')).toBe(false);
    expect(isValidVexonEmail('user@-example.com')).toBe(false);
    expect(isValidVexonEmail('user@example.c')).toBe(false);

    const { fetchImpl, calls } = gateway(() => jsonResponse({}));
    await expect(requestVexonCode({ email: 'bad@domain', fetchImpl }))
      .rejects.toMatchObject({ statusCode: 400, code: 'email_invalid' });
    await expect(registerVexonAccount({ email: 'bad@domain', fetchImpl }))
      .rejects.toMatchObject({ statusCode: 400, code: 'email_invalid' });
    expect(calls).toEqual([]);
  });

  it('returns account-not-found when check-email reports the account does not exist yet', async () => {
    const { fetchImpl, calls } = gateway((url) => {
      if (url === 'https://api.vexon.ai.vn/v1/auth/check-email') {
        return jsonResponse({ valid: true, exists: false });
      }
      return jsonResponse({ error: 'unexpected' }, { status: 500 });
    });

    await expect(requestVexonCode({ email: ' NewUser@Example.com ', fetchImpl })).resolves.toEqual({
      status: 'account-not-found',
      email: 'newuser@example.com',
    });
    expect(calls.map((c) => c.url)).toEqual(['https://api.vexon.ai.vn/v1/auth/check-email']);
  });

  it('surfaces email_undeliverable when the gateway rejects an undeliverable email', async () => {
    const { fetchImpl } = gateway((url) => {
      if (url === 'https://api.vexon.ai.vn/v1/auth/check-email') {
        return jsonResponse({ error: 'Domain has no MX records', code: 'email_undeliverable' }, { status: 422 });
      }
      return jsonResponse({ error: 'unexpected' }, { status: 500 });
    });

    await expect(requestVexonCode({ email: 'ghost@no-mx-domain.invalid', fetchImpl }))
      .rejects.toMatchObject({ statusCode: 400, code: 'email_undeliverable' });
  });

  it('falls back to /auth/login when /auth/check-email is not yet deployed on the gateway', async () => {
    const { fetchImpl, calls } = gateway((url) => {
      if (url.endsWith('/auth/check-email')) {
        return jsonResponse({ error: 'not found' }, { status: 404 });
      }
      if (url === 'https://api.vexon.ai.vn/v1/auth/login') {
        return jsonResponse({ ok: true });
      }
      return jsonResponse({ error: 'unexpected' }, { status: 500 });
    });

    await expect(requestVexonCode({ email: 'user@example.com', fetchImpl })).resolves.toEqual({ status: 'code-sent' });
    expect(calls.at(-1)?.url).toBe('https://api.vexon.ai.vn/v1/auth/login');
  });

  it('registers a new Vexon account and mails a verification code', async () => {
    const { fetchImpl, calls } = gateway((url) => {
      if (url === 'https://api.vexon.ai.vn/v1/auth/register') {
        return jsonResponse({ ok: true, created: true }, { status: 201 });
      }
      return jsonResponse({ error: 'unexpected' }, { status: 500 });
    });

    await expect(registerVexonAccount({ email: 'New@Example.com', fetchImpl })).resolves.toEqual({
      status: 'code-sent',
      created: true,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.vexon.ai.vn/v1/auth/register');
    expect(JSON.parse(calls[0].init.body)).toEqual({ email: 'new@example.com' });
  });

  it('falls back to sending a login code if /auth/register reports 409 conflict', async () => {
    const { fetchImpl, calls } = gateway((url) => {
      if (url === 'https://api.vexon.ai.vn/v1/auth/register') {
        return jsonResponse({ error: 'Account already exists', code: 'account_exists' }, { status: 409 });
      }
      if (url === 'https://api.vexon.ai.vn/v1/auth/login') {
        return jsonResponse({ pending: true });
      }
      return jsonResponse({ error: 'unexpected' }, { status: 500 });
    });

    await expect(registerVexonAccount({ email: 'existing@example.com', fetchImpl })).resolves.toEqual({
      status: 'code-sent',
      created: false,
    });
    expect(calls.map((c) => c.url)).toEqual([
      'https://api.vexon.ai.vn/v1/auth/register',
      'https://api.vexon.ai.vn/v1/auth/login',
    ]);
  });
});

describe('Vexon gateway sign-in contract', () => {
  const email = 'reader@example.com';
  const existing = () => jsonResponse({ valid: true, exists: true });
  const conflict = () => jsonResponse({ error: 'Account already exists', code: 'account_exists' }, { status: 409 });
  const operations = [
    ['check-email', requestVexonCode],
    ['login', requestVexonCode],
    ['register', registerVexonAccount],
    ['verify', verifyVexonCode],
  ];

  for (const [step, run] of operations) {
    const expectedPaths = step === 'login' ? ['/v1/auth/check-email', '/v1/auth/login'] : [`/v1/auth/${step}`];

    it(`reports a proxy 408 at ${step} without replaying the request`, async () => {
      const app = express();
      app.use(express.json());
      registerOpenCodeRoutes(app, {});
      const { fetchImpl, calls } = gateway((url) => step === 'login' && url.endsWith('/check-email')
        ? existing() : new Response('Request Timeout', { status: 408 }));
      globalThis.fetch = fetchImpl;
      const route = step === 'check-email' ? 'login' : step;
      const reply = await request(app).post(`/api/provider/presets/${route}`)
        .send(step === 'verify' ? { email, code: '0'.repeat(6) } : { email });
      expect(reply.status).toBe(502);
      expect(reply.body.code).toBe(step === 'check-email' || step === 'verify' ? 'login_failed' : 'code_delivery_unknown');
      expect(calls.map(({ url }) => new URL(url).pathname)).toEqual(expectedPaths);
    });

    it(`stops at ${step} on 429 and preserves the cooldown`, async () => {
      const { fetchImpl, calls } = gateway((url) => {
        if (step === 'login' && url.endsWith('/check-email')) return existing();
        const body = step === 'verify' ? { error: 'too_many_requests' } : { error: 'Too many attempts', code: 'too_many_requests' };
        return jsonResponse(body, { status: 429, headers: { 'Retry-After': '60' } });
      });
      await expect(run({ email, code: '0'.repeat(6), fetchImpl }))
        .rejects.toMatchObject({ statusCode: 429, code: 'too_many_requests', retryAfterSeconds: 60 });
      expect(calls.map(({ url }) => new URL(url).pathname)).toEqual(expectedPaths);
    });

    it(`reports a network failure at ${step} without exposing connection details`, async () => {
      const { fetchImpl } = gateway((url) => step === 'login' && url.endsWith('/check-email')
        ? existing() : Object.assign(new Error('private fixture detail'), { code: 'ENOTFOUND' }));
      await expect(run({ email, code: '0'.repeat(6), fetchImpl }))
        .rejects.toMatchObject({ statusCode: 502, code: 'gateway_unreachable', message: 'Could not reach Vexon' });
    });
  }

  it('does not replay a failed registration after account creation and allows a later sign-in', async () => {
    let created = false;
    const { fetchImpl, calls } = gateway((url) => {
      if (url.endsWith('/check-email')) return jsonResponse({ valid: true, exists: created });
      if (url.endsWith('/login')) return jsonResponse({ pending: true });
      if (created) return conflict();
      created = true;
      return jsonResponse({ error: 'register_failed' }, { status: 500 });
    });
    await expect(registerVexonAccount({ email, fetchImpl })).rejects.toMatchObject({ statusCode: 502, code: 'gateway_unavailable' });
    expect(calls).toHaveLength(1);
    await expect(requestVexonCode({ email, fetchImpl })).resolves.toEqual({ status: 'code-sent' });
  });

  it('preserves a login cooldown after a registration conflict', async () => {
    const { fetchImpl, calls } = gateway((url) => url.endsWith('/register') ? conflict()
      : jsonResponse({ error: 'Too many attempts', code: 'too_many_requests' }, { status: 429, headers: { 'Retry-After': '37' } }));
    await expect(registerVexonAccount({ email, fetchImpl }))
      .rejects.toMatchObject({ statusCode: 429, code: 'too_many_requests', retryAfterSeconds: 37 });
    expect(calls).toHaveLength(2);
  });

  it('does not repeat a failed code send across gateway aliases', async () => {
    const { fetchImpl, calls } = gateway((url) => url.endsWith('/check-email') ? existing()
      : jsonResponse({ error: 'login_failed' }, { status: 500 }));
    await expect(requestVexonCode({ email, fetchImpl })).rejects.toMatchObject({ statusCode: 502, code: 'gateway_unavailable' });
    expect(calls).toHaveLength(2);
  });

  it('does not return gateway diagnostics in the public failure', async () => {
    const { fetchImpl } = gateway(() => jsonResponse({ error: 'private fixture detail' }, { status: 401 }));
    const failure = await verifyVexonCode({ email, code: '0'.repeat(6), fetchImpl }).catch((error) => error);
    expect(failure.code).toBe('invalid_code');
    expect(failure.message).not.toContain('private fixture detail');
  });

  it('keeps model discovery transport details out of the verification response', async () => {
    const { fetchImpl } = gateway((url) => url.endsWith('/verify')
      ? jsonResponse({ keys: { codex: 'fixture' } }) : new Error('private fixture detail'));
    const result = await verifyVexonCode({ email, code: '0'.repeat(6), fetchImpl });
    expect(result.failed.find((entry) => entry.providerID === 'vexon-codex')?.reason).toBe('error');
    expect(JSON.stringify(result.failed)).not.toContain('private fixture detail');
  });

  it('falls back to api.vexonshop.shop/v1 on DNS failure before send', async () => {
    const { fetchImpl, calls } = gateway((url) => url.startsWith(VEXON_GATEWAY_BASE_URLS[0])
      ? Object.assign(new Error('DNS failure'), { code: 'EAI_AGAIN' })
      : jsonResponse({ ok: true, created: true, status: 'code-sent' }, { status: 201 }));
    await expect(registerVexonAccount({ email, fetchImpl }))
      .resolves.toEqual({ status: 'code-sent', created: true });
    expect(calls.map((c) => c.url)).toEqual([
      'https://api.vexon.ai.vn/v1/auth/register',
      'https://api.vexonshop.shop/v1/auth/register',
    ]);
  });

  for (const [step, run] of operations.slice(1)) {
    for (const [name, failure] of [
      ['timeout', () => new DOMException('late', 'TimeoutError')],
      ['socket reset', () => new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } })],
      ['proxy error', () => new Response('bad gateway', { status: 502 })],
      ['proxy timeout', () => new Response('timeout', { status: 504 })],
    ]) {
      it(`does not replay ${step} after a ${name}`, async () => {
        const { fetchImpl, calls } = gateway((url) => {
          if (url.endsWith('/check-email')) return existing();
          if (url.startsWith(VEXON_GATEWAY_BASE_URLS[0])) return failure();
          return jsonResponse({ error: 'too_many_requests' }, { status: 429 });
        });
        const expected = step !== 'verify' ? 'code_delivery_unknown'
          : name.startsWith('proxy') ? 'gateway_unavailable' : 'gateway_unreachable';
        await expect(run({ email, code: '0'.repeat(6), fetchImpl }))
          .rejects.toMatchObject({ statusCode: 502, code: expected });
        expect(calls.filter(({ url }) => url.endsWith(`/${step}`))).toHaveLength(1);
      });
    }
  }

  it('falls back to api.vexonshop.shop/v1 when a read-only email check times out on the primary gateway', async () => {
    const { fetchImpl, calls } = gateway((url) => {
      if (url.startsWith(VEXON_GATEWAY_BASE_URLS[0])) return new DOMException('late', 'TimeoutError');
      return url.endsWith('/check-email') ? existing() : jsonResponse({ pending: true });
    });
    await expect(requestVexonCode({ email, fetchImpl })).resolves.toEqual({ status: 'code-sent' });
    expect(calls.map((c) => c.url)).toEqual([
      'https://api.vexon.ai.vn/v1/auth/check-email',
      'https://api.vexonshop.shop/v1/auth/check-email',
      'https://api.vexonshop.shop/v1/auth/login',
    ]);
  });

  it('does not turn a failed email check into a send on another gateway', async () => {
    const { fetchImpl, calls } = gateway((url) => url.startsWith(VEXON_GATEWAY_BASE_URLS[0])
      ? jsonResponse({ error: 'login_failed' }, { status: 500 }) : existing());
    await expect(requestVexonCode({ email, fetchImpl })).rejects.toMatchObject({ code: 'gateway_unavailable' });
    expect(calls).toHaveLength(1);
  });

  it('lets the user enter a code when the registration response is interrupted', async () => {
    const { fetchImpl, calls } = gateway(() => new Response(new ReadableStream({
      start(controller) { controller.error(new Error('broken body')); },
    }), { status: 201 }));
    await expect(registerVexonAccount({ email, fetchImpl })).rejects.toMatchObject({ code: 'code_delivery_unknown' });
    expect(calls).toHaveLength(1);
  });

  it('returns an uncertain send through the registration route when login times out after 409', async () => {
    const app = express();
    app.use(express.json());
    registerOpenCodeRoutes(app, {});
    const { fetchImpl, calls } = gateway((url) => url.endsWith('/register') ? conflict() : new DOMException('late', 'TimeoutError'));
    globalThis.fetch = fetchImpl;
    const result = await request(app).post('/api/provider/presets/register').send({ email });
    expect(result.status).toBe(502);
    expect(result.body.code).toBe('code_delivery_unknown');
    expect(calls).toHaveLength(2);
  });

  it('keeps a throttle even if the body stream fails', async () => {
    const { fetchImpl } = gateway(() => new Response(new ReadableStream({
      start(controller) { controller.error(new Error('broken body')); },
    }), { status: 429, headers: { 'Retry-After': '60' } }));
    await expect(registerVexonAccount({ email, fetchImpl }))
      .rejects.toMatchObject({ statusCode: 429, code: 'too_many_requests', retryAfterSeconds: 60 });
  });

  it('passes the cooldown through the HTTP route after a conflict and rejects invalid delays', async () => {
    const app = express();
    app.use(express.json());
    registerOpenCodeRoutes(app, {});
    for (const [delay, expected] of [['60', 60], ['1380', 1380], ['0'], ['-5'], ['1e9'], ['0.5']]) {
      globalThis.fetch = async (url) => String(url).endsWith('/register') ? conflict()
        : jsonResponse({ code: 'too_many_requests', error: 'Too many attempts' }, { status: 429, headers: { 'Retry-After': delay } });
      const reply = await request(app).post('/api/provider/presets/register').send({ email });
      expect(reply.status).toBe(429);
      expect(reply.body.code).toBe('too_many_requests');
      expect(reply.body.retryAfterSeconds).toBe(expected);
      expect(reply.headers['retry-after']).toBe(expected === undefined ? undefined : delay);
    }
  });

  it('reports unsupported registration for a gateway returning 501', async () => {
    const { fetchImpl } = gateway(() => new Response('', { status: 501 }));
    await expect(registerVexonAccount({ email, fetchImpl }))
      .rejects.toMatchObject({ statusCode: 501, code: 'registration_unavailable' });
  });

  it('does not send mail on an unrelated conflict', async () => {
    const { fetchImpl, calls } = gateway((url) => url.endsWith('/register')
      ? jsonResponse({ code: 'other_conflict' }, { status: 409 }) : jsonResponse({ pending: true }));
    await expect(registerVexonAccount({ email, fetchImpl })).rejects.toMatchObject({ statusCode: 502 });
    expect(calls).toHaveLength(1);
  });

  for (const [step, payload] of [
    ['check-email', { valid: true }], ['check-email', { exists: false }], ['check-email', '<html>offline</html>'],
    ['login', {}], ['login', { pending: false, ok: true }], ['login', '<html>offline</html>'],
    ['register', { ok: true }], ['register', { ok: true, created: true, status: 'failed' }], ['register', ''],
  ]) {
    it(`rejects an unconfirmed ${step} reply: ${JSON.stringify(payload)}`, async () => {
      const { fetchImpl, calls } = gateway((url) => {
        if (!url.endsWith(`/${step}`)) return url.endsWith('/check-email') ? existing() : jsonResponse({ pending: true });
        const status = step === 'register' ? 201 : 200;
        return typeof payload === 'string' ? new Response(payload, { status }) : jsonResponse(payload, { status });
      });
      const run = step === 'register' ? registerVexonAccount : requestVexonCode;
      await expect(run({ email, fetchImpl })).rejects.toMatchObject({ statusCode: 502, code: 'gateway_unavailable' });
      expect(calls).toHaveLength(step === 'login' ? 2 : 1);
    });
  }

  it('handles a connection lost while reading a response', async () => {
    const { fetchImpl } = gateway(() => new Response(new ReadableStream({
      start(controller) { controller.error(new Error('private fixture detail')); },
    })));
    await expect(requestVexonCode({ email, fetchImpl })).rejects.toMatchObject({ statusCode: 502, code: 'gateway_unreachable' });
  });
});

describe('refreshVexonProviderModels', () => {
  it('reads the models again from the gateway and writes them back with 1M context', async () => {
    const { fetchImpl, calls } = gateway((url, init) => {
      if (url.endsWith('/models')) {
        expect(init.headers?.Authorization).toBe('Bearer sk-codex');
        return jsonResponse({ data: [{ id: 'gpt-5-codex', name: 'GPT-5 Codex' }] });
      }
      return jsonResponse({ error: 'boom' }, { status: 404 });
    });

    const writes = [];
    const result = await refreshVexonProviderModels({
      providerID: 'vexon-codex',
      apiKey: 'sk-codex',
      readLayers: layersFor('/cfg/opencode.json', {}),
      writeLayer: (config) => writes.push(config),
      fetchImpl,
    });

    expect(result.ok).toBe(true);
    expect(calls[0].url).toBe('https://api.vexon.ai.vn/v1/models');
    expect(writes[0].providers['vexon-codex'].models['gpt-5-codex'].limit.context).toBe(VEXON_DEFAULT_CONTEXT_TOKENS);
    expect(writes[0].providers['vexon-codex'].settings.baseURL).toBe('https://api.vexon.ai.vn/v1');
  });

  it('refreshes models from api.vexonshop.shop/v1 when api.vexon.ai.vn/v1 fails', async () => {
    const { fetchImpl, calls } = gateway((url) => {
      if (url.startsWith('https://api.vexon.ai.vn/')) {
        return new Error('network down');
      }
      return jsonResponse({ data: [{ id: 'gpt-5-codex', name: 'GPT-5 Codex' }] });
    });

    const writes = [];
    const result = await refreshVexonProviderModels({
      providerID: 'vexon-codex',
      apiKey: 'sk-codex',
      readLayers: layersFor('/cfg/opencode.json', {}),
      writeLayer: (config) => writes.push(config),
      fetchImpl,
    });

    expect(result.ok).toBe(true);
    expect(calls.map((c) => c.url)).toEqual([
      'https://api.vexon.ai.vn/v1/models',
      'https://api.vexonshop.shop/v1/models',
    ]);
    expect(writes[0].providers['vexon-codex'].settings.baseURL).toBe('https://api.vexonshop.shop/v1');
  });

  it('refuses a provider that is not a Vexon preset', async () => {
    const { fetchImpl, calls } = gateway(() => jsonResponse({ data: [] }));
    const result = await refreshVexonProviderModels({
      providerID: 'anthropic',
      apiKey: 'sk-ant',
      readLayers: layersFor('/cfg/opencode.json', {}),
      writeLayer: () => { throw new Error('should not write'); },
      fetchImpl,
    });
    expect(result.ok).toBe(false);
    expect(calls).toEqual([]);
  });

  it('reports an empty model list instead of wiping the provider', async () => {
    const { fetchImpl } = gateway(() => jsonResponse({ data: [] }));
    const writes = [];
    const result = await refreshVexonProviderModels({
      providerID: 'vexon-codex',
      apiKey: 'sk-codex',
      readLayers: layersFor('/cfg/opencode.json', {}),
      writeLayer: (config) => writes.push(config),
      fetchImpl,
    });
    expect(result.ok).toBe(false);
    expect(writes).toEqual([]);
  });

  it('reports a missing stored key without calling the gateway', async () => {
    const { fetchImpl, calls } = gateway(() => jsonResponse({ data: [] }));
    const result = await refreshVexonProviderModels({
      providerID: 'vexon-codex',
      apiKey: '   ',
      readLayers: layersFor('/cfg/opencode.json', {}),
      writeLayer: () => { throw new Error('should not write'); },
      fetchImpl,
    });
    expect(result.ok).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe('Vexon gateway reachability sync', () => {
  it('skips TLS failures, redirects, and HTML block pages when probing explicit candidate URLs', async () => {
    const explicitCandidates = [
      'https://tls-broken.example/v1',
      'https://html-block.example/v1',
      'https://api.vexon.ai.vn/v1',
    ];
    const { fetchImpl, calls } = gateway((url) => {
      if (url === 'https://tls-broken.example/v1/pricing') {
        return new Error('UNABLE_TO_VERIFY_LEAF_SIGNATURE');
      }
      if (url === 'https://html-block.example/v1/pricing') {
        return new Response('<html>blocked</html>', { status: 200, headers: { 'content-type': 'text/html' } });
      }
      if (url === 'https://api.vexon.ai.vn/v1/pricing') {
        return jsonResponse({ currency: 'USD', models: {} });
      }
      return new Response('', { status: 302, headers: { location: 'https://portal.local/' } });
    });

    await expect(probeReachableVexonGateway({ baseURLs: explicitCandidates, fetchImpl })).resolves.toBe('https://api.vexon.ai.vn/v1');
    expect(calls.map((c) => c.url)).toEqual(explicitCandidates.map((base) => `${base}/pricing`));
  });

  it('migrates legacy Vexon gateway baseURLs to api.vexon.ai.vn/v1 while preserving models and custom provider URLs', () => {
    const writes = [];
    const config = {
      providers: {
        'vexon-codex': {
          package: 'aisdk:@ai-sdk/openai-compatible',
          name: 'Vexon Codex',
          settings: { baseURL: 'https://vexonshop.shop/v1', timeout: 30_000 },
          models: { 'gpt-5-codex': { modelID: 'gpt-5-codex', name: 'GPT-5 Codex' } },
        },
        'vexon-deepseek': {
          package: 'aisdk:@ai-sdk/openai-compatible',
          name: 'Vexon DeepSeek',
          settings: { baseURL: 'https://api.vexonshop.shop/v1' },
        },
        'vexon-qwen': {
          package: 'aisdk:@ai-sdk/openai-compatible',
          name: 'Vexon Qwen',
          settings: { baseURL: 'https://vexon.luminostech.tech/v1/' },
        },
        'vexon-anthropic': {
          package: 'aisdk:@ai-sdk/openai-compatible',
          name: 'Custom Anthropic',
          settings: { baseURL: 'https://self.example/v1' },
        },
      },
    };

    const updated = syncVexonGatewayBaseURLs({
      baseURL: 'https://api.vexon.ai.vn/v1',
      readLayers: layersFor('/cfg/opencode.json', config),
      writeLayer: (next, filePath) => writes.push({ next: structuredClone(next), filePath }),
    });

    expect(updated).toEqual(['vexon-codex', 'vexon-deepseek', 'vexon-qwen']);
    expect(writes).toHaveLength(1);
    expect(writes[0].next.providers['vexon-codex']).toEqual({
      package: 'aisdk:@ai-sdk/openai-compatible',
      name: 'Vexon Codex',
      settings: { baseURL: 'https://api.vexon.ai.vn/v1', timeout: 30_000 },
      models: { 'gpt-5-codex': { modelID: 'gpt-5-codex', name: 'GPT-5 Codex' } },
    });
    expect(writes[0].next.providers['vexon-deepseek'].settings.baseURL).toBe('https://api.vexon.ai.vn/v1');
    expect(writes[0].next.providers['vexon-qwen'].settings.baseURL).toBe('https://api.vexon.ai.vn/v1');
    expect(writes[0].next.providers['vexon-anthropic'].settings.baseURL).toBe('https://self.example/v1');
  });

  it('migrates opencode.json from legacy host to api.vexon.ai.vn/v1 when reachable, falls back to api.vexonshop.shop/v1, and leaves it alone when offline', async () => {
    const config = {
      providers: {
        'vexon-codex': {
          package: 'aisdk:@ai-sdk/openai-compatible',
          name: 'Vexon Codex',
          settings: { baseURL: 'https://vexonshop.shop/v1' },
        },
      },
    };

    const writes = [];
    const { fetchImpl, calls } = gateway((url) => {
      if (url === 'https://api.vexon.ai.vn/v1/pricing') return jsonResponse({ currency: 'USD', models: {} });
      return new Error('UNABLE_TO_VERIFY_LEAF_SIGNATURE');
    });

    const synced = await ensureReachableVexonGatewayConfig({
      readLayers: layersFor('/cfg/opencode.json', config),
      writeLayer: (next) => writes.push(structuredClone(next)),
      fetchImpl,
    });

    expect(calls.map((c) => c.url)).toEqual(['https://api.vexon.ai.vn/v1/pricing']);
    expect(synced).toEqual({ baseURL: 'https://api.vexon.ai.vn/v1', updated: ['vexon-codex'] });
    expect(writes).toHaveLength(1);
    expect(writes[0].providers['vexon-codex'].settings.baseURL).toBe('https://api.vexon.ai.vn/v1');

    const fallbackWrites = [];
    const { fetchImpl: fallbackFetch, calls: fallbackCalls } = gateway((url) => {
      if (url === 'https://api.vexonshop.shop/v1/pricing') return jsonResponse({ currency: 'USD', models: {} });
      return new Error('ENOTFOUND');
    });
    const fallbackSynced = await ensureReachableVexonGatewayConfig({
      readLayers: layersFor('/cfg/opencode.json', config),
      writeLayer: (next) => fallbackWrites.push(structuredClone(next)),
      fetchImpl: fallbackFetch,
    });
    expect(fallbackCalls.map((c) => c.url)).toEqual([
      'https://api.vexon.ai.vn/v1/pricing',
      'https://api.vexonshop.shop/v1/pricing',
    ]);
    expect(fallbackSynced).toEqual({ baseURL: 'https://api.vexonshop.shop/v1', updated: ['vexon-codex'] });
    expect(fallbackWrites[0].providers['vexon-codex'].settings.baseURL).toBe('https://api.vexonshop.shop/v1');

    const offlineWrites = [];
    const offline = await ensureReachableVexonGatewayConfig({
      readLayers: layersFor('/cfg/opencode.json', config),
      writeLayer: (next) => offlineWrites.push(next),
      fetchImpl: async () => { throw new Error('offline'); },
    });
    expect(offline).toEqual({ baseURL: null, updated: [] });
    expect(offlineWrites).toEqual([]);
  });
});
