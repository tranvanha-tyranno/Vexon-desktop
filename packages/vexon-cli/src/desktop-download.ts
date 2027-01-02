import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { FetchFn } from './api.js';
import { readConfig, resolveEffectiveBaseUrl, resolveEffectiveMcpUrl, resolveMcpAuthTokens } from './config.js';
import {
  VEXON_DESKTOP_RELEASES_API_URL,
  VEXON_DESKTOP_RELEASES_PAGE_URL,
} from './constants.js';
import { VexonMcpClient } from './mcp-client.js';
import type { VexonPaths } from './paths.js';

export type DesktopPlatform = 'windows' | 'macos' | 'linux' | 'android';
export type DesktopArch = 'x64' | 'arm64';

export interface DesktopReleaseAsset {
  name: string;
  downloadUrl: string;
  sizeBytes?: number;
}

export interface DesktopReleaseInfo {
  source: 'mcp' | 'github';
  version: string;
  tagName: string;
  publishedAt?: string;
  releaseUrl: string;
  platform: DesktopPlatform;
  arch: DesktopArch;
  asset: DesktopReleaseAsset;
  installHint: string;
}

export interface DesktopDownloadResult {
  ok: true;
  release: DesktopReleaseInfo;
  filePath?: string;
  downloadedBytes?: number;
  checkOnly: boolean;
}

export interface DesktopDownloadFailure {
  ok: false;
  error: string;
  releasesPageUrl: string;
}

export type DesktopDownloadOutcome = DesktopDownloadResult | DesktopDownloadFailure;

const GithubAssetSchema = z.object({
  name: z.string().min(1),
  browser_download_url: z.string().url(),
  size: z.number().nonnegative().optional(),
});

const GithubReleaseSchema = z.object({
  tag_name: z.string().min(1),
  name: z.string().optional(),
  draft: z.boolean().optional(),
  prerelease: z.boolean().optional(),
  html_url: z.string().url().optional(),
  published_at: z.string().optional(),
  assets: z.array(GithubAssetSchema).default([]),
});

const GithubReleaseListSchema = z.array(GithubReleaseSchema);

export function normalizeDesktopPlatform(
  raw?: string,
  fallbackPlatform: NodeJS.Platform = process.platform,
): DesktopPlatform {
  const needle = raw?.trim().toLowerCase() ?? '';
  if (needle === 'win' || needle === 'win32' || needle === 'windows') return 'windows';
  if (needle === 'mac' || needle === 'macos' || needle === 'darwin' || needle === 'osx') return 'macos';
  if (needle === 'linux') return 'linux';
  if (needle === 'android' || needle === 'apk') return 'android';
  if (fallbackPlatform === 'win32') return 'windows';
  if (fallbackPlatform === 'darwin') return 'macos';
  if (fallbackPlatform === 'android') return 'android';
  return 'linux';
}

export function normalizeDesktopArch(
  raw?: string,
  fallbackArch: string = process.arch,
): DesktopArch {
  const needle = (raw?.trim() || fallbackArch).toLowerCase();
  if (
    needle === 'arm64'
    || needle === 'aarch64'
    || needle === 'apple-silicon'
    || needle === 'm1'
    || needle === 'm2'
    || needle === 'm3'
    || needle === 'm4'
  ) {
    return 'arm64';
  }
  return 'x64';
}

const IGNORED_ASSET_SUFFIXES = [
  '.blockmap',
  '.yml',
  '.yaml',
  '.sha256',
  '.sha512',
  '.sig',
  '.asc',
  '.txt',
];

function isIgnoredAsset(nameLower: string): boolean {
  return IGNORED_ASSET_SUFFIXES.some((suffix) => nameLower.endsWith(suffix));
}

function hasArm64Marker(nameLower: string): boolean {
  return /(?:^|[-_.])(arm64|aarch64)(?:[-_.]|$)/.test(nameLower);
}

function hasX64Marker(nameLower: string): boolean {
  return /(?:^|[-_.])(x64|x86_64|amd64|intel)(?:[-_.]|$)/.test(nameLower);
}

