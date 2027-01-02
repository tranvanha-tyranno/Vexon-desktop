import { z } from 'zod';
import type { SyncedVexonProvider } from './api.js';
import { canonicalizeGatewayBaseUrl, canonicalizeMcpUrl, readConfig, writeConfig } from './config.js';
import { VEXON_DEFAULT_BASE_URL, VEXON_DEFAULT_CONTEXT_WINDOW, VEXON_DEFAULT_MAX_TOKENS } from './constants.js';
import { readTextIfExists, writeFileAtomic } from './fs-utils.js';
import type { VexonPaths } from './paths.js';

export const VEXON_ENABLED_MODELS_PATTERN = 'vexon*/**';

const AuthApiKeyEntrySchema = z.object({
  type: z.string(),
  key: z.string().min(1),
});

const JsonRecordSchema = z.record(z.string(), z.json());

const PiModelsFileSchema = z.object({
  providers: z.record(z.string(), z.json()),
});

const PiProviderEntrySchema = z.object({
  name: z.string().optional(),
  baseUrl: z.string().optional(),
  models: z.array(z.object({
    id: z.string(),
    name: z.string().optional(),
    contextWindow: z.number().optional(),
    maxTokens: z.number().optional(),
    cost: z.object({
      input: z.number().optional(),
      output: z.number().optional(),
      cacheRead: z.number().optional(),
      cacheWrite: z.number().optional(),
    }).optional(),
  })).optional(),
});

const PREFERRED_DEFAULT_PROVIDERS: readonly string[] = [
  'vexon-codex',
  'vexon-anthropic',
  'vexon-deepseek',
  'vexon-gemini',
  'vexon',
];

export function isVexonProviderId(providerId: string): boolean {
  return providerId === 'vexon' || providerId.startsWith('vexon-');
}

