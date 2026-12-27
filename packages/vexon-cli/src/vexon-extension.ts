import type { ExtensionFactory } from '@mariozechner/pi-coding-agent';
import {
  discoverAllVexonProviders,
  registerOtpAccount,
  requestOtpCode,
  verifyOtpCode,
  type FetchFn,
} from './api.js';
import { readConfig, resolveEffectiveBaseUrl, writeConfig } from './config.js';
import { CLI_VERSION } from './constants.js';
import type { VexonPaths } from './paths.js';
import { isVexonProviderId, readSyncedVexonSummary, syncVexonToPiAgentDir } from './pi-sync.js';

export interface VexonExtensionOptions {
  paths: VexonPaths;
  fetchImpl?: FetchFn;
  hasExplicitModelFlag?: boolean;
}

export function createVexonExtension(options: VexonExtensionOptions): ExtensionFactory {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  return (pi) => {
    pi.on('session_start', async (_event, ctx) => {
      if (!options.hasExplicitModelFlag) {
        const currentIsVexon = ctx.model ? isVexonProviderId(ctx.model.provider) : false;
        if (!currentIsVexon) {
          const summary = readSyncedVexonSummary(options.paths);
          const preferred = summary.defaultProvider && summary.defaultModel
            ? ctx.modelRegistry.find(summary.defaultProvider, summary.defaultModel)
            : undefined;
          const fallback = preferred ?? ctx.modelRegistry.getAll().find((m) => isVexonProviderId(m.provider));
          if (fallback) {
            await pi.setModel(fallback).catch(() => undefined);
          }
        }
      }
      if (!ctx.hasUI) return;
      ctx.ui.setTitle('Vexon');
      ctx.ui.setStatus('vexon', 'Vexon');
      ctx.ui.setHeader((_tui, theme) => ({
        render: () => {
          const config = readConfig(options.paths);
          const summary = readSyncedVexonSummary(options.paths);
          const account = config.email ?? (config.apiKey ? 'API key configured' : 'Not signed in');
          const baseUrl = resolveEffectiveBaseUrl(config);
          return [
            theme.fg('accent', theme.bold(`VEXON v${CLI_VERSION}`)),
            theme.fg('muted', `${account}  |  ${baseUrl}  |  ${summary.modelCount} models`),
            theme.fg('dim', '/model  /resume  /vexon-sync  /vexon-login  /vexon-status'),
            '',
          ];
        },
        invalidate: () => undefined,
      }));
    });

    pi.registerCommand('vexon-status', {
      description: 'Show Vexon account, gateway URL, and synced model counts',
      handler: async (_args, ctx) => {
        const config = readConfig(options.paths);
        const summary = readSyncedVexonSummary(options.paths);
        const account = config.email ?? (config.apiKey ? 'API key configured' : 'Not signed in');
        const message = [
          `Vexon v${CLI_VERSION}`,
          `Account: ${account}`,
          `Gateway: ${resolveEffectiveBaseUrl(config)}`,
          `Synced: ${summary.providerCount} providers, ${summary.modelCount} models`,
          summary.defaultProvider && summary.defaultModel
            ? `Default: ${summary.defaultProvider}/${summary.defaultModel}`
            : 'Default: (none)',
        ].join(' | ');
        if (ctx.hasUI) ctx.ui.notify(message, 'info');
      },
    });

    pi.registerCommand('vexon-sync', {
      description: 'Refresh Vexon models and pricing from Vexon Gateway',
      handler: async (_args, ctx) => {
        const config = readConfig(options.paths);
        const baseUrl = resolveEffectiveBaseUrl(config);
        if (!config.keys && !config.apiKey) {
          if (ctx.hasUI) ctx.ui.notify('Not signed in. Run /vexon-login first.', 'warning');
          return;
        }
        const discovered = await discoverAllVexonProviders({
          keys: config.keys,
          apiKey: config.apiKey,
          baseUrl,
          fetchImpl,
        });
        const sync = syncVexonToPiAgentDir(options.paths, discovered.providers);
        ctx.modelRegistry.refresh();
        if (ctx.hasUI) {
          ctx.ui.notify(`Synced ${sync.providerCount} Vexon providers (${sync.modelCount} models).`, 'info');
        }
      },
    });

    pi.registerCommand('vexon-login', {
      description: 'Sign in with Vexon Email + 6-digit OTP and sync models',
      handler: async (_args, ctx) => {
        if (!ctx.hasUI) return;
        const existing = readConfig(options.paths);
        const baseUrl = resolveEffectiveBaseUrl(existing);
        const emailRaw = await ctx.ui.input('Vexon email', existing.email ?? 'you@example.com');
        if (!emailRaw || !emailRaw.trim()) return;
        const email = emailRaw.trim().toLowerCase();

        const requested = await requestOtpCode({ email, baseUrl, fetchImpl });
        if (!requested.ok) {
          ctx.ui.notify(requested.error, 'error');
          return;
        }
        if (requested.status === 'account-not-found') {
          const registered = await registerOtpAccount({ email, baseUrl: requested.baseUrl, fetchImpl });
          if (!registered.ok) {
            ctx.ui.notify(registered.error, 'error');
            return;
          }
        }

        const codeRaw = await ctx.ui.input(`6-digit OTP sent to ${email}`, '123456');
        if (!codeRaw || !codeRaw.trim()) return;
        const verified = await verifyOtpCode({ email, code: codeRaw.trim(), baseUrl: requested.baseUrl, fetchImpl });
        if (!verified.ok) {
          ctx.ui.notify(verified.error, 'error');
          return;
        }
        const primaryKey = Object.values(verified.keys)[0];
        if (!primaryKey) {
          ctx.ui.notify('Gateway returned no API keys.', 'error');
          return;
        }

        writeConfig(options.paths, {
          email,
          baseUrl: verified.baseUrl,
          keys: verified.keys,
          apiKey: primaryKey,
        });
        const discovered = await discoverAllVexonProviders({
          keys: verified.keys,
          baseUrl: verified.baseUrl,
          fetchImpl,
        });
        const sync = syncVexonToPiAgentDir(options.paths, discovered.providers);
        ctx.modelRegistry.refresh();
        ctx.ui.notify(`Signed in as ${email} (${sync.providerCount} providers, ${sync.modelCount} models).`, 'info');
      },
    });
  };
}
