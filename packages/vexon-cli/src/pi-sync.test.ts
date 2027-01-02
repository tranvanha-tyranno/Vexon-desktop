import { AuthStorage, ModelRegistry } from '@mariozechner/pi-coding-agent';
import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveVexonPaths } from './paths.js';
import {
  clearVexonFromPiAgentDir,
  readSyncedVexonSummary,
  repairVexonAgentFiles,
  syncVexonToPiAgentDir,
  VEXON_ENABLED_MODELS_PATTERN,
} from './pi-sync.js';

const tempDirs: string[] = [];

function makeTempPaths() {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vexon-cli-pisync-'));
  tempDirs.push(homeDir);
  return resolveVexonPaths({}, homeDir);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('pi-sync', () => {
  test('writes models.json, auth.json, settings.json and preserves non-Vexon entries', async () => {
    const paths = makeTempPaths();
    fs.mkdirSync(paths.agentDir, { recursive: true });
    fs.writeFileSync(
      paths.modelsFile,
      JSON.stringify({ providers: { ollama: { baseUrl: 'http://localhost:11434/v1', models: [] } } }),
      'utf8',
    );
    fs.writeFileSync(
      paths.authFile,
      JSON.stringify({ ollama: { type: 'api_key', key: 'local' } }),
      'utf8',
    );

    const sync = syncVexonToPiAgentDir(paths, [
      {
        providerId: 'vexon-anthropic',
        name: 'Vexon Anthropic',
        group: 'anthropic',
        baseUrl: 'https://api.vexon.ai.vn/v1',
        apiKey: 'sk-vexon-anth-1',
        models: [{ id: 'claude-sonnet', name: 'Claude Sonnet', inputPrice: 3, outputPrice: 15, cacheRead: 0.3, cacheWrite: 3.75 }],
      },
      {
        providerId: 'vexon-codex',
        name: 'Vexon Codex',
        group: 'codex',
        baseUrl: 'https://vexonshop.shop/v1',
        apiKey: 'sk-vexon-codex-1',
        models: [{ id: 'gpt-5', name: 'GPT-5', contextLength: 400000 }],
      },
    ]);

    expect(sync.providerCount).toBe(2);
    expect(sync.modelCount).toBe(2);
    expect(sync.defaultProvider).toBe('vexon-codex');
    expect(sync.defaultModel).toBe('gpt-5');

    const models = JSON.parse(fs.readFileSync(paths.modelsFile, 'utf8'));
    expect(models.providers.ollama).toBeDefined();
    expect(models.providers['vexon-codex'].baseUrl).toBe('https://api.vexon.ai.vn/v1');
    expect(models.providers['vexon-codex'].apiKey).toBe('sk-vexon-codex-1');
    expect(models.providers['vexon-codex'].api).toBe('openai-completions');
    expect(models.providers['vexon-codex'].models[0].contextWindow).toBe(400000);
    expect(models.providers['vexon-anthropic'].models[0].cost).toEqual({
      input: 3,
      output: 15,
      cacheRead: 0.3,
      cacheWrite: 3.75,
    });

    const auth = JSON.parse(fs.readFileSync(paths.authFile, 'utf8'));
    expect(auth.ollama.key).toBe('local');
    expect(auth['vexon-codex']).toEqual({ type: 'api_key', key: 'sk-vexon-codex-1' });

    const settings = JSON.parse(fs.readFileSync(paths.settingsFile, 'utf8'));
    expect(settings.enabledModels).toEqual([VEXON_ENABLED_MODELS_PATTERN]);
    expect(settings.quietStartup).toBe(true);

    const authStorage = AuthStorage.create(paths.authFile);
    const registry = ModelRegistry.create(authStorage, paths.modelsFile);
    expect(registry.getError()).toBeUndefined();
    const codexModel = registry.find('vexon-codex', 'gpt-5');
    expect(codexModel?.baseUrl).toBe('https://api.vexon.ai.vn/v1');
    expect(codexModel).toBeDefined();
    if (codexModel) {
      expect(await registry.getApiKeyAndHeaders(codexModel)).toEqual({
        ok: true,
        apiKey: 'sk-vexon-codex-1',
        headers: undefined,
      });
    }
    const available = registry.getAvailable();
    expect(available.some((m) => m.provider === 'vexon-codex' && m.id === 'gpt-5')).toBe(true);
    expect(available.some((m) => m.provider === 'vexon-anthropic' && m.id === 'claude-sonnet')).toBe(true);

    const summary = readSyncedVexonSummary(paths);
    expect(summary.providerCount).toBe(2);
    expect(summary.modelCount).toBe(2);
    expect(summary.defaultProvider).toBe('vexon-codex');

    const removed = clearVexonFromPiAgentDir(paths);
    expect(removed).toBe(4);
    const afterModels = JSON.parse(fs.readFileSync(paths.modelsFile, 'utf8'));
    expect(afterModels.providers.ollama).toBeDefined();
    expect(afterModels.providers['vexon-codex']).toBeUndefined();
    const afterSettings = JSON.parse(fs.readFileSync(paths.settingsFile, 'utf8'));
    expect(afterSettings.defaultProvider).toBeUndefined();
    expect(afterSettings.enabledModels).toBeUndefined();
  });

  test('repairVexonAgentFiles migrates legacy gateway URLs and backfills missing apiKey', async () => {
    const paths = makeTempPaths();
    fs.mkdirSync(paths.agentDir, { recursive: true });
    fs.writeFileSync(
      paths.configFile,
      JSON.stringify({
        email: 'dev@vexon.ai.vn',
        baseUrl: 'https://vexonshop.shop/v1',
        mcpUrl: 'https://api.vexonshop.shop/mcp',
        keys: { codex: 'sk-vexon-codex-legacy' },
        apiKey: 'sk-vexon-codex-legacy',
      }),
      'utf8',
    );
    fs.writeFileSync(
      paths.modelsFile,
      JSON.stringify({
        providers: {
          'vexon-codex': {
            name: 'Vexon Codex',
            baseUrl: 'https://vexonshop.shop/v1',
            api: 'openai-completions',
            models: [{ id: 'gpt-5', name: 'GPT-5', contextWindow: 1000000, maxTokens: 32768 }],
          },
          vexon: {
            name: 'Vexon',
            baseUrl: 'https://vexon.luminostech.tech/v1',
            api: 'openai-completions',
            models: [{ id: 'gpt-5-mini', name: 'GPT-5 Mini', contextWindow: 1000000, maxTokens: 32768 }],
          },
        },
      }),
      'utf8',
    );
    fs.writeFileSync(
      paths.authFile,
      JSON.stringify({
        'vexon-codex': { type: 'api_key', key: 'sk-vexon-codex-legacy' },
      }),
      'utf8',
    );
    fs.writeFileSync(
      paths.settingsFile,
      JSON.stringify({ defaultProvider: 'vexon-codex', defaultModel: 'missing-model' }),
      'utf8',
    );

    expect(repairVexonAgentFiles(paths)).toBe(true);

    const config = JSON.parse(fs.readFileSync(paths.configFile, 'utf8'));
    expect(config.baseUrl).toBe('https://api.vexon.ai.vn/v1');
    expect(config.mcpUrl).toBe('https://api.vexon.ai.vn/mcp');

    const models = JSON.parse(fs.readFileSync(paths.modelsFile, 'utf8'));
    expect(models.providers['vexon-codex'].baseUrl).toBe('https://api.vexon.ai.vn/v1');
    expect(models.providers['vexon-codex'].apiKey).toBe('sk-vexon-codex-legacy');
    expect(models.providers.vexon.baseUrl).toBe('https://api.vexon.ai.vn/v1');
    expect(models.providers.vexon.apiKey).toBe('sk-vexon-codex-legacy');

    const settings = JSON.parse(fs.readFileSync(paths.settingsFile, 'utf8'));
    expect(settings.enabledModels).toEqual([VEXON_ENABLED_MODELS_PATTERN]);
    expect(settings.defaultProvider).toBe('vexon-codex');
    expect(settings.defaultModel).toBe('gpt-5');

    const authStorage = AuthStorage.create(paths.authFile);
    const registry = ModelRegistry.create(authStorage, paths.modelsFile);
    expect(registry.getError()).toBeUndefined();
    const available = registry.getAvailable();
    expect(available.map((m) => `${m.provider}/${m.id}`).sort()).toContain('vexon-codex/gpt-5');
    expect(available.map((m) => `${m.provider}/${m.id}`).sort()).toContain('vexon/gpt-5-mini');

    expect(repairVexonAgentFiles(paths)).toBe(false);
  });
});
