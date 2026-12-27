import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { FetchFn } from './api.js';
import { findBinaryOnPath } from './fs-utils.js';

interface ToolSpec {
  id: 'fd' | 'rg';
  label: string;
  repo: string;
  binaryName: string;
  systemNames: readonly string[];
  tagPrefix: string;
  assetName: (version: string, plat: NodeJS.Platform, arch: NodeJS.Architecture) => string | null;
}

const GithubReleaseSchema = z.object({
  tag_name: z.string(),
});

const TOOL_SPECS: readonly ToolSpec[] = [
  {
    id: 'fd',
    label: 'fd',
    repo: 'sharkdp/fd',
    binaryName: 'fd',
    systemNames: ['fd', 'fdfind'],
    tagPrefix: 'v',
    assetName: (version, plat, arch) => {
      if (plat === 'darwin') return `fd-v${version}-${arch === 'arm64' ? 'aarch64' : 'x86_64'}-apple-darwin.tar.gz`;
      if (plat === 'linux') return `fd-v${version}-${arch === 'arm64' ? 'aarch64' : 'x86_64'}-unknown-linux-gnu.tar.gz`;
      if (plat === 'win32') return `fd-v${version}-${arch === 'arm64' ? 'aarch64' : 'x86_64'}-pc-windows-msvc.zip`;
      return null;
    },
  },
  {
    id: 'rg',
    label: 'ripgrep',
    repo: 'BurntSushi/ripgrep',
    binaryName: 'rg',
    systemNames: ['rg'],
    tagPrefix: '',
    assetName: (version, plat, arch) => {
      if (plat === 'darwin') return `ripgrep-${version}-${arch === 'arm64' ? 'aarch64' : 'x86_64'}-apple-darwin.tar.gz`;
      if (plat === 'linux') {
        return arch === 'arm64'
          ? `ripgrep-${version}-aarch64-unknown-linux-gnu.tar.gz`
          : `ripgrep-${version}-x86_64-unknown-linux-musl.tar.gz`;
      }
      if (plat === 'win32') return `ripgrep-${version}-${arch === 'arm64' ? 'aarch64' : 'x86_64'}-pc-windows-msvc.zip`;
      return null;
    },
  },
];

function psSingleQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export function extractArchive(
  archivePath: string,
  targetDir: string,
  plat: NodeJS.Platform = process.platform,
): boolean {
  const tarResult = spawnSync('tar', ['-xf', archivePath, '-C', targetDir], {
    stdio: 'pipe',
    windowsHide: true,
    timeout: 60_000,
  });
  if (!tarResult.error && tarResult.status === 0) {
    return true;
  }

  if (plat === 'win32' && archivePath.toLowerCase().endsWith('.zip')) {
    const command = `Expand-Archive -LiteralPath ${psSingleQuote(archivePath)} -DestinationPath ${psSingleQuote(targetDir)} -Force`;
    const psResult = spawnSync('powershell.exe', ['-NoProfile', '-Command', command], {
      stdio: 'pipe',
      windowsHide: true,
      timeout: 60_000,
    });
    return !psResult.error && psResult.status === 0;
  }

  return false;
}

export function cleanupStaleToolDownloads(binDir: string): number {
  if (!fs.existsSync(binDir)) return 0;
  let removed = 0;
  for (const entry of fs.readdirSync(binDir, { withFileTypes: true })) {
    const isTempDir = entry.isDirectory() && entry.name.startsWith('extract_tmp_');
    const isArchive = entry.isFile() && (entry.name.endsWith('.zip') || entry.name.endsWith('.tar.gz'));
    if (!isTempDir && !isArchive) continue;
    try {
      fs.rmSync(path.join(binDir, entry.name), { recursive: true, force: true });
      removed += 1;
    } catch {
      continue;
    }
  }
  return removed;
}

function findBinaryRecursive(rootDir: string, fileName: string): string | null {
  const stack = [rootDir];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isFile() && entry.name === fileName) return full;
      if (entry.isDirectory()) stack.push(full);
    }
  }
  return null;
}

