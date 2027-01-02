import {
  detectLocalClients,
  normalizeClientId,
  setupClientWithVexonKey,
  SUPPORTED_CLIENTS,
} from './client-setup.js';
import {
  canonicalizeMcpUrl,
  maskApiKey,
  resolveEffectiveBaseUrl,
  resolveEffectiveMcpUrl,
  validateBaseUrl,
  writeConfig,
  type VexonConfig,
} from './config.js';
import {
  CLI_VERSION,
  EXIT_CODE,
  VEXON_DASHBOARD_URL,
  VEXON_DEFAULT_BASE_URL,
  VEXON_DEFAULT_MCP_URL,
} from './constants.js';
import { downloadLatestVexonDesktop, formatBytes } from './desktop-download.js';
import { fetchUserAccountViaMcp, matchVexonKeys } from './mcp-client.js';
import { repairVexonAgentFiles } from './pi-sync.js';
import {
  padEndVisible,
  renderBox,
  renderHorizontalRule,
  type Palette,
} from './ui.js';
import type { CommandRuntime } from './vexon-commands.js';

export interface FeatureCommandFlags {
  baseUrl: string | undefined;
  mcpUrl: string | undefined;
  query: string | undefined;
  keyId: string | undefined;
  provider: string | undefined;
  model: string | undefined;
  wireApi: 'responses' | 'chat' | undefined;
  platform: string | undefined;
  arch: string | undefined;
  dir: string | undefined;
  json: boolean;
  dryRun: boolean;
  check: boolean;
  includeInactive: boolean;
  allowExpired: boolean;
  positionals: string[];
}

function emitJson<TPayload>(rt: CommandRuntime, payload: TPayload): void {
  rt.stdout(`${JSON.stringify(payload, null, 2)}\n`);
}

function formatRow(palette: Palette, label: string, value: string, labelWidth = 12): string {
  return `${palette.dim(padEndVisible(label, labelWidth))}${value}`;
}

