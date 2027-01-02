import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FetchFn } from './api.js';
import {
  downloadLatestVexonDesktop,
  selectDesktopReleaseAsset,
  type DesktopReleaseAsset,
} from './desktop-download.js';
import { resolveVexonPaths } from './paths.js';

const tempDirs: string[] = [];

function makeSandbox() {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vexon-cli-dl-'));
  tempDirs.push(homeDir);
  return { homeDir, paths: resolveVexonPaths({}, homeDir) };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Vexon Desktop release asset matching and downloader', () => {
  test('selects the right installer asset per OS and arch while ignoring blockmaps and yml manifests', () => {
    const assets: DesktopReleaseAsset[] = [
      { name: 'latest.yml', downloadUrl: 'https://example.com/latest.yml' },
      { name: 'Vexon-1.3.0.exe.blockmap', downloadUrl: 'https://example.com/Vexon-1.3.0.exe.blockmap' },
      { name: 'Vexon-1.3.0.exe', downloadUrl: 'https://example.com/Vexon-1.3.0.exe' },
      { name: 'Vexon-1.3.0-mac-arm64.dmg', downloadUrl: 'https://example.com/Vexon-1.3.0-mac-arm64.dmg' },
      { name: 'Vexon-1.3.0-mac-arm64.zip', downloadUrl: 'https://example.com/Vexon-1.3.0-mac-arm64.zip' },
      { name: 'Vexon-1.3.0-mac-x64.dmg', downloadUrl: 'https://example.com/Vexon-1.3.0-mac-x64.dmg' },
      { name: 'Vexon-1.3.0-linux-x64.AppImage', downloadUrl: 'https://example.com/Vexon-1.3.0-linux-x64.AppImage' },
      { name: 'Vexon-1.3.0-linux-x64.deb', downloadUrl: 'https://example.com/Vexon-1.3.0-linux-x64.deb' },
      { name: 'Vexon-1.3.0-android.apk', downloadUrl: 'https://example.com/Vexon-1.3.0-android.apk' },
    ];

    expect(selectDesktopReleaseAsset(assets, 'windows', 'x64')?.name).toBe('Vexon-1.3.0.exe');
    expect(selectDesktopReleaseAsset(assets, 'macos', 'arm64')?.name).toBe('Vexon-1.3.0-mac-arm64.dmg');
    expect(selectDesktopReleaseAsset(assets, 'macos', 'x64')?.name).toBe('Vexon-1.3.0-mac-x64.dmg');
    expect(selectDesktopReleaseAsset(assets, 'linux', 'x64')?.name).toBe('Vexon-1.3.0-linux-x64.AppImage');
    expect(selectDesktopReleaseAsset(assets, 'android', 'arm64')?.name).toBe('Vexon-1.3.0-android.apk');
  });

  test('downloads latest installer into ~/Downloads atomically and leaves no .part file', async () => {
    const { homeDir, paths } = makeSandbox();
    const binaryBody = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
    const fetchImpl: FetchFn = async (url) => {
      if (url.endsWith('/releases/latest')) {
        return Response.json({
          tag_name: 'v1.3.5',
          html_url: 'https://github.com/tranvanha-tyranno/Vexon-desktop/releases/tag/v1.3.5',
          published_at: '2026-12-31T00:00:00Z',
          assets: [
            {
              name: 'Vexon-1.3.5.exe',
              browser_download_url: 'https://github.com/tranvanha-tyranno/Vexon-desktop/releases/download/v1.3.5/Vexon-1.3.5.exe',
              size: binaryBody.byteLength,
            },
          ],
        });
      }
      if (url.endsWith('/Vexon-1.3.5.exe')) {
        return new Response(binaryBody, {
          status: 200,
          headers: { 'content-length': String(binaryBody.byteLength) },
        });
      }
      return new Response('missing', { status: 404 });
    };

    const progressUpdates: number[] = [];
    const outcome = await downloadLatestVexonDesktop({
      paths,
      platform: 'windows',
      arch: 'x64',
      preferMcp: false,
      fetchImpl,
      onProgress: ({ downloadedBytes }) => progressUpdates.push(downloadedBytes),
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.release.version).toBe('1.3.5');
    expect(outcome.downloadedBytes).toBe(binaryBody.byteLength);
    expect(outcome.filePath).toBe(path.join(homeDir, 'Downloads', 'Vexon-1.3.5.exe'));
    expect(fs.existsSync(outcome.filePath!)).toBe(true);
    expect(fs.readFileSync(outcome.filePath!)).toEqual(Buffer.from(binaryBody));
    expect(progressUpdates.at(-1)).toBe(binaryBody.byteLength);

    const files = fs.readdirSync(path.join(homeDir, 'Downloads'));
    expect(files).toEqual(['Vexon-1.3.5.exe']);
  });

  test('falls back to /releases?per_page=8 when latest release is missing the requested platform asset', async () => {
    const { paths } = makeSandbox();
    const fetchImpl: FetchFn = async (url) => {
      if (url.endsWith('/releases/latest')) {
        return Response.json({
          tag_name: 'v1.4.0',
          assets: [{ name: 'Vexon-1.4.0.exe', browser_download_url: 'https://example.com/Vexon-1.4.0.exe' }],
        });
      }
      if (url.includes('/releases?per_page=')) {
        return Response.json([
          {
            tag_name: 'v1.4.0',
            assets: [{ name: 'Vexon-1.4.0.exe', browser_download_url: 'https://example.com/Vexon-1.4.0.exe' }],
          },
          {
            tag_name: 'v1.3.9',
            assets: [{ name: 'Vexon-1.3.9-mac-arm64.dmg', browser_download_url: 'https://example.com/Vexon-1.3.9-mac-arm64.dmg' }],
          },
        ]);
      }
      return new Response('missing', { status: 404 });
    };

    const check = await downloadLatestVexonDesktop({
      paths,
      platform: 'macos',
      arch: 'arm64',
      checkOnly: true,
      preferMcp: false,
      fetchImpl,
    });

    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.checkOnly).toBe(true);
    expect(check.release.version).toBe('1.3.9');
    expect(check.release.asset.name).toBe('Vexon-1.3.9-mac-arm64.dmg');
    expect(check.filePath).toBeUndefined();
  });

  test('normalizes android-v* release tags to semver version strings', async () => {
    const { paths } = makeSandbox();
    const fetchImpl: FetchFn = async (url) => {
      if (url.endsWith('/releases/latest')) {
        return Response.json({
          tag_name: 'android-v1.3.1',
          assets: [
            { name: 'Vexon-1.3.1-android.apk', browser_download_url: 'https://example.com/Vexon-1.3.1-android.apk', size: 55123305 },
          ],
        });
      }
      return new Response('missing', { status: 404 });
    };

    const check = await downloadLatestVexonDesktop({
      paths,
      platform: 'android',
      checkOnly: true,
      preferMcp: false,
      fetchImpl,
    });
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.release.version).toBe('1.3.1');
    expect(check.release.tagName).toBe('android-v1.3.1');
    expect(check.release.platform).toBe('android');
    expect(check.release.asset.name).toBe('Vexon-1.3.1-android.apk');
  });

  test('cleans up partial temp file when binary download fails', async () => {
    const { homeDir, paths } = makeSandbox();
    const fetchImpl: FetchFn = async (url) => {
      if (url.endsWith('/releases/latest')) {
        return Response.json({
          tag_name: 'v1.3.5',
          assets: [{ name: 'Vexon-1.3.5.exe', browser_download_url: 'https://example.com/Vexon-1.3.5.exe' }],
        });
      }
      return new Response('server error', { status: 500 });
    };

    const failed = await downloadLatestVexonDesktop({
      paths,
      platform: 'windows',
      arch: 'x64',
      preferMcp: false,
      fetchImpl,
    });
    expect(failed.ok).toBe(false);
    const downloadsDir = path.join(homeDir, 'Downloads');
    expect(fs.readdirSync(downloadsDir)).toEqual([]);
  });
});