export function selectDesktopReleaseAsset(
  assets: readonly DesktopReleaseAsset[],
  platform: DesktopPlatform,
  arch: DesktopArch,
): DesktopReleaseAsset | null {
  let best: { asset: DesktopReleaseAsset; score: number } | null = null;

  for (const asset of assets) {
    const lower = asset.name.toLowerCase();
    if (isIgnoredAsset(lower)) continue;

    const isArm = hasArm64Marker(lower);
    const isX64 = hasX64Marker(lower);
    let score = -1;

    if (platform === 'windows') {
      if (lower.endsWith('.exe')) {
        if (arch === 'arm64') {
          score = isArm ? 110 : isX64 ? 40 : 60;
        } else {
          score = isArm ? 20 : isX64 ? 110 : 100;
        }
      } else if (lower.endsWith('.msi')) {
        score = arch === 'arm64' ? (isArm ? 85 : 40) : (isArm ? 15 : 80);
      } else if (lower.endsWith('.zip') && lower.includes('win')) {
        score = 45;
      }
    } else if (platform === 'macos') {
      if (lower.endsWith('.dmg')) {
        if (arch === 'arm64') {
          score = isArm ? 110 : isX64 ? 35 : 85;
        } else {
          score = isX64 ? 110 : isArm ? 20 : 85;
        }
      } else if (lower.endsWith('.zip') && (lower.includes('mac') || lower.includes('darwin'))) {
        if (arch === 'arm64') {
          score = isArm ? 75 : isX64 ? 25 : 55;
        } else {
          score = isX64 ? 75 : isArm ? 15 : 55;
        }
      }
    } else if (platform === 'linux') {
      if (lower.endsWith('.appimage')) {
        score = arch === 'arm64' ? (isArm ? 110 : isX64 ? 20 : 80) : (isX64 ? 110 : isArm ? 20 : 95);
      } else if (lower.endsWith('.deb')) {
        score = arch === 'arm64' ? (isArm ? 90 : 30) : (isArm ? 20 : 85);
      } else if (lower.endsWith('.rpm')) {
        score = arch === 'arm64' ? (isArm ? 80 : 25) : (isArm ? 15 : 75);
      }
    } else if (platform === 'android') {
      if (lower.endsWith('.apk')) {
        score = 110;
      }
    }

    if (score > 0 && (!best || score > best.score)) {
      best = { asset, score };
    }
  }

  return best?.asset ?? null;
}

