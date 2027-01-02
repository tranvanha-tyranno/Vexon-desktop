import { cancel, intro, isCancel, log, note, outro, spinner, text } from '@clack/prompts';
import { z } from 'zod';
import { discoverAllVexonProviders, registerOtpAccount, requestOtpCode, verifyOtpCode, type FetchFn } from './api.js';
import { readConfig, resolveEffectiveBaseUrl, writeConfig } from './config.js';
import { CLI_VERSION } from './constants.js';
import type { Lang, Messages } from './i18n.js';
import type { VexonPaths } from './paths.js';
import { syncVexonToPiAgentDir, type SyncResult } from './pi-sync.js';
import { createPalette, shouldUseColor } from './ui.js';

export interface InteractiveAuthContext {
  paths: VexonPaths;
  lang: Lang;
  messages: Messages;
  fetchImpl: FetchFn;
  now: Date;
}

export interface InteractiveAuthResult {
  email: string;
  baseUrl: string;
  keys: Record<string, string>;
  apiKey: string;
  sync: SyncResult;
}

const PromptTextSchema = z.string();
const EmailInputSchema = z.string().trim().regex(/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/);
const OtpInputSchema = z.string().trim().regex(/^\d{6}$/);

function readPromptString(value: string | symbol, messages: Messages): string | null {
  if (isCancel(value)) {
    cancel(messages.cancelled);
    return null;
  }
  const parsed = PromptTextSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export async function promptEmailOtpLogin(
  ctx: InteractiveAuthContext,
  preferredBaseUrl?: string,
): Promise<InteractiveAuthResult | null> {
  const palette = createPalette(shouldUseColor(Boolean(process.stdout.isTTY)));
  const existingConfig = readConfig(ctx.paths);
  const baseUrl = resolveEffectiveBaseUrl(existingConfig, preferredBaseUrl);

  intro(`${palette.badge(' ◆ VEXON ')} ${palette.dim(`v${CLI_VERSION}`)}`);
  log.info(ctx.messages.loginPromptIntro);

  const emailRaw = await text({
    message: ctx.messages.emailPrompt,
    placeholder: 'you@example.com',
    initialValue: existingConfig.email ?? '',
    validate: (val) => (EmailInputSchema.safeParse(val ?? '').success ? undefined : ctx.messages.emailInvalid),
  });
  const emailValue = readPromptString(emailRaw, ctx.messages);
  if (emailValue === null) return null;
  const email = emailValue.trim().toLowerCase();

  const spin = spinner();
  spin.start(ctx.messages.sendingOtp);
  const requested = await requestOtpCode({ email, baseUrl, fetchImpl: ctx.fetchImpl });
  if (!requested.ok) {
    spin.error(requested.error);
    return null;
  }
  if (requested.status === 'account-not-found') {
    const registered = await registerOtpAccount({ email, baseUrl: requested.baseUrl, fetchImpl: ctx.fetchImpl });
    if (!registered.ok) {
      spin.error(registered.error);
      return null;
    }
  }
  spin.stop(`${ctx.messages.otpSent} ${email}`);

  const codeRaw = await text({
    message: ctx.messages.otpPrompt,
    placeholder: '123456',
    validate: (val) => (OtpInputSchema.safeParse(val ?? '').success ? undefined : ctx.messages.otpInvalid),
  });
  const codeValue = readPromptString(codeRaw, ctx.messages);
  if (codeValue === null) return null;
  const code = codeValue.trim();

  spin.start(ctx.messages.verifyingOtp);
  const verified = await verifyOtpCode({ email, code, baseUrl: requested.baseUrl, fetchImpl: ctx.fetchImpl });
  if (!verified.ok) {
    spin.error(verified.error);
    return null;
  }

  const primaryKey = Object.values(verified.keys)[0];
  if (!primaryKey) {
    spin.error('Gateway returned no API keys');
    return null;
  }

  writeConfig(ctx.paths, {
    email,
    baseUrl: verified.baseUrl,
    keys: verified.keys,
    apiKey: primaryKey,
    sessionToken: verified.sessionToken,
    lang: ctx.lang,
  }, ctx.now);

  spin.message(ctx.messages.syncingModels);
  const discovered = await discoverAllVexonProviders({
    keys: verified.keys,
    baseUrl: verified.baseUrl,
    fetchImpl: ctx.fetchImpl,
  });
  const sync = syncVexonToPiAgentDir(ctx.paths, discovered.providers);
  spin.stop(`${ctx.messages.signedIn}: ${email}`);

  const summaryLines = [
    `${palette.dim('Account   ')}${email}`,
    `${palette.dim('Gateway   ')}${palette.accent(verified.baseUrl)}`,
    `${palette.dim('Synced    ')}${sync.providerCount} providers · ${sync.modelCount} models`,
  ];
  if (sync.defaultProvider && sync.defaultModel) {
    summaryLines.push(`${palette.dim('Default   ')}${palette.accent(`${sync.defaultProvider}/${sync.defaultModel}`)}`);
  }
  note(summaryLines.join('\n'), 'Vexon Ready');
  outro(palette.dim('Launching Vexon coding agent...'));

  return {
    email,
    baseUrl: verified.baseUrl,
    keys: verified.keys,
    apiKey: primaryKey,
    sync,
  };
}
