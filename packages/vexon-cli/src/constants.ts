import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const PackageManifestSchema = z.object({
  name: z.string(),
  version: z.string(),
});

function readCliVersion(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 5; depth += 1) {
    const candidate = path.join(dir, 'package.json');
    if (fs.existsSync(candidate)) {
      try {
        const parsed = PackageManifestSchema.safeParse(JSON.parse(fs.readFileSync(candidate, 'utf8')));
        if (parsed.success && parsed.data.name === 'vexon-cli') {
          return parsed.data.version;
        }
      } catch {
        break;
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return '1.4.0';
}

export const CLI_VERSION = readCliVersion();

export const VEXON_DEFAULT_BASE_URL = 'https://api.vexon.ai.vn/v1';

export const VEXON_FALLBACK_BASE_URLS: readonly string[] = [];

export const VEXON_GATEWAY_BASE_URLS: readonly string[] = [
  VEXON_DEFAULT_BASE_URL,
  ...VEXON_FALLBACK_BASE_URLS,
];

export const VEXON_LEGACY_BASE_URLS: readonly string[] = [
  'https://api.vexonshop.shop/v1',
  'https://vexonshop.shop/v1',
  'https://vexon.luminostech.tech/v1',
];

export const VEXON_DEFAULT_MCP_URL = 'https://api.vexon.ai.vn/mcp';
export const VEXON_FALLBACK_MCP_URLS: readonly string[] = [];
export const VEXON_LEGACY_MCP_URLS: readonly string[] = [
  'https://api.vexonshop.shop/mcp',
  'https://vexonshop.shop/mcp',
  'https://vexon.luminostech.tech/mcp',
];
export const VEXON_MCP_PROTOCOL_VERSION = '2025-03-26';

export const VEXON_DESKTOP_GITHUB_REPO = 'tranvanha-tyranno/Vexon-desktop';
export const VEXON_DESKTOP_RELEASES_API_URL = `https://api.github.com/repos/${VEXON_DESKTOP_GITHUB_REPO}/releases`;
export const VEXON_DESKTOP_RELEASES_PAGE_URL = `https://github.com/${VEXON_DESKTOP_GITHUB_REPO}/releases`;

export const VEXON_DASHBOARD_URL = 'https://vexon.ai.vn';
export const VEXON_KEYS_URL = 'https://vexon.ai.vn/dashboard/keys';
export const NPM_PACKAGE_NAME = 'vexon-cli';
export const NPM_REGISTRY_URL = 'https://registry.npmjs.org/vexon-cli';

export const VEXON_DEFAULT_CONTEXT_WINDOW = 1_000_000;
export const VEXON_DEFAULT_MAX_TOKENS = 32_768;

export interface VexonProviderPreset {
  providerId: string;
  name: string;
  group: string;
  aliases: readonly string[];
}

export const VEXON_PROVIDER_PRESETS: readonly VexonProviderPreset[] = [
  { providerId: 'vexon-codex', name: 'Vexon Codex', group: 'codex', aliases: ['codex', 'openai'] },
  { providerId: 'vexon-anthropic', name: 'Vexon Anthropic', group: 'anthropic', aliases: ['anthropic', 'claude'] },
  { providerId: 'vexon-deepseek', name: 'Vexon DeepSeek', group: 'deepseek', aliases: ['deepseek'] },
  { providerId: 'vexon-gemini', name: 'Vexon Gemini', group: 'gemini', aliases: ['gemini', 'google'] },
  { providerId: 'vexon-grok', name: 'Vexon Grok', group: 'grok', aliases: ['grok', 'gork', 'xai', 'x-ai'] },
  { providerId: 'vexon-glm', name: 'Vexon GLM', group: 'glm', aliases: ['glm', 'zhipu', 'zhipu-glm', 'zhipuai'] },
  { providerId: 'vexon-kimi', name: 'Vexon Kimi', group: 'kimi', aliases: ['kimi', 'moonshot', 'moonshotai'] },
];

export const EXIT_CODE = {
  OK: 0,
  ERROR: 1,
  CLI_ERROR: 2,
} as const;

export type ExitCode = (typeof EXIT_CODE)[keyof typeof EXIT_CODE];