function hasInstalledTool(spec: ToolSpec, binDir: string, env: NodeJS.ProcessEnv, plat: NodeJS.Platform): boolean {
  const ext = plat === 'win32' ? '.exe' : '';
  if (fs.existsSync(path.join(binDir, `${spec.binaryName}${ext}`))) return true;
  return spec.systemNames.some((name) => findBinaryOnPath(name, env, plat) !== null);
}

async function installOneTool(
  spec: ToolSpec,
  binDir: string,
  fetchImpl: FetchFn,
  plat: NodeJS.Platform,
  arch: NodeJS.Architecture,
  stdout: (text: string) => void,
): Promise<boolean> {
  stdout(`${spec.label} not found. Downloading...\n`);
  const apiResp = await fetchImpl(`https://api.github.com/repos/${spec.repo}/releases/latest`, {
    headers: { 'User-Agent': 'vexon-cli' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!apiResp.ok) {
    stdout(`Failed to fetch ${spec.label} release info: HTTP ${apiResp.status}\n`);
    return false;
  }
  const releaseParsed = GithubReleaseSchema.safeParse(await apiResp.json());
  if (!releaseParsed.success) {
    stdout(`Failed to parse ${spec.label} release info.\n`);
    return false;
  }

  const version = releaseParsed.data.tag_name.replace(/^v/, '');
  const assetName = spec.assetName(version, plat, arch);
  if (!assetName) return false;

  fs.mkdirSync(binDir, { recursive: true });
  const url = `https://github.com/${spec.repo}/releases/download/${spec.tagPrefix}${version}/${assetName}`;
  const archivePath = path.join(binDir, assetName);
  const extractDir = path.join(binDir, `extract_tmp_${spec.id}_${process.pid}_${Date.now()}`);
  const ext = plat === 'win32' ? '.exe' : '';
  const binaryFileName = `${spec.binaryName}${ext}`;
  const finalPath = path.join(binDir, binaryFileName);

  try {
    const dlResp = await fetchImpl(url, { signal: AbortSignal.timeout(120_000) });
    if (!dlResp.ok) {
      stdout(`Failed to download ${spec.label}: HTTP ${dlResp.status}\n`);
      return false;
    }
    const bytes = new Uint8Array(await dlResp.arrayBuffer());
    fs.writeFileSync(archivePath, bytes);
    fs.mkdirSync(extractDir, { recursive: true });

    const extracted = extractArchive(archivePath, extractDir, plat);
    if (!extracted) {
      stdout(`Failed to extract ${assetName}\n`);
      return false;
    }

    const foundBinary = findBinaryRecursive(extractDir, binaryFileName);
    if (!foundBinary) {
      stdout(`Binary ${binaryFileName} not found inside ${assetName}\n`);
      return false;
    }
    fs.copyFileSync(foundBinary, finalPath);
    if (plat !== 'win32') {
      fs.chmodSync(finalPath, 0o755);
    }
    stdout(`${spec.label} installed to ${finalPath}\n`);
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stdout(`Failed to install ${spec.label}: ${message}\n`);
    return false;
  } finally {
    fs.rmSync(archivePath, { recursive: true, force: true });
    fs.rmSync(extractDir, { recursive: true, force: true });
  }
}

export interface EnsureSearchToolsOptions {
  agentDir: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: FetchFn;
  offline?: boolean;
  stdout?: (text: string) => void;
  platform?: NodeJS.Platform;
  arch?: NodeJS.Architecture;
}

export async function ensureSearchTools(options: EnsureSearchToolsOptions): Promise<string[]> {
  const env = options.env ?? process.env;
  const plat = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const stdout = options.stdout ?? ((text: string) => { process.stdout.write(text); });
  const binDir = path.join(options.agentDir, 'bin');

  cleanupStaleToolDownloads(binDir);

  if (options.offline || plat === 'android') return [];
  const missing = TOOL_SPECS.filter((spec) => !hasInstalledTool(spec, binDir, env, plat));
  if (missing.length === 0) return [];

  const installed: string[] = [];
  for (const spec of missing) {
    const ok = await installOneTool(spec, binDir, fetchImpl, plat, arch, stdout);
    if (ok) installed.push(spec.id);
  }
  return installed;
}
