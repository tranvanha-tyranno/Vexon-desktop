import type { ExtensionAPI, ExtensionContext, ToolDefinition } from '@mariozechner/pi-coding-agent';
import { z } from 'zod';
import type { FetchFn } from './api.js';
import {
  normalizeClientId,
  setupClientWithVexonKey,
  SUPPORTED_CLIENTS,
  type SetupFileChange,
  type SupportedClientId,
} from './client-setup.js';
import { readConfig } from './config.js';
import {
  downloadLatestVexonDesktop,
  formatBytes,
  type DesktopArch,
  type DesktopPlatform,
} from './desktop-download.js';
import {
  fetchUserAccountViaMcp,
  matchVexonKeys,
  type VexonKeyRecord,
  type VexonUserProfile,
} from './mcp-client.js';
import type { VexonPaths } from './paths.js';

interface AccountKeysToolDetails {
  ok: boolean;
  source?: 'mcp' | 'local';
  mcpReachable?: boolean;
  mcpUrl?: string;
  profile?: VexonUserProfile;
  keyCount?: number;
  bestMatchId?: string;
}

interface SetupClientToolDetails {
  ok: boolean;
  error?: string;
  client?: SupportedClientId;
  source?: 'mcp' | 'local';
  mcpReachable?: boolean;
  baseUrl?: string;
  keyId?: string;
  files?: SetupFileChange[];
}

interface DownloadDesktopToolDetails {
  ok?: boolean;
  error?: string;
  releasesPageUrl?: string;
  version?: string;
  platform?: DesktopPlatform;
  arch?: DesktopArch;
  filePath?: string;
  downloadedBytes?: number;
  totalBytes?: number;
  downloadUrl?: string;
}

export interface VexonToolsOptions {
  paths: VexonPaths;
  fetchImpl?: FetchFn;
  env?: NodeJS.ProcessEnv;
}

type JsonValue = z.infer<typeof z.json>;
type JsonObject = Record<string, JsonValue>;
type ToolParamSchema = ToolDefinition['parameters'];

function makeJsonSchema(schema: JsonObject): ToolParamSchema {
  // SAFETY: @mariozechner/pi-ai validateToolArguments compiles plain JSON Schema objects via TypeBox Compile()
  return schema as ToolParamSchema;
}

const AccountKeysParamsSchema = z.object({
  query: z.string().trim().min(1).optional(),
  provider: z.string().trim().min(1).optional(),
  includeInactive: z.boolean().optional(),
});

const SetupClientParamsSchema = z.object({
  client: z.string().trim().min(1),
  keyQuery: z.string().trim().min(1).optional(),
  keyId: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
  baseUrl: z.string().trim().min(1).optional(),
  wireApi: z.enum(['responses', 'chat']).optional(),
  dryRun: z.boolean().optional(),
  allowExpired: z.boolean().optional(),
});

const DownloadDesktopParamsSchema = z.object({
  platform: z.string().trim().min(1).optional(),
  arch: z.string().trim().min(1).optional(),
  destinationDir: z.string().trim().min(1).optional(),
  checkOnly: z.boolean().optional(),
});

function formatKeyLine(key: VexonKeyRecord): string {
  const parts: string[] = [
    `id=${key.id}`,
    `name="${key.name}"`,
    `key=${key.maskedKey}`,
    `status=${key.status}`,
  ];
  if (key.plan && key.plan !== key.name) parts.push(`plan="${key.plan}"`);
  if (key.group) parts.push(`group=${key.group}`);
  if (key.purchasedAt) parts.push(`purchasedAt=${key.purchasedAt}`);
  else if (key.createdAt) parts.push(`createdAt=${key.createdAt}`);
  if (key.expiresAt) parts.push(`expiresAt=${key.expiresAt}`);
  if (key.remainingDays !== undefined) parts.push(`remainingDays=${key.remainingDays}`);
  if (key.balance !== undefined) parts.push(`balance=${key.balance}`);
  return `- ${parts.join(' | ')}`;
}