export async function runVexonFeatureCommand(
  command: string,
  flags: FeatureCommandFlags,
  config: VexonConfig,
  rt: CommandRuntime,
  palette: Palette,
  cardWidth: number,
): Promise<number | null> {
  if (command === 'keys' || command === 'profile') {
    const query = flags.query ?? (flags.positionals.length > 0 ? flags.positionals.join(' ') : undefined);
    const snapshot = await fetchUserAccountViaMcp({
      config,
      query,
      provider: flags.provider,
      includeInactive: flags.includeInactive,
      mcpUrl: flags.mcpUrl,
      fetchImpl: rt.fetchImpl,
      now: rt.now,
    });
    const matched = query ? matchVexonKeys({ keys: snapshot.keys, query, clientHint: flags.provider }) : undefined;
    if (flags.json) {
      emitJson(rt, {
        ok: snapshot.keys.length > 0 || snapshot.mcpReachable,
        source: snapshot.source,
        mcpUrl: snapshot.mcpUrl,
        mcpReachable: snapshot.mcpReachable,
        mcpError: snapshot.mcpError,
        profile: snapshot.profile,
        keys: snapshot.keys,
        bestMatchId: matched?.best?.id,
      });
      return snapshot.keys.length > 0 || snapshot.mcpReachable ? EXIT_CODE.OK : EXIT_CODE.ERROR;
    }

    const lines: string[] = [
      formatRow(palette, 'Account', snapshot.profile.email ?? palette.dim('(not signed in)')),
      formatRow(palette, 'Scope', palette.success(snapshot.profile.role)),
      formatRow(
        palette,
        'Source',
        snapshot.source === 'mcp'
          ? palette.accent(`Vexon MCP (${snapshot.mcpUrl})`)
          : palette.warning(`Local fallback (${snapshot.mcpError ?? 'MCP unreachable'})`),
      ),
    ];
    if (snapshot.profile.plan) lines.push(formatRow(palette, 'Plan', palette.bold(snapshot.profile.plan)));
    if (snapshot.profile.balance !== undefined) {
      lines.push(formatRow(palette, 'Balance', palette.success(`${snapshot.profile.balance} ${snapshot.profile.currency ?? 'USD'}`)));
    }
    if (snapshot.keys.length > 0) {
      lines.push(renderHorizontalRule(Math.max(10, cardWidth - 4), palette.border));
      lines.push(palette.bold(`Keys (${snapshot.keys.length})`));
      for (const item of snapshot.keys) {
        const isBest = matched?.best?.id === item.id;
        const badge = item.status === 'active' ? palette.success('●') : palette.error('○');
        const timePart = item.expiresAt
          ? palette.dim(`exp ${item.expiresAt.slice(0, 10)}${item.remainingDays !== undefined ? ` (${item.remainingDays}d)` : ''}`)
          : item.purchasedAt
            ? palette.dim(`bought ${item.purchasedAt.slice(0, 10)}`)
            : '';
        const star = isBest ? ` ${palette.warning('★ match')}` : '';
        lines.push(`  ${badge} ${palette.bold(item.name)} ${palette.muted(item.maskedKey)} ${timePart}${star}`.trimEnd());
      }
    } else {
      lines.push(renderHorizontalRule(Math.max(10, cardWidth - 4), palette.border));
      lines.push(palette.warning(snapshot.mcpError ?? rt.messages.notSignedIn));
    }

    const box = renderBox({
      title: command === 'profile' ? '◆ VEXON Profile' : '◆ VEXON Keys (MCP)',
      subtitle: `v${CLI_VERSION}`,
      lines,
      width: cardWidth,
      borderColor: palette.border,
      titleColor: palette.brand,
      subtitleColor: palette.dim,
    });
    rt.stdout(`${box.join('\n')}\n`);
    return snapshot.keys.length > 0 || snapshot.mcpReachable ? EXIT_CODE.OK : EXIT_CODE.ERROR;
  }

  if (command === 'config') {
    const sub = flags.positionals[0]?.trim().toLowerCase() || 'show';
    if (sub === 'show' || sub === 'get') {
      const effectiveBaseUrl = resolveEffectiveBaseUrl(config, flags.baseUrl);
      const effectiveMcpUrl = resolveEffectiveMcpUrl(config, flags.mcpUrl);
      const payload = {
        ok: true,
        cliVersion: CLI_VERSION,
        email: config.email,
        keyPreview: config.apiKey ? maskApiKey(config.apiKey) : undefined,
        baseUrl: effectiveBaseUrl,
        mcpUrl: effectiveMcpUrl,
        dashboardUrl: VEXON_DASHBOARD_URL,
        lang: config.lang ?? rt.lang,
        configFile: rt.paths.configFile,
        agentDir: rt.paths.agentDir,
        updatedAt: config.updatedAt,
      };
      if (flags.json) {
        emitJson(rt, payload);
      } else {
        const lines: string[] = [
          formatRow(palette, 'Account', config.email ?? payload.keyPreview ?? palette.dim('(not signed in)'), 14),
          formatRow(palette, 'Base URL', palette.accent(effectiveBaseUrl), 14),
          formatRow(palette, 'MCP URL', palette.accent(effectiveMcpUrl), 14),
          formatRow(palette, 'Dashboard', palette.accent(VEXON_DASHBOARD_URL), 14),
          formatRow(palette, 'Language', payload.lang, 14),
          formatRow(palette, 'Config file', palette.muted(rt.paths.configFile), 14),
          formatRow(palette, 'Agent dir', palette.muted(rt.paths.agentDir), 14),
        ];
        const box = renderBox({
          title: '◆ VEXON Config',
          subtitle: `v${CLI_VERSION}`,
          lines,
          width: cardWidth,
          borderColor: palette.border,
          titleColor: palette.brand,
          subtitleColor: palette.dim,
        });
        rt.stdout(`${box.join('\n')}\n`);
      }
      return EXIT_CODE.OK;
    }

    if (sub === 'set-lang') {
      const rawLang = flags.positionals[1]?.trim().toLowerCase() ?? '';
      if (rawLang !== 'vi' && rawLang !== 'en') {
        const msg = 'Language must be "vi" or "en".';
        if (flags.json) emitJson(rt, { ok: false, error: msg });
        else rt.stderr(`${palette.error('✕')} ${msg}\n`);
        return EXIT_CODE.CLI_ERROR;
      }
      writeConfig(rt.paths, { lang: rawLang }, rt.now);
      if (flags.json) emitJson(rt, { ok: true, lang: rawLang });
      else rt.stdout(`${palette.success('✓')} Language set to ${palette.bold(rawLang)}.\n`);
      return EXIT_CODE.OK;
    }

    if (sub === 'set-base-url') {
      const rawUrl = flags.positionals[1]?.trim() ?? '';
      if (!rawUrl) {
        const msg = 'Provide a URL or "default".';
        if (flags.json) emitJson(rt, { ok: false, error: msg });
        else rt.stderr(`${palette.error('✕')} ${msg}\n`);
        return EXIT_CODE.CLI_ERROR;
      }
      const target = rawUrl.toLowerCase() === 'default' ? VEXON_DEFAULT_BASE_URL : rawUrl;
      const check = validateBaseUrl(target);
      if (!check.ok) {
        if (flags.json) emitJson(rt, { ok: false, error: check.reason });
        else rt.stderr(`${palette.error('✕')} ${check.reason}\n`);
        return EXIT_CODE.CLI_ERROR;
      }
      writeConfig(rt.paths, { baseUrl: check.url }, rt.now);
      repairVexonAgentFiles(rt.paths);
      if (flags.json) emitJson(rt, { ok: true, baseUrl: check.url });
      else rt.stdout(`${palette.success('✓')} Base URL set to ${palette.accent(check.url)}.\n`);
      return EXIT_CODE.OK;
    }

    if (sub === 'set-mcp-url') {
      const rawUrl = flags.positionals[1]?.trim() ?? '';
      if (!rawUrl) {
        const msg = 'Provide a URL or "default".';
        if (flags.json) emitJson(rt, { ok: false, error: msg });
        else rt.stderr(`${palette.error('✕')} ${msg}\n`);
        return EXIT_CODE.CLI_ERROR;
      }
      const target = rawUrl.toLowerCase() === 'default' ? VEXON_DEFAULT_MCP_URL : canonicalizeMcpUrl(rawUrl);
      const check = validateBaseUrl(target);
      if (!check.ok) {
        if (flags.json) emitJson(rt, { ok: false, error: check.reason });
        else rt.stderr(`${palette.error('✕')} ${check.reason}\n`);
        return EXIT_CODE.CLI_ERROR;
      }
      writeConfig(rt.paths, { mcpUrl: check.url }, rt.now);
      if (flags.json) emitJson(rt, { ok: true, mcpUrl: check.url });
      else rt.stdout(`${palette.success('✓')} MCP URL set to ${palette.accent(check.url)}.\n`);
      return EXIT_CODE.OK;
    }

    const msg = `Unknown config subcommand "${sub}". Use: show, set-lang, set-base-url, set-mcp-url`;
    if (flags.json) emitJson(rt, { ok: false, error: msg });
    else rt.stderr(`${palette.error('✕')} ${msg}\n`);
    return EXIT_CODE.CLI_ERROR;
  }

  if (command === 'setup') {
    const rawTarget = flags.positionals[0]?.trim().toLowerCase() ?? '';
    if (!rawTarget || rawTarget === 'list') {
      const detected = detectLocalClients(rt.paths);
      const statusById = new Map(detected.map((d) => [d.id, d]));
      if (flags.json) {
        const clients = SUPPORTED_CLIENTS.map((c) => {
          const hit = c.id === 'vexon' ? undefined : statusById.get(c.id);
          return hit ? { ...c, detected: hit } : c;
        });
        emitJson(rt, { ok: true, clients });
      } else {
        const lines = SUPPORTED_CLIENTS.map((c) => {
          const hit = c.id === 'vexon' ? undefined : statusById.get(c.id);
          const badge = !hit
            ? palette.accent('● builtin')
            : hit.usesLegacyDomain
              ? palette.warning('! legacy domain')
              : hit.usesVexonAiVn
                ? palette.success('✓ vexon.ai.vn')
                : hit.exists
                  ? palette.dim('○ configured')
                  : palette.dim('· not configured');
          return `${palette.accent(padEndVisible(c.id, 10))}${palette.bold(padEndVisible(c.label, 19))}${badge}`;
        });
        lines.push(renderHorizontalRule(Math.max(10, cardWidth - 4), palette.border));
        lines.push(`${palette.dim('Example: ')}${palette.accent('vexon setup codex --query "6.3 astra"')}`);
        const box = renderBox({
          title: '◆ VEXON Setup Targets',
          subtitle: `v${CLI_VERSION}`,
          lines,
          width: cardWidth,
          borderColor: palette.border,
          titleColor: palette.brand,
          subtitleColor: palette.dim,
        });
        rt.stdout(`${box.join('\n')}\n`);
      }
      return EXIT_CODE.OK;
    }

    const clientId = normalizeClientId(rawTarget);
    if (!clientId) {
      const msg = `Unsupported client "${rawTarget}". Supported: ${SUPPORTED_CLIENTS.map((c) => c.id).join(', ')}`;
      if (flags.json) emitJson(rt, { ok: false, error: msg });
      else rt.stderr(`${palette.error('✕')} ${msg}\n`);
      return EXIT_CODE.CLI_ERROR;
    }

    const extraQuery = flags.positionals.slice(1).join(' ').trim();
    const keyQuery = flags.query ?? (extraQuery || undefined);
    const result = await setupClientWithVexonKey({
      client: clientId,
      paths: rt.paths,
      keyId: flags.keyId,
      keyQuery,
      baseUrl: flags.baseUrl,
      mcpUrl: flags.mcpUrl,
      model: flags.model,
      wireApi: flags.wireApi,
      dryRun: flags.dryRun,
      allowExpired: flags.allowExpired,
      fetchImpl: rt.fetchImpl,
      now: rt.now,
    });

    if (!result.ok) {
      if (flags.json) emitJson(rt, result);
      else rt.stderr(`${palette.error('✕')} ${result.error}\n`);
      return EXIT_CODE.ERROR;
    }

    if (flags.json) {
      emitJson(rt, result);
      return EXIT_CODE.OK;
    }

    const lines: string[] = [
      formatRow(palette, 'Client', palette.bold(result.clientLabel)),
      formatRow(palette, 'Key', `${palette.accent(result.selectedKey.name)} ${palette.muted(`(${result.selectedKey.maskedKey})`)}`),
      formatRow(palette, 'Base URL', palette.accent(result.baseUrl)),
      formatRow(
        palette,
        'Source',
        result.source === 'mcp' ? palette.success(`Vexon MCP (${result.mcpUrl})`) : palette.warning('Local synced keys'),
      ),
    ];
    if (result.selectedKey.expiresAt) {
      const rem = result.selectedKey.remainingDays !== undefined ? ` (${result.selectedKey.remainingDays}d left)` : '';
      lines.push(formatRow(palette, 'Expires', palette.dim(`${result.selectedKey.expiresAt}${rem}`)));
    }
    lines.push(renderHorizontalRule(Math.max(10, cardWidth - 4), palette.border));
    for (const file of result.files) {
      lines.push(`${palette.success('✓')} ${palette.dim(`[${file.action}]`)} ${file.path}`);
      lines.push(`    ${palette.muted(file.summary)}`);
    }

    const box = renderBox({
      title: result.dryRun ? '◆ VEXON Setup (Dry Run)' : '◆ VEXON Setup Complete',
      subtitle: result.client,
      lines,
      width: cardWidth,
      borderColor: palette.border,
      titleColor: palette.brand,
      subtitleColor: palette.dim,
    });
    rt.stdout(`${box.join('\n')}\n`);
    return EXIT_CODE.OK;
  }

  if (command === 'download' || command === 'desktop') {
    const requestedPlatform = flags.platform ?? flags.positionals[0];
    const outcome = await downloadLatestVexonDesktop({
      paths: rt.paths,
      platform: requestedPlatform,
      arch: flags.arch,
      destinationDir: flags.dir,
      checkOnly: flags.check,
      mcpUrl: flags.mcpUrl,
      fetchImpl: rt.fetchImpl,
    });
    if (!outcome.ok) {
      if (flags.json) emitJson(rt, outcome);
      else rt.stderr(`${palette.error('✕')} ${outcome.error}\n${palette.dim(`Releases: ${outcome.releasesPageUrl}`)}\n`);
      return EXIT_CODE.ERROR;
    }

    if (flags.json) {
      emitJson(rt, outcome);
      return EXIT_CODE.OK;
    }

    const rel = outcome.release;
    const sizeText = outcome.downloadedBytes
      ? formatBytes(outcome.downloadedBytes)
      : rel.asset.sizeBytes
        ? formatBytes(rel.asset.sizeBytes)
        : 'unknown';
    const lines: string[] = [
      formatRow(palette, 'Version', palette.bold(`v${rel.version}`)),
      formatRow(palette, 'Target', `${rel.platform} / ${rel.arch}`),
      formatRow(palette, 'Asset', `${palette.accent(rel.asset.name)} ${palette.dim(`(${sizeText})`)}`),
    ];
    if (outcome.filePath) {
      lines.push(formatRow(palette, 'Saved to', palette.success(outcome.filePath)));
    }
    lines.push(formatRow(palette, 'URL', palette.muted(rel.asset.downloadUrl)));
    lines.push(renderHorizontalRule(Math.max(10, cardWidth - 4), palette.border));
    lines.push(palette.dim(rel.installHint));

    const productTitle = rel.platform === 'android' ? 'Android' : 'Desktop';
    const box = renderBox({
      title: outcome.checkOnly ? `◆ VEXON ${productTitle} Latest` : `◆ VEXON ${productTitle} Downloaded`,
      subtitle: `v${rel.version}`,
      lines,
      width: cardWidth,
      borderColor: palette.border,
      titleColor: palette.brand,
      subtitleColor: palette.dim,
    });
    rt.stdout(`${box.join('\n')}\n`);
    return EXIT_CODE.OK;
  }

  return null;
}
