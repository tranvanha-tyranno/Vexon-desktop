import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const cliRoot = fileURLToPath(new URL('../', import.meta.url));
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vexon-cli-pack-check-'));
const prefixDir = path.join(tempRoot, 'prefix');
const homeDir = path.join(tempRoot, 'home');
const vexonHome = path.join(homeDir, '.vexon');

const runCmd = (command, args, cwd, extraEnv = {}) => {
  const useShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(command);
  return execFileSync(command, args, {
    cwd,
    encoding: 'utf8',
    shell: useShell,
    windowsHide: true,
    env: { ...process.env, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
};

const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';

try {
  fs.mkdirSync(prefixDir, { recursive: true });
  fs.mkdirSync(vexonHome, { recursive: true });

  const manifest = JSON.parse(fs.readFileSync(path.join(cliRoot, 'package.json'), 'utf8'));
  if (!manifest.dependencies?.['@mariozechner/pi-coding-agent']) {
    throw new Error('Missing @mariozechner/pi-coding-agent in dependencies');
  }

  const packOut = runCmd(npmBin, ['pack', '--pack-destination', tempRoot], cliRoot).trim();
  const tgzName = packOut.split(/\r?\n/).map((l) => l.trim()).find((l) => l.endsWith('.tgz'));
  if (!tgzName) throw new Error(`npm pack produced no tarball: ${packOut}`);
  const tgzPath = path.resolve(tempRoot, tgzName);

  runCmd(npmBin, ['install', '-g', '--prefix', prefixDir, '--no-audit', '--no-fund', tgzPath], tempRoot);

  const binDir = process.platform === 'win32' ? prefixDir : path.join(prefixDir, 'bin');
  const testEnv = {
    VEXON_HOME: vexonHome,
    VEXON_TEST_HOME: homeDir,
    VEXON_CODING_AGENT_DIR: path.join(vexonHome, 'agent'),
    PI_OFFLINE: '1',
  };

  for (const binName of ['vexon', 'vexon-cli']) {
    const exe = process.platform === 'win32' ? path.join(binDir, `${binName}.cmd`) : path.join(binDir, binName);
    if (!fs.existsSync(exe)) {
      throw new Error(`Installed shim not found: ${exe}`);
    }

    const version = runCmd(exe, ['--version'], tempRoot, testEnv).trim();
    if (version !== manifest.version) {
      throw new Error(`${binName} --version returned "${version}", expected "${manifest.version}"`);
    }

    const help = runCmd(exe, ['--help'], tempRoot, testEnv);
    if (!help.includes('vexon-cli')) {
      throw new Error(`${binName} --help did not print Vexon usage`);
    }

    const statusJson = JSON.parse(runCmd(exe, ['status', '--json'], tempRoot, testEnv));
    if (statusJson.cliVersion !== manifest.version) {
      throw new Error(`${binName} status --json expected cliVersion ${manifest.version}, got ${statusJson.cliVersion}`);
    }
    if (statusJson.baseUrl !== 'https://api.vexon.ai.vn/v1') {
      throw new Error(`${binName} status --json expected baseUrl https://api.vexon.ai.vn/v1, got ${statusJson.baseUrl}`);
    }

    const setupListJson = JSON.parse(runCmd(exe, ['setup', 'list', '--json'], tempRoot, testEnv));
    if (!setupListJson.ok || !Array.isArray(setupListJson.clients) || setupListJson.clients.length === 0) {
      throw new Error(`${binName} setup list --json returned invalid clients payload`);
    }

    const configJson = JSON.parse(runCmd(exe, ['config', '--json'], tempRoot, testEnv));
    if (!configJson.ok || configJson.baseUrl !== 'https://api.vexon.ai.vn/v1' || configJson.mcpUrl !== 'https://api.vexon.ai.vn/mcp') {
      throw new Error(`${binName} config --json expected vexon.ai.vn URLs, got ${JSON.stringify(configJson)}`);
    }

    let doctorOut = '';
    try {
      doctorOut = runCmd(exe, ['doctor', '--offline', '--json'], tempRoot, testEnv);
    } catch (error) {
      doctorOut = String(error.stdout ?? '');
    }
    const doctorJson = JSON.parse(doctorOut);
    if (doctorJson.cliVersion !== manifest.version) {
      throw new Error(`${binName} doctor --offline --json missing cliVersion`);
    }

    const listModels = runCmd(exe, ['--list-models'], tempRoot, testEnv);
    if (typeof listModels !== 'string') {
      throw new Error(`${binName} --list-models did not return output`);
    }
  }

  console.log(`Packed install verified: ${tgzName} (vexon + vexon-cli + Pi engine boot cleanly under Node)`);
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
