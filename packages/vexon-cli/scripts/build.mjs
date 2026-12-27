import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const cliRoot = fileURLToPath(new URL('../', import.meta.url));
const outDir = path.join(cliRoot, 'dist');
const require = createRequire(import.meta.url);

fs.rmSync(outDir, { recursive: true, force: true });

const result = await Bun.build({
  entrypoints: [path.join(cliRoot, 'src', 'index.ts')],
  outdir: outDir,
  target: 'node',
  format: 'esm',
  splitting: false,
  minify: true,
  sourcemap: 'none',
  external: ['@mariozechner/*'],
  naming: {
    entry: '[name].mjs',
  },
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

const piPkgDir = path.dirname(require.resolve('@mariozechner/pi-coding-agent/package.json'));
const piDist = path.join(piPkgDir, 'dist');

const copyFileIfExists = (rel) => {
  const src = path.join(piDist, rel);
  if (!fs.existsSync(src)) return;
  const dst = path.join(outDir, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
};

const copyDirIfExists = (rel) => {
  const src = path.join(piDist, rel);
  if (!fs.existsSync(src)) return;
  const dst = path.join(outDir, rel);
  fs.cpSync(src, dst, { recursive: true });
};

for (const file of [
  'modes/interactive/theme/dark.json',
  'modes/interactive/theme/light.json',
  'modes/interactive/theme/theme-schema.json',
  'core/export-html/template.html',
  'core/export-html/template.css',
  'core/export-html/template.js',
]) {
  copyFileIfExists(file);
}
copyDirIfExists('core/export-html/vendor');
copyDirIfExists('modes/interactive/assets');

const vexonThemeDir = path.join(cliRoot, 'themes');
const outThemeDir = path.join(outDir, 'modes', 'interactive', 'theme');
for (const file of ['dark.json', 'light.json']) {
  const src = path.join(vexonThemeDir, file);
  if (fs.existsSync(src)) {
    fs.mkdirSync(outThemeDir, { recursive: true });
    fs.copyFileSync(src, path.join(outThemeDir, file));
  }
}

const files = [];
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name !== 'checksums.txt') files.push(full);
  }
};
walk(outDir);
files.sort();

const lines = files.map((file) => {
  const rel = path.relative(outDir, file).replace(/\\/g, '/');
  const hash = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  return `${hash}  ${rel}`;
});
fs.writeFileSync(path.join(outDir, 'checksums.txt'), `${lines.join('\n')}\n`, 'utf8');

if (process.platform !== 'win32') {
  fs.chmodSync(path.join(cliRoot, 'bin', 'vexon.mjs'), 0o755);
}

console.log(`Built vexon-cli (${files.length} files): ${outDir}`);
