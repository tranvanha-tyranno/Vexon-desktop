import { afterEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FetchFn } from './api.js';
import { cleanupStaleToolDownloads, ensureSearchTools } from './tools-bootstrap.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('tools-bootstrap', () => {
  test('cleanupStaleToolDownloads removes temp dirs and archives while keeping binaries', () => {
    const binDir = makeTempDir('vexon-bin-clean-');
    fs.mkdirSync(path.join(binDir, 'extract_tmp_fd_123'), { recursive: true });
    fs.writeFileSync(path.join(binDir, 'fd-v10.5.2.zip'), 'stale');
    fs.writeFileSync(path.join(binDir, 'ripgrep-16.0.0.tar.gz'), 'stale');
    fs.writeFileSync(path.join(binDir, 'fd.exe'), 'keep');
    fs.writeFileSync(path.join(binDir, 'rg.exe'), 'keep');

    const removed = cleanupStaleToolDownloads(binDir);
    expect(removed).toBe(3);
    expect(fs.existsSync(path.join(binDir, 'fd.exe'))).toBe(true);
    expect(fs.existsSync(path.join(binDir, 'rg.exe'))).toBe(true);
    expect(fs.existsSync(path.join(binDir, 'fd-v10.5.2.zip'))).toBe(false);
    expect(fs.existsSync(path.join(binDir, 'extract_tmp_fd_123'))).toBe(false);
  });

  test('ensureSearchTools skips downloads in offline mode', async () => {
    const agentDir = makeTempDir('vexon-agent-offline-');
    let called = false;
    const fetchImpl: FetchFn = async () => {
      called = true;
      return new Response('nope', { status: 500 });
    };
    const installed = await ensureSearchTools({
      agentDir,
      env: { PATH: '' },
      fetchImpl,
      offline: true,
      stdout: () => undefined,
    });
    expect(installed).toEqual([]);
    expect(called).toBe(false);
  });

  test('ensureSearchTools extracts archive natively and installs missing binaries', async () => {
    const agentDir = makeTempDir('vexon-agent-dl-');
    const stageDir = makeTempDir('vexon-stage-');
    const plat: NodeJS.Platform = process.platform === 'win32' ? 'win32' : 'linux';
    const ext = plat === 'win32' ? '.exe' : '';
    const archiveExt = plat === 'win32' ? '.zip' : '.tar.gz';

    const fdBin = path.join(stageDir, `fd${ext}`);
    const rgBin = path.join(stageDir, `rg${ext}`);
    fs.writeFileSync(fdBin, 'fake-fd-binary');
    fs.writeFileSync(rgBin, 'fake-rg-binary');

    const fdArchive = path.join(stageDir, `fd${archiveExt}`);
    const rgArchive = path.join(stageDir, `rg${archiveExt}`);
    const tarFlags = plat === 'win32' ? ['-a', '-cf'] : ['-czf'];
    expect(spawnSync('tar', [...tarFlags, fdArchive, '-C', stageDir, `fd${ext}`]).status).toBe(0);
    expect(spawnSync('tar', [...tarFlags, rgArchive, '-C', stageDir, `rg${ext}`]).status).toBe(0);

    const fdBytes = fs.readFileSync(fdArchive);
    const rgBytes = fs.readFileSync(rgArchive);

    const fetchImpl: FetchFn = async (url) => {
      if (url.includes('/releases/latest')) {
        return new Response(JSON.stringify({ tag_name: 'v1.0.0' }), { status: 200 });
      }
      if (url.includes('sharkdp/fd')) {
        return new Response(fdBytes, { status: 200 });
      }
      return new Response(rgBytes, { status: 200 });
    };

    const installed = await ensureSearchTools({
      agentDir,
      env: { PATH: '' },
      fetchImpl,
      platform: plat,
      arch: 'x64',
      stdout: () => undefined,
    });
    expect(installed).toEqual(['fd', 'rg']);
    expect(fs.readFileSync(path.join(agentDir, 'bin', `fd${ext}`), 'utf8')).toBe('fake-fd-binary');
    expect(fs.readFileSync(path.join(agentDir, 'bin', `rg${ext}`), 'utf8')).toBe('fake-rg-binary');
  });
});