export function buildInstallHint(platform: DesktopPlatform, filePath?: string): string {
  const fileLabel = filePath ?? 'the downloaded installer';
  if (platform === 'windows') {
    return `Run ${fileLabel} to install or update Vexon Desktop.`;
  }
  if (platform === 'macos') {
    return `Open ${fileLabel} and drag Vexon.app into /Applications. If macOS Gatekeeper blocks launch, run: xattr -dr com.apple.quarantine /Applications/Vexon.app`;
  }
  if (platform === 'linux') {
    return `If using AppImage, run: chmod +x "${fileLabel}" && "${fileLabel}"`;
  }
  return `Open ${fileLabel} on your Android device to install Vexon.`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function sanitizeAssetFilename(rawName: string, fallbackVersion: string, platform: DesktopPlatform): string {
  const base = [...path.basename(rawName)]
    .map((ch) => (ch.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(ch) ? '_' : ch))
    .join('')
    .trim();
  if (base && base !== '.' && base !== '..') {
    return base;
  }
  const ext = platform === 'windows' ? '.exe' : platform === 'macos' ? '.dmg' : platform === 'android' ? '.apk' : '.AppImage';
  return `Vexon-${fallbackVersion}${ext}`;
}

export async function resolveLatestDesktopRelease(params: {
  paths?: VexonPaths;
  platform?: string;
  arch?: string;
  mcpUrl?: string;
  preferMcp?: boolean;
  fetchImpl?: FetchFn;
  env?: NodeJS.ProcessEnv;
  nodePlatform?: NodeJS.Platform;
  nodeArch?: string;
  timeoutMs?: number;
}): Promise<{ ok: true; release: DesktopReleaseInfo } | DesktopDownloadFailure> {
  const fetchImpl = params.fetchImpl ?? globalThis.fetch;
  const timeoutMs = params.timeoutMs ?? 15_000;
  const platform = normalizeDesktopPlatform(params.platform, params.nodePlatform);
  const arch = normalizeDesktopArch(params.arch, params.nodeArch);

  if (params.paths && params.preferMcp !== false) {
    const config = readConfig(params.paths);
    const authTokens = resolveMcpAuthTokens(config);
    if (authTokens.length > 0) {
      const client = new VexonMcpClient({
        authTokens,
        mcpUrl: resolveEffectiveMcpUrl(config, params.mcpUrl, params.env),
        baseUrl: resolveEffectiveBaseUrl(config),
        fetchImpl,
        timeoutMs: Math.min(timeoutMs, 5_000),
      });
      const mcpRelease = await client.getLatestDesktopRelease({ os: platform, arch });
      if (mcpRelease.ok) {
        const version = mcpRelease.release.version.replace(/^(?:android-)?v/i, '');
        const tagName = mcpRelease.release.tagName ?? `v${version}`;
        const urlName = (() => {
          try {
            return path.basename(new URL(mcpRelease.release.downloadUrl).pathname);
          } catch {
            return '';
          }
        })();
        const assetName = sanitizeAssetFilename(
          mcpRelease.release.assetName || urlName,
          version,
          platform,
        );
        return {
          ok: true,
          release: {
            source: 'mcp',
            version,
            tagName,
            publishedAt: mcpRelease.release.publishedAt,
            releaseUrl: mcpRelease.release.releaseUrl ?? VEXON_DESKTOP_RELEASES_PAGE_URL,
            platform,
            arch,
            asset: {
              name: assetName,
              downloadUrl: mcpRelease.release.downloadUrl,
              sizeBytes: mcpRelease.release.sizeBytes,
            },
            installHint: buildInstallHint(platform),
          },
        };
      }
    }
  }

  const ghHeaders = {
    accept: 'application/vnd.github+json',
    'user-agent': 'vexon-cli',
  };

  const inspectRelease = (raw: z.infer<typeof GithubReleaseSchema>): DesktopReleaseInfo | null => {
    if (raw.draft) return null;
    const assets: DesktopReleaseAsset[] = raw.assets.map((a) => ({
      name: a.name,
      downloadUrl: a.browser_download_url,
      sizeBytes: a.size,
    }));
    const selected = selectDesktopReleaseAsset(assets, platform, arch);
    if (!selected) return null;
    const version = raw.tag_name.replace(/^(?:android-)?v/i, '');
    return {
      source: 'github',
      version,
      tagName: raw.tag_name,
      publishedAt: raw.published_at,
      releaseUrl: raw.html_url ?? `${VEXON_DESKTOP_RELEASES_PAGE_URL}/tag/${raw.tag_name}`,
      platform,
      arch,
      asset: selected,
      installHint: buildInstallHint(platform),
    };
  };

  let lastError = 'Could not fetch latest Vexon Desktop release from GitHub';
  try {
    const latestResp = await fetchImpl(`${VEXON_DESKTOP_RELEASES_API_URL}/latest`, {
      method: 'GET',
      headers: ghHeaders,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (latestResp.ok) {
      const parsed = GithubReleaseSchema.safeParse(await latestResp.json());
      if (parsed.success) {
        const hit = inspectRelease(parsed.data);
        if (hit) return { ok: true, release: hit };
        lastError = `Latest release ${parsed.data.tag_name} does not contain an installer for ${platform}/${arch}`;
      }
    } else {
      lastError = `GitHub releases/latest returned HTTP ${latestResp.status}`;
    }
  } catch (error) {
    lastError = error instanceof Error ? error.message : String(error);
  }

  try {
    const listResp = await fetchImpl(`${VEXON_DESKTOP_RELEASES_API_URL}?per_page=8`, {
      method: 'GET',
      headers: ghHeaders,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (listResp.ok) {
      const parsed = GithubReleaseListSchema.safeParse(await listResp.json());
      if (parsed.success) {
        for (const item of parsed.data) {
          const hit = inspectRelease(item);
          if (hit) return { ok: true, release: hit };
        }
        lastError = `No published Vexon Desktop release asset found for ${platform}/${arch}`;
      }
    }
  } catch (error) {
    lastError = error instanceof Error ? error.message : String(error);
  }

  return {
    ok: false,
    error: lastError,
    releasesPageUrl: VEXON_DESKTOP_RELEASES_PAGE_URL,
  };
}

export async function downloadLatestVexonDesktop(params: {
  paths: VexonPaths;
  platform?: string;
  arch?: string;
  destinationDir?: string;
  checkOnly?: boolean;
  mcpUrl?: string;
  preferMcp?: boolean;
  fetchImpl?: FetchFn;
  env?: NodeJS.ProcessEnv;
  nodePlatform?: NodeJS.Platform;
  nodeArch?: string;
  signal?: AbortSignal;
  onProgress?: (progress: { downloadedBytes: number; totalBytes?: number }) => void;
}): Promise<DesktopDownloadOutcome> {
  const resolved = await resolveLatestDesktopRelease({
    paths: params.paths,
    platform: params.platform,
    arch: params.arch,
    mcpUrl: params.mcpUrl,
    preferMcp: params.preferMcp,
    fetchImpl: params.fetchImpl,
    env: params.env,
    nodePlatform: params.nodePlatform,
    nodeArch: params.nodeArch,
  });

  if (!resolved.ok) {
    return resolved;
  }

  if (params.checkOnly) {
    return {
      ok: true,
      release: resolved.release,
      checkOnly: true,
    };
  }

  const fetchImpl = params.fetchImpl ?? globalThis.fetch;
  const destDir = params.destinationDir?.trim()
    ? path.resolve(params.destinationDir.trim())
    : path.join(params.paths.homeDir, 'Downloads');

  fs.mkdirSync(destDir, { recursive: true });

  const safeName = sanitizeAssetFilename(
    resolved.release.asset.name,
    resolved.release.version,
    resolved.release.platform,
  );
  const destPath = path.join(destDir, safeName);
  const partPath = `${destPath}.${process.pid}.${Date.now()}.part`;

  try {
    const response = await fetchImpl(resolved.release.asset.downloadUrl, {
      method: 'GET',
      headers: { 'user-agent': 'vexon-cli' },
      redirect: 'follow',
      signal: params.signal ?? AbortSignal.timeout(300_000),
    });

    if (!response.ok) {
      return {
        ok: false,
        error: `Failed to download ${safeName}: HTTP ${response.status}`,
        releasesPageUrl: resolved.release.releaseUrl,
      };
    }

    const headerLen = Number(response.headers.get('content-length') ?? '');
    const totalBytes = Number.isFinite(headerLen) && headerLen > 0
      ? headerLen
      : resolved.release.asset.sizeBytes;

    let downloadedBytes = 0;
    const fd = fs.openSync(partPath, 'w');
    try {
      if (response.body) {
        const reader = response.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            fs.writeSync(fd, value);
            downloadedBytes += value.byteLength;
            params.onProgress?.({ downloadedBytes, totalBytes });
          }
        }
      } else {
        const bytes = new Uint8Array(await response.arrayBuffer());
        fs.writeSync(fd, bytes);
        downloadedBytes = bytes.byteLength;
        params.onProgress?.({ downloadedBytes, totalBytes });
      }
    } finally {
      fs.closeSync(fd);
    }

    if (downloadedBytes === 0) {
      return {
        ok: false,
        error: `Downloaded file ${safeName} was empty (0 bytes)`,
        releasesPageUrl: resolved.release.releaseUrl,
      };
    }

    try {
      fs.renameSync(partPath, destPath);
    } catch {
      fs.copyFileSync(partPath, destPath);
      fs.rmSync(partPath, { force: true });
    }

    const finalRelease: DesktopReleaseInfo = {
      ...resolved.release,
      installHint: buildInstallHint(resolved.release.platform, destPath),
    };

    return {
      ok: true,
      release: finalRelease,
      filePath: destPath,
      downloadedBytes,
      checkOnly: false,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      error: `Failed to download ${safeName}: ${msg}`,
      releasesPageUrl: resolved.release.releaseUrl,
    };
  } finally {
    if (fs.existsSync(partPath)) {
      fs.rmSync(partPath, { force: true });
    }
  }
}
