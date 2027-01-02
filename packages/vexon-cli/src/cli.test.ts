import { afterEach, describe, expect, test } from 'bun:test';
import type { ExtensionAPI, ToolDefinition } from '@mariozechner/pi-coding-agent';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import type { FetchFn } from './api.js';
import { EXIT_CODE } from './constants.js';
import { runCli, type RunEngineInput } from './index.js';
import { resolveVexonPaths } from './paths.js';
import { createVexonExtension } from './vexon-extension.js';

const RpcReqSchema = z.object({
  id: z.number().optional(),
  method: z.string().optional(),
  params: z.object({ name: z.string().optional() }).optional(),
});

const tempDirs: string[] = [];

function makeSandbox() {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vexon-cli-e2e-'));
  tempDirs.push(homeDir);
  const vexonHome = path.join(homeDir, '.vexon');
  const fetchImpl: FetchFn = async (url, init) => {
    if (url.endsWith('/auth/verify')) {
      return new Response(
        JSON.stringify({ keys: { codex: 'sk-vexon-codex-9', anthropic: 'sk-vexon-anth-9' } }),
        { status: 200 },
      );
    }
    if (url.endsWith('/models')) {
      return new Response(
        JSON.stringify({ data: [{ id: 'gpt-5', name: 'GPT-5' }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (url.endsWith('/pricing')) {
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.endsWith('/account/balance')) {
      return new Response(JSON.stringify({
        balance: 18.42,
        currency: 'USD',
        unit: 'credit',
        updatedAt: '2026-12-28T00:00:00Z',
        transactions: [{ id: 'tx_1', delta: -0.015, model: 'gpt-5', reason: 'completion' }],
      }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.endsWith('/mcp')) {
      const parsed = RpcReqSchema.safeParse(JSON.parse(String(init?.body ?? '{}')));
      const body = parsed.success ? parsed.data : {};
      if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
      if (body.method === 'initialize') {
        return Response.json({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-03-26', capabilities: { tools: {} } } });
      }
      if (body.method === 'tools/call' && body.params?.name === 'vexon_get_profile') {
        return Response.json({
          jsonrpc: '2.0',
          id: body.id,
          result: { structuredContent: { email: 'dev@vexon.ai.vn', role: 'user', plan: 'Astra 6.3', balance: 18.42 } },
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
                  purchasedAt: '2026-12-28T10:00:00Z',
                  expiresAt: '2027-01-28T10:00:00Z',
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
              apiKey: 'sk-vexon-astra-live-6363',
              baseUrl: 'https://api.vexon.ai.vn/v1',
            },
          },
        });
      }
      return Response.json({ jsonrpc: '2.0', id: body.id, error: { code: -32601, message: 'Method not found' } });
    }
    if (url.endsWith('/releases/latest')) {
      return Response.json({
        tag_name: 'v1.4.2',
        html_url: 'https://github.com/tranvanha-tyranno/Vexon-desktop/releases/tag/v1.4.2',
        published_at: '2026-12-28T00:00:00Z',
        assets: [
          {
            name: 'Vexon-1.4.2.exe',
            browser_download_url: 'https://github.com/tranvanha-tyranno/Vexon-desktop/releases/download/v1.4.2/Vexon-1.4.2.exe',
            size: 16,
          },
          {
            name: 'Vexon-1.4.2-android.apk',
            browser_download_url: 'https://github.com/tranvanha-tyranno/Vexon-desktop/releases/download/v1.4.2/Vexon-1.4.2-android.apk',
            size: 55123305,
          },
        ],
      });
    }
    if (url.endsWith('/Vexon-1.4.2.exe')) {
      return new Response(new Uint8Array(16).fill(0x5a), {
        status: 200,
        headers: { 'content-length': '16' },
      });
    }
    return new Response('missing', { status: 404 });
  };

  const invoke = async (argv: string[], extra?: { isTty?: boolean; promptLogin?: () => Promise<boolean>; runEngine?: (input: RunEngineInput) => Promise<void> }) => {
    let stdout = '';
    let stderr = '';
    const code = await runCli(argv, {
      homeDir,
      env: { VEXON_HOME: vexonHome },
      fetchImpl,
      stdout: (text) => { stdout += text; },
      stderr: (text) => { stderr += text; },
      isTty: extra?.isTty ?? false,
      promptLogin: extra?.promptLogin,
      runEngine: extra?.runEngine,
      now: new Date(2026, 11, 28, 12, 0, 0),
    });
    return { code, stdout, stderr };
  };

  return { homeDir, vexonHome, invoke };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('runCli coding agent harness', () => {
  test('login --email --code --json syncs models into ~/.vexon/agent, status/models/doctor/logout work', async () => {
    const { vexonHome, invoke } = makeSandbox();

    const login = await invoke(['login', '--email', 'dev@vexon.ai.vn', '--code', '123456', '--json']);
    expect(login.code).toBe(EXIT_CODE.OK);
    const loginJson = JSON.parse(login.stdout);
    expect(loginJson.ok).toBe(true);
    expect(loginJson.baseUrl).toBe('https://api.vexon.ai.vn/v1');
    expect(loginJson.providerCount).toBe(2);
    expect(loginJson.modelCount).toBe(2);
    const modelsJson = JSON.parse(fs.readFileSync(path.join(vexonHome, 'agent', 'models.json'), 'utf8'));
    expect(modelsJson.providers['vexon-codex'].baseUrl).toBe('https://api.vexon.ai.vn/v1');
    expect(modelsJson.providers['vexon-codex'].apiKey).toBe('sk-vexon-codex-9');
    expect(fs.existsSync(path.join(vexonHome, 'agent', 'auth.json'))).toBe(true);

    const status = await invoke(['status', '--json']);
    expect(status.code).toBe(EXIT_CODE.OK);
    const statusJson = JSON.parse(status.stdout);
    expect(statusJson.ok).toBe(true);
    expect(statusJson.baseUrl).toBe('https://api.vexon.ai.vn/v1');

    const models = await invoke(['models', '--json']);
    expect(models.code).toBe(EXIT_CODE.OK);
    expect(JSON.parse(models.stdout).modelCount).toBe(2);

    const balanceJson = await invoke(['balance', '--json']);
    expect(balanceJson.code).toBe(EXIT_CODE.OK);
    const parsedBalance = JSON.parse(balanceJson.stdout);
    expect(parsedBalance.ok).toBe(true);
    expect(parsedBalance.balance).toBe(18.42);
    expect(parsedBalance.baseUrl).toBe('https://api.vexon.ai.vn/v1');

    const balanceText = await invoke(['balance']);
    expect(balanceText.code).toBe(EXIT_CODE.OK);
    expect(balanceText.stdout).toContain('$18.42');
    expect(balanceText.stdout).toContain('Recent Transactions');

    const doctor = await invoke(['doctor', '--offline', '--json']);
    expect(doctor.code).toBe(EXIT_CODE.OK);
    const doctorJson = JSON.parse(doctor.stdout);
    expect(doctorJson.ok).toBe(true);
    expect(doctorJson.baseUrl).toBe('https://api.vexon.ai.vn/v1');

    const logout = await invoke(['logout', '--json']);
    expect(logout.code).toBe(EXIT_CODE.OK);
    const doctorAfter = await invoke(['doctor', '--offline', '--json']);
    expect(doctorAfter.code).toBe(EXIT_CODE.ERROR);
  });

  test('startup repairs legacy vexonshop.shop/v1 config and missing apiKey in models.json', async () => {
    const { vexonHome, invoke } = makeSandbox();
    const agentDir = path.join(vexonHome, 'agent');
    fs.mkdirSync(agentDir, { recursive: true });
    fs.writeFileSync(
      path.join(vexonHome, 'config.json'),
      JSON.stringify({ email: 'dev@vexon.ai.vn', baseUrl: 'https://vexonshop.shop/v1', apiKey: 'sk-vexon-codex-9' }),
      'utf8',
    );
    fs.writeFileSync(
      path.join(agentDir, 'models.json'),
      JSON.stringify({
        providers: {
          'vexon-codex': {
            name: 'Vexon Codex',
            baseUrl: 'https://vexonshop.shop/v1',
            api: 'openai-completions',
            models: [{ id: 'gpt-5', name: 'GPT-5' }],
          },
        },
      }),
      'utf8',
    );
    fs.writeFileSync(
      path.join(agentDir, 'auth.json'),
      JSON.stringify({ 'vexon-codex': { type: 'api_key', key: 'sk-vexon-codex-9' } }),
      'utf8',
    );

    const status = await invoke(['status', '--json']);
    expect(status.code).toBe(EXIT_CODE.OK);
    const statusJson = JSON.parse(status.stdout);
    expect(statusJson.baseUrl).toBe('https://api.vexon.ai.vn/v1');
    const repairedModels = JSON.parse(fs.readFileSync(path.join(agentDir, 'models.json'), 'utf8'));
    expect(repairedModels.providers['vexon-codex'].baseUrl).toBe('https://api.vexon.ai.vn/v1');
    expect(repairedModels.providers['vexon-codex'].apiKey).toBe('sk-vexon-codex-9');
  });

  test('bare vexon on TTY triggers auto-login when signed out and boots engine with Vexon extension', async () => {
    const { invoke } = makeSandbox();
    let loggedIn = 0;
    let captured: RunEngineInput | null = null;

    const res = await invoke(['-p', 'hello'], {
      isTty: true,
      promptLogin: async () => {
        loggedIn += 1;
        return true;
      },
      runEngine: async (input) => {
        captured = input;
      },
    });

    expect(res.code).toBe(EXIT_CODE.OK);
    expect(loggedIn).toBe(1);
    expect(captured).not.toBeNull();
    if (captured !== null) {
      const capturedArgs: RunEngineInput = captured;
      expect(capturedArgs.args).toEqual(['-p', 'hello']);
      expect(capturedArgs.extensionFactories.length).toBe(1);
    }
  });

  test('--help prints Vexon help and --help-all forwards --help to the engine', async () => {
    const { invoke } = makeSandbox();
    const help = await invoke(['--help']);
    expect(help.code).toBe(EXIT_CODE.OK);
    expect(help.stdout).toContain('vexon-cli');
    expect(help.stdout).toContain('/vexon-login');

    let forwardedArgs: string[] = [];
    const helpAll = await invoke(['--help-all'], {
      runEngine: async (input) => { forwardedArgs = input.args; },
    });
    expect(helpAll.code).toBe(EXIT_CODE.OK);
    expect(forwardedArgs).toEqual(['--help']);
  });

  test('keys, setup codex via MCP, download desktop, and extension LLM tools work end-to-end', async () => {
    const { homeDir, vexonHome, invoke } = makeSandbox();
    const login = await invoke(['login', '--email', 'dev@vexon.ai.vn', '--code', '123456', '--json']);
    expect(login.code).toBe(EXIT_CODE.OK);

    const keysRes = await invoke(['keys', '--query', '6.3 astra', '--json']);
    expect(keysRes.code).toBe(EXIT_CODE.OK);
    const keysJson = JSON.parse(keysRes.stdout);
    expect(keysJson.source).toBe('mcp');
    expect(keysJson.profile.role).toBe('user');
    expect(keysJson.bestMatchId).toBe('key_astra_63');

    const setupList = await invoke(['setup', 'list', '--json']);
    expect(setupList.code).toBe(EXIT_CODE.OK);
    expect(JSON.parse(setupList.stdout).clients.map((c: { id: string }) => c.id)).toContain('codex');

    const setupCodex = await invoke(['setup', 'codex', '6.3 astra tôi vừa mua', '--json']);
    expect(setupCodex.code).toBe(EXIT_CODE.OK);
    expect(setupCodex.stdout).not.toContain('sk-vexon-astra-live-6363');
    const setupJson = JSON.parse(setupCodex.stdout);
    expect(setupJson.ok).toBe(true);
    expect(setupJson.selectedKey.id).toBe('key_astra_63');

    const codexToml = fs.readFileSync(path.join(homeDir, '.codex', 'config.toml'), 'utf8');
    expect(codexToml).toContain('base_url = "https://api.vexon.ai.vn/v1"');
    const codexAuth = JSON.parse(fs.readFileSync(path.join(homeDir, '.codex', 'auth.json'), 'utf8'));
    expect(codexAuth.OPENAI_API_KEY).toBe('sk-vexon-astra-live-6363');

    const downloadDir = path.join(homeDir, 'custom-downloads');
    const dl = await invoke(['download', '--os', 'windows', '--arch', 'x64', '--dir', downloadDir, '--json']);
    expect(dl.code).toBe(EXIT_CODE.OK);
    const dlJson = JSON.parse(dl.stdout);
    expect(dlJson.ok).toBe(true);
    expect(dlJson.release.version).toBe('1.4.2');
    expect(fs.existsSync(path.join(downloadDir, 'Vexon-1.4.2.exe'))).toBe(true);

    const registeredTools = new Map<string, ToolDefinition>();
    const fakePi: Pick<ExtensionAPI, 'registerTool' | 'registerCommand' | 'registerShortcut' | 'on'> = {
      registerTool: (tool: ToolDefinition) => { registeredTools.set(tool.name, tool); },
      registerCommand: () => undefined,
      registerShortcut: () => undefined,
      on: () => undefined,
    };

    const ext = createVexonExtension({
      paths: resolveVexonPaths({ VEXON_HOME: vexonHome }, homeDir),
    });
    // SAFETY: createVexonExtension only invokes registerTool/registerCommand/registerShortcut/on during registration
    await ext(fakePi as ExtensionAPI);
    expect([...registeredTools.keys()]).toEqual([
      'vexon_account_keys',
      'vexon_setup_client',
      'vexon_download_desktop',
    ]);
  });

  test('vexon config, positional android download check, and doctor report MCP & client status', async () => {
    const { homeDir, vexonHome, invoke } = makeSandbox();
    const login = await invoke(['login', '--email', 'dev@vexon.ai.vn', '--code', '123456', '--json']);
    expect(login.code).toBe(EXIT_CODE.OK);

    const setLang = await invoke(['config', 'set-lang', 'en', '--json']);
    expect(setLang.code).toBe(EXIT_CODE.OK);
    expect(JSON.parse(setLang.stdout)).toEqual({ ok: true, lang: 'en' });

    const setBase = await invoke(['config', 'set-base-url', 'https://api.vexonshop.shop/v1', '--json']);
    expect(setBase.code).toBe(EXIT_CODE.OK);
    expect(JSON.parse(setBase.stdout)).toEqual({ ok: true, baseUrl: 'https://api.vexon.ai.vn/v1' });

    const setMcp = await invoke(['config', 'set-mcp-url', 'https://api.vexonshop.shop/mcp', '--json']);
    expect(setMcp.code).toBe(EXIT_CODE.OK);
    expect(JSON.parse(setMcp.stdout)).toEqual({ ok: true, mcpUrl: 'https://api.vexon.ai.vn/mcp' });

    const shown = await invoke(['config', 'show', '--json']);
    expect(shown.code).toBe(EXIT_CODE.OK);
    const shownJson = JSON.parse(shown.stdout);
    expect(shownJson.baseUrl).toBe('https://api.vexon.ai.vn/v1');
    expect(shownJson.mcpUrl).toBe('https://api.vexon.ai.vn/mcp');
    expect(shownJson.dashboardUrl).toBe('https://vexon.ai.vn');
    expect(shownJson.lang).toBe('en');
    expect(shown.stdout).not.toContain('sk-vexon-codex-9');

    const dlAndroid = await invoke(['download', 'android', '--check', '--json']);
    expect(dlAndroid.code).toBe(EXIT_CODE.OK);
    const dlAndroidJson = JSON.parse(dlAndroid.stdout);
    expect(dlAndroidJson.checkOnly).toBe(true);
    expect(dlAndroidJson.release.platform).toBe('android');
    expect(dlAndroidJson.release.asset.name).toBe('Vexon-1.4.2-android.apk');

    const codexDir = path.join(homeDir, '.codex');
    fs.mkdirSync(codexDir, { recursive: true });
    fs.writeFileSync(path.join(codexDir, 'config.toml'), 'base_url = "https://api.vexonshop.shop/v1"\n', 'utf8');

    const doctor = await invoke(['doctor', '--json']);
    expect(doctor.code).toBe(EXIT_CODE.OK);
    const doctorJson = JSON.parse(doctor.stdout);
    expect(doctorJson.mcp.reachable).toBe(true);
    const codexClient = doctorJson.clients.find((c: { id: string }) => c.id === 'codex');
    expect(codexClient.usesLegacyDomain).toBe(true);
    expect(doctor.stdout).not.toContain('sk-vexon-codex-9');
    expect(fs.existsSync(path.join(vexonHome, 'config.json'))).toBe(true);
  });
});