export interface VexonFeatureActions {
  runKeysAction: (ctx: ExtensionContext, rawQuery?: string) => Promise<void>;
  runSetupAction: (ctx: ExtensionContext, rawArgs?: string) => Promise<void>;
  runDownloadDesktopAction: (ctx: ExtensionContext, rawPlatform?: string) => Promise<void>;
}

export function registerVexonTools(pi: ExtensionAPI, options: VexonToolsOptions): VexonFeatureActions {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const env = options.env ?? process.env;

  pi.registerTool<ToolParamSchema, AccountKeysToolDetails>({
    name: 'vexon_account_keys',
    label: 'Vexon Account & Keys',
    description:
      'Read the signed-in Vexon user profile, purchased API keys, package names (e.g. "6.3 astra"), purchase/creation timestamps, and expiration times from the user-scoped Vexon MCP server. Always returns masked keys; never uses admin privileges.',
    promptSnippet:
      'Read the signed-in Vexon user profile, API keys, packages, and expiry times from the user-scoped Vexon MCP server',
    promptGuidelines: [
      'When the user asks about their Vexon profile, purchased keys, key timestamps/expiration, or to find a specific key (for example "key 6.3 astra tôi vừa mua"), call vexon_account_keys.',
    ],
    parameters: makeJsonSchema({
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Optional search phrase matching key name, package/plan, or group (e.g. "6.3 astra", "codex")',
        },
        provider: {
          type: 'string',
          description: 'Optional provider/group filter (e.g. "codex", "anthropic", "gemini")',
        },
        includeInactive: {
          type: 'boolean',
          description: 'Include expired or inactive keys in the result (default false)',
        },
      },
      additionalProperties: false,
    }),
    async execute(_toolCallId, rawParams) {
      const parsed = AccountKeysParamsSchema.safeParse(rawParams ?? {});
      if (!parsed.success) {
        return {
          content: [{ type: 'text', text: `Invalid parameters: ${parsed.error.message}` }],
          details: { ok: false },
        };
      }

      const config = readConfig(options.paths);
      const snapshot = await fetchUserAccountViaMcp({
        config,
        query: parsed.data.query,
        provider: parsed.data.provider,
        includeInactive: parsed.data.includeInactive,
        fetchImpl,
        env,
      });

      const matched = parsed.data.query
        ? matchVexonKeys({ keys: snapshot.keys, query: parsed.data.query, clientHint: parsed.data.provider })
        : null;

      const lines: string[] = [
        `Source: ${snapshot.source === 'mcp' ? `Vexon MCP (${snapshot.mcpUrl})` : 'Local ~/.vexon/config.json fallback'}`,
        `Role scope: ${snapshot.profile.role}`,
      ];
      if (snapshot.profile.email) lines.push(`Email: ${snapshot.profile.email}`);
      if (snapshot.profile.displayName) lines.push(`Name: ${snapshot.profile.displayName}`);
      if (snapshot.profile.plan) lines.push(`Plan: ${snapshot.profile.plan}`);
      if (snapshot.profile.balance !== undefined) {
        lines.push(`Balance: ${snapshot.profile.balance} ${snapshot.profile.currency ?? 'USD'}`);
      }
      if (!snapshot.mcpReachable && snapshot.mcpError) {
        lines.push(`MCP note: ${snapshot.mcpError}`);
      }

      if (snapshot.keys.length === 0) {
        lines.push('Keys: none found.');
      } else {
        lines.push(`Keys (${snapshot.keys.length}):`);
        for (const key of snapshot.keys) {
          lines.push(formatKeyLine(key));
        }
      }

      if (matched?.best) {
        lines.push(`Best match for "${parsed.data.query}": ${matched.best.name} (id=${matched.best.id}, ${matched.best.maskedKey})`);
      } else if (parsed.data.query) {
        lines.push(`No key matched query "${parsed.data.query}".`);
      }

      return {
        content: [{ type: 'text', text: lines.join('\n') }],
        details: {
          ok: true,
          source: snapshot.source,
          mcpReachable: snapshot.mcpReachable,
          mcpUrl: snapshot.mcpUrl,
          profile: snapshot.profile,
          keyCount: snapshot.keys.length,
          bestMatchId: matched?.best?.id,
        },
      };
    },
  });

  pi.registerTool<ToolParamSchema, SetupClientToolDetails>({
    name: 'vexon_setup_client',
    label: 'Vexon Client Setup',
    description:
      'Find the user\'s matching Vexon key via the user-scoped Vexon MCP server (e.g. "6.3 astra tôi vừa mua") and configure local AI coding tools automatically: codex (~/.codex/config.toml & ~/.codex/auth.json), claude (~/.claude/settings.json), opencode, gemini (~/.gemini/.env), aider (~/.aider.conf.yml), or vexon. Writes base URL https://api.vexon.ai.vn/v1 and the user\'s key directly to disk without printing raw secrets.',
    promptSnippet:
      'Configure Codex (~/.codex/config.toml & auth.json), Claude Code, OpenCode, Gemini CLI, Aider, or Vexon CLI with the user\'s Vexon key and https://api.vexon.ai.vn/v1',
    promptGuidelines: [
      'When the user asks to setup or configure Codex, Claude Code, OpenCode, Gemini CLI, or Aider with Vexon (e.g. "setup giúp tôi cái codex", "setup codex key 6.3 astra tôi vừa mua"), call vexon_setup_client directly instead of editing config files manually or asking the user to paste keys.',
    ],
    parameters: makeJsonSchema({
      type: 'object',
      properties: {
        client: {
          type: 'string',
          enum: SUPPORTED_CLIENTS.map((c) => c.id),
          description: 'Client to configure: codex, claude, opencode, gemini, aider, or vexon',
        },
        keyQuery: {
          type: 'string',
          description: 'Optional package/name query to pick a specific purchased key (e.g. "6.3 astra tôi vừa mua")',
        },
        keyId: {
          type: 'string',
          description: 'Optional exact key ID returned by vexon_account_keys',
        },
        model: {
          type: 'string',
          description: 'Optional default model name to set in the client config (e.g. "gpt-5.4")',
        },
        baseUrl: {
          type: 'string',
          description: 'Optional gateway base URL override (defaults to https://api.vexon.ai.vn/v1)',
        },
        wireApi: {
          type: 'string',
          enum: ['responses', 'chat'],
          description: 'Optional Codex wire_api setting (default "responses")',
        },
        dryRun: {
          type: 'boolean',
          description: 'Preview files that would be updated without writing to disk',
        },
        allowExpired: {
          type: 'boolean',
          description: 'Allow configuring an expired key (default false)',
        },
      },
      required: ['client'],
      additionalProperties: false,
    }),
    async execute(_toolCallId, rawParams) {
      const parsed = SetupClientParamsSchema.safeParse(rawParams ?? {});
      if (!parsed.success) {
        return {
          content: [{ type: 'text', text: `Invalid parameters: ${parsed.error.message}` }],
          details: { ok: false },
        };
      }

      const clientId = normalizeClientId(parsed.data.client);
      if (!clientId) {
        const supported = SUPPORTED_CLIENTS.map((c) => c.id).join(', ');
        return {
          content: [{ type: 'text', text: `Unsupported client "${parsed.data.client}". Supported clients: ${supported}` }],
          details: { ok: false },
        };
      }

      const result = await setupClientWithVexonKey({
        client: clientId,
        paths: options.paths,
        keyId: parsed.data.keyId,
        keyQuery: parsed.data.keyQuery,
        model: parsed.data.model,
        baseUrl: parsed.data.baseUrl,
        wireApi: parsed.data.wireApi,
        dryRun: parsed.data.dryRun,
        allowExpired: parsed.data.allowExpired,
        fetchImpl,
        env,
      });

      if (!result.ok) {
        const lines = [`Setup failed: ${result.error}`];
        if (result.availableKeys && result.availableKeys.length > 0) {
          lines.push('Available keys in your account:');
          for (const key of result.availableKeys) {
            lines.push(formatKeyLine(key));
          }
        }
        return {
          content: [{ type: 'text', text: lines.join('\n') }],
          details: {
            ok: false,
            error: result.error,
            mcpReachable: result.mcpReachable,
          },
        };
      }

      const lines: string[] = [
        `${result.dryRun ? '[Dry run] ' : ''}Configured ${result.clientLabel} (${result.client}) with Vexon.`,
        `Account: ${result.profile.email ?? 'signed-in user'} (${result.source === 'mcp' ? `Vexon MCP ${result.mcpUrl}` : 'local synced keys'})`,
        `Selected key: ${result.selectedKey.name} (${result.selectedKey.maskedKey}, id=${result.selectedKey.id}, status=${result.selectedKey.status})`,
      ];
      if (result.selectedKey.purchasedAt) lines.push(`Purchased at: ${result.selectedKey.purchasedAt}`);
      if (result.selectedKey.expiresAt) {
        const rem = result.selectedKey.remainingDays !== undefined ? ` (${result.selectedKey.remainingDays} days left)` : '';
        lines.push(`Expires at: ${result.selectedKey.expiresAt}${rem}`);
      }
      lines.push(`Base URL: ${result.baseUrl}`);
      if (result.mcpWarning) {
        lines.push(`MCP fallback note: ${result.mcpWarning}`);
      }
      lines.push('Files:');
      for (const file of result.files) {
        lines.push(`- [${file.action}] ${file.path} (${file.summary})`);
      }

      return {
        content: [{ type: 'text', text: lines.join('\n') }],
        details: {
          ok: true,
          client: result.client,
          source: result.source,
          baseUrl: result.baseUrl,
          keyId: result.selectedKey.id,
          files: result.files,
        },
      };
    },
  });

  pi.registerTool<ToolParamSchema, DownloadDesktopToolDetails>({
    name: 'vexon_download_desktop',
    label: 'Download Vexon Desktop / Android',
    description:
      'Find and download the latest Vexon Desktop or Android app installer for the current or requested platform/architecture (Windows .exe, macOS .dmg, Linux .AppImage/.deb, Android .apk via platform: "android") into ~/Downloads or a specified directory.',
    promptSnippet:
      'Download the latest Vexon Desktop (Windows/macOS/Linux) or Android APK installer into ~/Downloads',
    promptGuidelines: [
      'When the user asks to download the Vexon Desktop app or the Vexon Android APK (for example "tải app vexon về cho tôi", "tải app android vexon", or "download vexon desktop"), call vexon_download_desktop directly (pass platform: "android" for APK).',
    ],
    parameters: makeJsonSchema({
      type: 'object',
      properties: {
        platform: {
          type: 'string',
          enum: ['windows', 'macos', 'linux', 'android'],
          description: 'Target platform (defaults to current OS)',
        },
        arch: {
          type: 'string',
          enum: ['x64', 'arm64'],
          description: 'Target CPU architecture (defaults to current machine arch)',
        },
        destinationDir: {
          type: 'string',
          description: 'Optional destination folder (defaults to ~/Downloads)',
        },
        checkOnly: {
          type: 'boolean',
          description: 'Only check latest version and download URL without downloading',
        },
      },
      additionalProperties: false,
    }),
    async execute(_toolCallId, rawParams, signal, onUpdate) {
      const parsed = DownloadDesktopParamsSchema.safeParse(rawParams ?? {});
      if (!parsed.success) {
        return {
          content: [{ type: 'text', text: `Invalid parameters: ${parsed.error.message}` }],
          details: { ok: false },
        };
      }

      let lastReportedAt = 0;
      const outcome = await downloadLatestVexonDesktop({
        paths: options.paths,
        platform: parsed.data.platform,
        arch: parsed.data.arch,
        destinationDir: parsed.data.destinationDir,
        checkOnly: parsed.data.checkOnly,
        fetchImpl,
        env,
        signal,
        onProgress: ({ downloadedBytes, totalBytes }) => {
          const now = Date.now();
          if (now - lastReportedAt < 400) return;
          lastReportedAt = now;
          const pct = totalBytes && totalBytes > 0
            ? ` (${Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))}%)`
            : '';
          onUpdate?.({
            content: [{ type: 'text', text: `Downloading Vexon Desktop: ${formatBytes(downloadedBytes)}${totalBytes ? ` / ${formatBytes(totalBytes)}` : ''}${pct}` }],
            details: { downloadedBytes, totalBytes },
          });
        },
      });

      if (!outcome.ok) {
        return {
          content: [{
            type: 'text',
            text: `Download failed: ${outcome.error}\nReleases page: ${outcome.releasesPageUrl}`,
          }],
          details: { ok: false, error: outcome.error, releasesPageUrl: outcome.releasesPageUrl },
        };
      }

      const rel = outcome.release;
      const lines: string[] = [
        outcome.checkOnly
          ? `Latest Vexon Desktop release: v${rel.version} (${rel.platform}/${rel.arch})`
          : `Downloaded Vexon Desktop v${rel.version} (${rel.platform}/${rel.arch})`,
        `Asset: ${rel.asset.name}${outcome.downloadedBytes ? ` (${formatBytes(outcome.downloadedBytes)})` : rel.asset.sizeBytes ? ` (${formatBytes(rel.asset.sizeBytes)})` : ''}`,
      ];
      if (outcome.filePath) lines.push(`Saved to: ${outcome.filePath}`);
      lines.push(`Download URL: ${rel.asset.downloadUrl}`);
      lines.push(`Release page: ${rel.releaseUrl}`);
      if (rel.publishedAt) lines.push(`Published: ${rel.publishedAt}`);
      lines.push(`Next step: ${rel.installHint}`);

      return {
        content: [{ type: 'text', text: lines.join('\n') }],
        details: {
          ok: true,
          version: rel.version,
          platform: rel.platform,
          arch: rel.arch,
          filePath: outcome.filePath,
          downloadedBytes: outcome.downloadedBytes,
          downloadUrl: rel.asset.downloadUrl,
        },
      };
    },
  });

  const runKeysAction = async (ctx: ExtensionContext, rawQuery?: string) => {
    const config = readConfig(options.paths);
    const snapshot = await fetchUserAccountViaMcp({
      config,
      query: rawQuery?.trim() || undefined,
      fetchImpl,
      env,
    });
    if (!ctx.hasUI) return;
    if (snapshot.keys.length === 0) {
      ctx.ui.notify(snapshot.mcpError ?? 'No Vexon keys found. Run /vexon-login first.', 'warning');
      return;
    }
    const preview = snapshot.keys
      .slice(0, 4)
      .map((k) => `${k.name} (${k.maskedKey}${k.expiresAt ? `, exp ${k.expiresAt.slice(0, 10)}` : ''})`)
      .join(' · ');
    const sourceTag = snapshot.source === 'mcp' ? 'MCP' : 'local';
    ctx.ui.notify(`[${sourceTag}] ${snapshot.keys.length} key(s): ${preview}`, 'info');
  };

  const runSetupAction = async (ctx: ExtensionContext, rawArgs?: string) => {
    if (!ctx.hasUI) return;
    const trimmed = rawArgs?.trim() ?? '';
    let clientRaw = '';
    let keyQuery: string | undefined;

    if (trimmed) {
      const spaceIdx = trimmed.indexOf(' ');
      if (spaceIdx === -1) {
        clientRaw = trimmed;
      } else {
        clientRaw = trimmed.slice(0, spaceIdx);
        keyQuery = trimmed.slice(spaceIdx + 1).trim() || undefined;
      }
    } else {
      const picked = await ctx.ui.select(
        'Choose client to configure with Vexon',
        SUPPORTED_CLIENTS.map((c) => `${c.id} — ${c.label} (${c.configSummary})`),
      );
      if (!picked) return;
      clientRaw = picked.split(' ')[0] ?? '';
      const queryInput = await ctx.ui.input('Optional key/package filter (leave blank for best match)', 'e.g. 6.3 astra');
      if (queryInput && queryInput.trim()) {
        keyQuery = queryInput.trim();
      }
    }

    const clientId = normalizeClientId(clientRaw);
    if (!clientId) {
      ctx.ui.notify(`Unsupported client "${clientRaw}". Use: ${SUPPORTED_CLIENTS.map((c) => c.id).join(', ')}`, 'warning');
      return;
    }

    const result = await setupClientWithVexonKey({
      client: clientId,
      paths: options.paths,
      keyQuery,
      fetchImpl,
      env,
    });
    if (!result.ok) {
      ctx.ui.notify(result.error, 'error');
      return;
    }
    const fileList = result.files.map((f) => f.path).join(', ');
    ctx.ui.notify(
      `Configured ${result.clientLabel} with "${result.selectedKey.name}" (${result.selectedKey.maskedKey}) -> ${fileList}`,
      'info',
    );
  };

  const runDownloadDesktopAction = async (ctx: ExtensionContext, rawPlatform?: string) => {
    if (!ctx.hasUI) return;
    const requestedPlatform = rawPlatform?.trim() || undefined;
    const label = requestedPlatform?.toLowerCase() === 'android' || requestedPlatform?.toLowerCase() === 'apk'
      ? 'Vexon Android APK'
      : 'Vexon Desktop';
    ctx.ui.notify(`Checking latest ${label} release...`, 'info');
    const outcome = await downloadLatestVexonDesktop({
      paths: options.paths,
      platform: requestedPlatform,
      fetchImpl,
      env,
    });
    if (!outcome.ok) {
      ctx.ui.notify(`Download failed: ${outcome.error}`, 'error');
      return;
    }
    const sizeStr = outcome.downloadedBytes ? ` (${formatBytes(outcome.downloadedBytes)})` : '';
    const doneLabel = outcome.release.platform === 'android' ? 'Vexon Android' : 'Vexon Desktop';
    ctx.ui.notify(
      `Downloaded ${doneLabel} v${outcome.release.version}${sizeStr} -> ${outcome.filePath ?? outcome.release.asset.downloadUrl}`,
      'info',
    );
  };

  pi.registerCommand('vexon-keys', {
    description: 'Inspect your Vexon profile, keys, packages, and expiry times via MCP',
    handler: async (args, ctx) => {
      await runKeysAction(ctx, args);
    },
  });

  pi.registerCommand('vexon-setup', {
    description: 'Auto-configure Codex, Claude Code, OpenCode, Gemini CLI, or Aider with your Vexon key',
    getArgumentCompletions: (prefix) => {
      const needle = prefix.trim().toLowerCase();
      return SUPPORTED_CLIENTS
        .filter((c) => c.id.startsWith(needle))
        .map((c) => ({ value: c.id, label: `${c.id} (${c.label})` }));
    },
    handler: async (args, ctx) => {
      await runSetupAction(ctx, args);
    },
  });

  pi.registerCommand('vexon-download', {
    description: 'Download the latest Vexon Desktop or Android APK installer into ~/Downloads',
    getArgumentCompletions: (prefix) => {
      const needle = prefix.trim().toLowerCase();
      return [
        { value: 'windows', label: 'windows (Windows .exe)' },
        { value: 'macos', label: 'macos (macOS .dmg)' },
        { value: 'linux', label: 'linux (Linux .AppImage/.deb)' },
        { value: 'android', label: 'android (Android .apk)' },
      ].filter((item) => item.value.startsWith(needle));
    },
    handler: async (args, ctx) => {
      await runDownloadDesktopAction(ctx, args);
    },
  });

  return {
    runKeysAction,
    runSetupAction,
    runDownloadDesktopAction,
  };
}
