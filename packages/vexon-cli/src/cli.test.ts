import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FetchFn } from './api.js';
import { EXIT_CODE } from './constants.js';
import { runCli, type RunEngineInput } from './index.js';

const tempDirs: string[] = [];

function makeSandbox() {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vexon-cli-e2e-'));
  tempDirs.push(homeDir);
  const vexonHome = path.join(homeDir, '.vexon');
  const fetchImpl: FetchFn = async (url) => {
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

    const login = await invoke(['login', '--email', 'dev@vexonshop.shop', '--code', '123456', '--json']);
    expect(login.code).toBe(EXIT_CODE.OK);
    const loginJson = JSON.parse(login.stdout);
    expect(loginJson.ok).toBe(true);
    expect(loginJson.baseUrl).toBe('https://api.vexonshop.shop/v1');
    expect(loginJson.providerCount).toBe(2);
    expect(loginJson.modelCount).toBe(2);
    const modelsJson = JSON.parse(fs.readFileSync(path.join(vexonHome, 'agent', 'models.json'), 'utf8'));
    expect(modelsJson.providers['vexon-codex'].baseUrl).toBe('https://api.vexonshop.shop/v1');
    expect(modelsJson.providers['vexon-codex'].apiKey).toBe('sk-vexon-codex-9');
    expect(fs.existsSync(path.join(vexonHome, 'agent', 'auth.json'))).toBe(true);

    const status = await invoke(['status', '--json']);
    expect(status.code).toBe(EXIT_CODE.OK);
    const statusJson = JSON.parse(status.stdout);
    expect(statusJson.ok).toBe(true);
    expect(statusJson.baseUrl).toBe('https://api.vexonshop.shop/v1');

    const models = await invoke(['models', '--json']);
    expect(models.code).toBe(EXIT_CODE.OK);
    expect(JSON.parse(models.stdout).modelCount).toBe(2);

    const balanceJson = await invoke(['balance', '--json']);
    expect(balanceJson.code).toBe(EXIT_CODE.OK);
    const parsedBalance = JSON.parse(balanceJson.stdout);
    expect(parsedBalance.ok).toBe(true);
    expect(parsedBalance.balance).toBe(18.42);
    expect(parsedBalance.baseUrl).toBe('https://api.vexonshop.shop/v1');

    const balanceText = await invoke(['balance']);
    expect(balanceText.code).toBe(EXIT_CODE.OK);
    expect(balanceText.stdout).toContain('$18.42');
    expect(balanceText.stdout).toContain('Recent Transactions');

    const doctor = await invoke(['doctor', '--offline', '--json']);
    expect(doctor.code).toBe(EXIT_CODE.OK);
    const doctorJson = JSON.parse(doctor.stdout);
    expect(doctorJson.ok).toBe(true);
    expect(doctorJson.baseUrl).toBe('https://api.vexonshop.shop/v1');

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
      JSON.stringify({ email: 'dev@vexonshop.shop', baseUrl: 'https://vexonshop.shop/v1', apiKey: 'sk-vexon-codex-9' }),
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
    expect(statusJson.baseUrl).toBe('https://api.vexonshop.shop/v1');
    const repairedModels = JSON.parse(fs.readFileSync(path.join(agentDir, 'models.json'), 'utf8'));
    expect(repairedModels.providers['vexon-codex'].baseUrl).toBe('https://api.vexonshop.shop/v1');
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
});
