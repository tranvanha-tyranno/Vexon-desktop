const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { Arch } = require('electron-builder');
const { setExecutableUuid } = require('./macos-executable-uuid.cjs');
const { verifyPackagedAppContents } = require('./packaged-app-contents.cjs');

const ADHOC_SIGN_BASENAMES = new Set(['rg', 'opencode-pty', 'spawn-helper']);
const ADHOC_SIGN_RESOURCE_DIRS = ['app.asar.unpacked', 'opencode-server', 'ripgrep'];

const collectMacResourcesToSign = (rootDir) => {
  if (!fs.existsSync(rootDir)) return [];
  const results = [];
  const stack = [rootDir];
  while (stack.length > 0) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (
        entry.isFile() &&
        (entry.name.endsWith('.node') || entry.name.endsWith('.dylib') || ADHOC_SIGN_BASENAMES.has(entry.name))
      ) {
        results.push(fullPath);
      }
    }
  }
  return results;
};

const collectAdhocMacBinaries = (resourcesPath) => (
  ADHOC_SIGN_RESOURCE_DIRS.flatMap((dirName) => collectMacResourcesToSign(path.join(resourcesPath, dirName)))
);

const afterPack = (context) => {
  const { appInfo } = context.packager;
  const appBundlePath = path.join(context.appOutDir, `${appInfo.productFilename}.app`);
  const contentsPath = path.join(appBundlePath, 'Contents');
  const resourcesPath = context.electronPlatformName === 'darwin'
    ? path.join(contentsPath, 'Resources')
    : path.join(context.appOutDir, 'resources');
  verifyPackagedAppContents(resourcesPath, { platform: context.electronPlatformName, arch: Arch[context.arch] });
  if (context.electronPlatformName !== 'darwin') return;

  const iconsDir = process.env.OPENCHAMBER_DESKTOP_CHANNEL === 'canary' ? 'icons-canary' : 'icons';
  const sourceAssetsPath = path.join(__dirname, '..', 'resources', iconsDir, 'Assets.car');
  if (fs.existsSync(sourceAssetsPath)) {
    fs.copyFileSync(sourceAssetsPath, path.join(resourcesPath, 'Assets.car'));
  }

  const executablePath = path.join(contentsPath, 'MacOS', appInfo.productFilename);
  setExecutableUuid(executablePath, appInfo.id);

  const shouldAdhocSign = !process.env.CSC_LINK || process.env.VEXON_ADHOC_SIGN === '1';
  if (shouldAdhocSign) {
    for (const binaryPath of collectAdhocMacBinaries(resourcesPath)) {
      execFileSync('codesign', ['--force', '--sign', '-', binaryPath], { stdio: 'inherit' });
    }
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', appBundlePath], { stdio: 'inherit' });
    execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appBundlePath], { stdio: 'inherit' });
  } else if (context.arch === Arch.arm64) {
    execFileSync('codesign', ['--force', '--sign', '-', executablePath], { stdio: 'inherit' });
  }
};

afterPack.collectMacResourcesToSign = collectMacResourcesToSign;
afterPack.collectAdhocMacBinaries = collectAdhocMacBinaries;
module.exports = afterPack;
