const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const afterPack = require('./after-pack.cjs');

const writeFixtureFile = (rootDir, relativePath) => {
  const fullPath = path.join(rootDir, relativePath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, '');
  return fullPath;
};

test('after-pack exports the electron-builder hook function', () => {
  assert.equal(typeof afterPack, 'function');
});

test('collectAdhocMacBinaries includes unpacked native binaries and excludes JS helpers', () => {
  const resourcesPath = fs.mkdtempSync(path.join(os.tmpdir(), 'vexon-after-pack-'));
  try {
    const ptyNode = writeFixtureFile(resourcesPath, 'app.asar.unpacked/node_modules/node-pty/prebuilds/darwin-arm64/pty.node');
    const spawnHelper = writeFixtureFile(resourcesPath, 'app.asar.unpacked/node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper');
    writeFixtureFile(resourcesPath, 'app.asar.unpacked/node_modules/@openchamber/web/build/server/lib/git/credential-helper.js');
    const libNative = writeFixtureFile(resourcesPath, 'opencode-server/libnative.dylib');
    const opencodePty = writeFixtureFile(resourcesPath, 'opencode-server/opencode-pty');
    const ripgrep = writeFixtureFile(resourcesPath, 'ripgrep/rg');

    const collected = afterPack.collectAdhocMacBinaries(resourcesPath).sort();
    const expected = [ptyNode, spawnHelper, libNative, opencodePty, ripgrep].sort();
    assert.deepEqual(collected, expected);
  } finally {
    fs.rmSync(resourcesPath, { recursive: true, force: true });
  }
});

test('collectAdhocMacBinaries returns empty array when resource directories are missing', () => {
  const resourcesPath = fs.mkdtempSync(path.join(os.tmpdir(), 'vexon-after-pack-empty-'));
  try {
    assert.deepEqual(afterPack.collectAdhocMacBinaries(resourcesPath), []);
  } finally {
    fs.rmSync(resourcesPath, { recursive: true, force: true });
  }
});