function readJsonRecord(filePath: string) {
  const raw = readTextIfExists(filePath);
  if (!raw) return {};
  try {
    const parsed = JsonRecordSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

function readExistingProviders(modelsFile: string) {
  const raw = readTextIfExists(modelsFile);
  if (!raw) return {};
  try {
    const parsed = PiModelsFileSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data.providers : {};
  } catch {
    return {};
  }
}

export interface SyncResult {
  providerCount: number;
  modelCount: number;
  defaultProvider: string | undefined;
  defaultModel: string | undefined;
}

export function syncVexonToPiAgentDir(
  paths: VexonPaths,
  providers: readonly SyncedVexonProvider[],
): SyncResult {
  const existingProviders = readExistingProviders(paths.modelsFile);
  const nextProviders = new Map<string, z.infer<typeof z.json>>();
  for (const [id, entry] of Object.entries(existingProviders)) {
    if (!isVexonProviderId(id)) {
      nextProviders.set(id, entry);
    }
  }

  const existingAuth = readJsonRecord(paths.authFile);
  const nextAuth = new Map<string, z.infer<typeof z.json>>();
  for (const [id, entry] of Object.entries(existingAuth)) {
    if (!isVexonProviderId(id)) {
      nextAuth.set(id, entry);
    }
  }

  let modelCount = 0;
  for (const provider of providers) {
    const models = provider.models.map((model) => ({
      id: model.id,
      name: model.name,
      reasoning: model.reasoning ?? false,
      input: model.supportsImage ? ['text', 'image'] : ['text'],
      cost: {
        input: model.inputPrice ?? 0,
        output: model.outputPrice ?? 0,
        cacheRead: model.cacheRead ?? 0,
        cacheWrite: model.cacheWrite ?? 0,
      },
      contextWindow: model.contextLength ?? VEXON_DEFAULT_CONTEXT_WINDOW,
      maxTokens: model.maxTokens ?? VEXON_DEFAULT_MAX_TOKENS,
    }));
    modelCount += models.length;

    nextProviders.set(provider.providerId, {
      name: provider.name,
      baseUrl: canonicalizeGatewayBaseUrl(provider.baseUrl),
      apiKey: provider.apiKey,
      api: 'openai-completions',
      models,
    });
    nextAuth.set(provider.providerId, {
      type: 'api_key',
      key: provider.apiKey,
    });
  }

  writeFileAtomic(
    paths.modelsFile,
    `${JSON.stringify({ providers: Object.fromEntries(nextProviders) }, null, 2)}\n`,
    0o600,
  );
  writeFileAtomic(
    paths.authFile,
    `${JSON.stringify(Object.fromEntries(nextAuth), null, 2)}\n`,
    0o600,
  );

  const settings = readJsonRecord(paths.settingsFile);
  const currentDefaultProvider = z.string().safeParse(settings.defaultProvider);
  const currentDefaultModel = z.string().safeParse(settings.defaultModel);

  const existingDefaultValid = currentDefaultProvider.success
    && currentDefaultModel.success
    && providers.some((p) => p.providerId === currentDefaultProvider.data && p.models.some((m) => m.id === currentDefaultModel.data));

  let defaultProvider = existingDefaultValid && currentDefaultProvider.success ? currentDefaultProvider.data : undefined;
  let defaultModel = existingDefaultValid && currentDefaultModel.success ? currentDefaultModel.data : undefined;

  if (!defaultProvider || !defaultModel) {
    const chosen = PREFERRED_DEFAULT_PROVIDERS
      .map((id) => providers.find((p) => p.providerId === id && p.models.length > 0))
      .find((entry) => entry !== undefined)
      ?? providers.find((p) => p.models.length > 0);
    if (chosen && chosen.models[0]) {
      defaultProvider = chosen.providerId;
      defaultModel = chosen.models[0].id;
    }
  }

  const nextSettings = new Map(Object.entries(settings));
  if (defaultProvider && defaultModel) {
    nextSettings.set('defaultProvider', defaultProvider);
    nextSettings.set('defaultModel', defaultModel);
  }
  if (providers.length > 0 && modelCount > 0) {
    nextSettings.set('enabledModels', [VEXON_ENABLED_MODELS_PATTERN]);
    if (settings.quietStartup === undefined) {
      nextSettings.set('quietStartup', true);
    }
  }
  writeFileAtomic(
    paths.settingsFile,
    `${JSON.stringify(Object.fromEntries(nextSettings), null, 2)}\n`,
    0o600,
  );

  return {
    providerCount: providers.length,
    modelCount,
    defaultProvider,
    defaultModel,
  };
}

export function clearVexonFromPiAgentDir(paths: VexonPaths): number {
  let removed = 0;

  const existingProviders = readExistingProviders(paths.modelsFile);
  const keptProviders = new Map<string, z.infer<typeof z.json>>();
  for (const [id, entry] of Object.entries(existingProviders)) {
    if (isVexonProviderId(id)) removed += 1;
    else keptProviders.set(id, entry);
  }
  if (readTextIfExists(paths.modelsFile) !== null) {
    writeFileAtomic(
      paths.modelsFile,
      `${JSON.stringify({ providers: Object.fromEntries(keptProviders) }, null, 2)}\n`,
      0o600,
    );
  }

  const existingAuth = readJsonRecord(paths.authFile);
  const keptAuth = new Map<string, z.infer<typeof z.json>>();
  for (const [id, entry] of Object.entries(existingAuth)) {
    if (isVexonProviderId(id)) removed += 1;
    else keptAuth.set(id, entry);
  }
  if (readTextIfExists(paths.authFile) !== null) {
    writeFileAtomic(
      paths.authFile,
      `${JSON.stringify(Object.fromEntries(keptAuth), null, 2)}\n`,
      0o600,
    );
  }

  const settings = readJsonRecord(paths.settingsFile);
  const defaultProvider = z.string().safeParse(settings.defaultProvider);
  const enabledModels = z.array(z.string()).safeParse(settings.enabledModels);
  const shouldClearEnabledModels = enabledModels.success
    && enabledModels.data.length === 1
    && enabledModels.data[0] === VEXON_ENABLED_MODELS_PATTERN;
  const shouldClearDefault = defaultProvider.success && isVexonProviderId(defaultProvider.data);
  if (shouldClearDefault || shouldClearEnabledModels) {
    const nextSettings = new Map(Object.entries(settings));
    if (shouldClearDefault) {
      nextSettings.delete('defaultProvider');
      nextSettings.delete('defaultModel');
    }
    if (shouldClearEnabledModels) {
      nextSettings.delete('enabledModels');
    }
    writeFileAtomic(
      paths.settingsFile,
      `${JSON.stringify(Object.fromEntries(nextSettings), null, 2)}\n`,
      0o600,
    );
  }

  return removed;
}

function isPlainJsonObject(value: z.infer<typeof z.json> | undefined): value is Record<string, z.infer<typeof z.json>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function resolveRepairApiKey(
  providerId: string,
  auth: Record<string, z.infer<typeof z.json>>,
  config: ReturnType<typeof readConfig>,
): string | undefined {
  const authEntry = AuthApiKeyEntrySchema.safeParse(auth[providerId]);
  if (authEntry.success && authEntry.data.type === 'api_key' && authEntry.data.key.trim().length > 0) {
    return authEntry.data.key.trim();
  }
  if (config.keys) {
    const slug = providerId === 'vexon' ? '' : providerId.slice('vexon-'.length).toLowerCase();
    for (const [group, key] of Object.entries(config.keys)) {
      const normGroup = group.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      if (slug && normGroup === slug && key.trim().length > 0) {
        return key.trim();
      }
    }
  }
  if (config.apiKey && config.apiKey.trim().length > 0) {
    return config.apiKey.trim();
  }
  return undefined;
}

export function repairVexonAgentFiles(paths: VexonPaths): boolean {
  let repaired = false;

  const config = readConfig(paths);
  const configPatch: Partial<typeof config> = {};
  if (config.baseUrl) {
    const canonical = canonicalizeGatewayBaseUrl(config.baseUrl);
    if (canonical && canonical !== config.baseUrl) {
      configPatch.baseUrl = canonical;
    }
  }
  if (config.mcpUrl) {
    const canonicalMcp = canonicalizeMcpUrl(config.mcpUrl);
    if (canonicalMcp && canonicalMcp !== config.mcpUrl) {
      configPatch.mcpUrl = canonicalMcp;
    }
  }
  if (Object.keys(configPatch).length > 0) {
    writeConfig(paths, configPatch);
    repaired = true;
  }

  const existingProviders = readExistingProviders(paths.modelsFile);
  const existingAuth = readJsonRecord(paths.authFile);
  const nextProviders = new Map<string, z.infer<typeof z.json>>();
  let modelsChanged = false;
  const availableVexon: { providerId: string; modelIds: string[] }[] = [];

  for (const [id, rawEntry] of Object.entries(existingProviders)) {
    if (!isVexonProviderId(id) || !isPlainJsonObject(rawEntry)) {
      nextProviders.set(id, rawEntry);
      continue;
    }
    const nextEntry: Record<string, z.infer<typeof z.json>> = { ...rawEntry };
    const currentBaseUrl = typeof nextEntry.baseUrl === 'string' ? nextEntry.baseUrl : '';
    const canonicalBaseUrl = currentBaseUrl ? canonicalizeGatewayBaseUrl(currentBaseUrl) : VEXON_DEFAULT_BASE_URL;
    if (!currentBaseUrl || canonicalBaseUrl !== currentBaseUrl) {
      nextEntry.baseUrl = canonicalBaseUrl;
      modelsChanged = true;
    }

    const currentApiKey = typeof nextEntry.apiKey === 'string' ? nextEntry.apiKey.trim() : '';
    if (!currentApiKey) {
      const recoveredKey = resolveRepairApiKey(id, existingAuth, config);
      if (recoveredKey) {
        nextEntry.apiKey = recoveredKey;
        modelsChanged = true;
      }
    }

    const parsedEntry = PiProviderEntrySchema.safeParse(nextEntry);
    const modelIds = parsedEntry.success ? (parsedEntry.data.models ?? []).map((m) => m.id) : [];
    if (modelIds.length > 0) {
      availableVexon.push({ providerId: id, modelIds });
    }
    nextProviders.set(id, nextEntry);
  }

  if (modelsChanged) {
    writeFileAtomic(
      paths.modelsFile,
      `${JSON.stringify({ providers: Object.fromEntries(nextProviders) }, null, 2)}\n`,
      0o600,
    );
    repaired = true;
  }

  if (availableVexon.length > 0) {
    const settings = readJsonRecord(paths.settingsFile);
    const nextSettings = new Map(Object.entries(settings));
    let settingsChanged = false;

    const currentEnabled = settings.enabledModels;
    if (!Array.isArray(currentEnabled) || currentEnabled.length === 0) {
      nextSettings.set('enabledModels', [VEXON_ENABLED_MODELS_PATTERN]);
      settingsChanged = true;
    }
    if (settings.quietStartup === undefined) {
      nextSettings.set('quietStartup', true);
      settingsChanged = true;
    }

    const curProv = z.string().safeParse(settings.defaultProvider);
    const curModel = z.string().safeParse(settings.defaultModel);
    const defaultValid = curProv.success
      && curModel.success
      && availableVexon.some((p) => p.providerId === curProv.data && p.modelIds.includes(curModel.data));
    if (!defaultValid) {
      const chosen = PREFERRED_DEFAULT_PROVIDERS
        .map((id) => availableVexon.find((p) => p.providerId === id))
        .find((entry) => entry !== undefined)
        ?? availableVexon[0];
      if (chosen && chosen.modelIds[0]) {
        nextSettings.set('defaultProvider', chosen.providerId);
        nextSettings.set('defaultModel', chosen.modelIds[0]);
        settingsChanged = true;
      }
    }

    if (settingsChanged) {
      writeFileAtomic(
        paths.settingsFile,
        `${JSON.stringify(Object.fromEntries(nextSettings), null, 2)}\n`,
        0o600,
      );
      repaired = true;
    }
  }

  return repaired;
}

export interface SyncedModelSummaryItem {
  id: string;
  name: string;
  contextWindow?: number;
  inputPrice?: number;
  outputPrice?: number;
}

export interface SyncedProviderSummaryItem {
  id: string;
  name: string;
  baseUrl: string;
  modelCount: number;
  models: SyncedModelSummaryItem[];
}

export interface SyncedVexonSummary {
  providerCount: number;
  modelCount: number;
  providers: SyncedProviderSummaryItem[];
  defaultProvider: string | undefined;
  defaultModel: string | undefined;
}

export function readSyncedVexonSummary(paths: VexonPaths): SyncedVexonSummary {
  const existingProviders = readExistingProviders(paths.modelsFile);
  const providers: SyncedProviderSummaryItem[] = [];
  let modelCount = 0;

  for (const [id, rawEntry] of Object.entries(existingProviders)) {
    if (!isVexonProviderId(id)) continue;
    const parsed = PiProviderEntrySchema.safeParse(rawEntry);
    if (!parsed.success) continue;
    const models: SyncedModelSummaryItem[] = (parsed.data.models ?? []).map((m) => {
      const item: SyncedModelSummaryItem = { id: m.id, name: m.name ?? m.id };
      if (m.contextWindow !== undefined) item.contextWindow = m.contextWindow;
      if (m.cost?.input !== undefined) item.inputPrice = m.cost.input;
      if (m.cost?.output !== undefined) item.outputPrice = m.cost.output;
      return item;
    });
    modelCount += models.length;
    providers.push({
      id,
      name: parsed.data.name ?? id,
      baseUrl: parsed.data.baseUrl ?? '',
      modelCount: models.length,
      models,
    });
  }

  const settings = readJsonRecord(paths.settingsFile);
  const defaultProvider = z.string().safeParse(settings.defaultProvider);
  const defaultModel = z.string().safeParse(settings.defaultModel);

  return {
    providerCount: providers.length,
    modelCount,
    providers,
    defaultProvider: defaultProvider.success ? defaultProvider.data : undefined,
    defaultModel: defaultModel.success ? defaultModel.data : undefined,
  };
}
