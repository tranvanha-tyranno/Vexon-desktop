#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--version' && argv[i + 1]) {
      out.version = argv[i + 1].trim().replace(/^v/, '');
      i += 1;
    } else if (token === '--sha256' && argv[i + 1]) {
      out.sha256 = argv[i + 1].trim().toUpperCase();
      i += 1;
    } else if (token === '--out-dir' && argv[i + 1]) {
      out.outDir = path.resolve(argv[i + 1]);
      i += 1;
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(args.version ?? '')) {
  throw new Error(`Invalid --version: "${args.version ?? ''}"`);
}
if (!/^[A-F0-9]{64}$/.test(args.sha256 ?? '')) {
  throw new Error(`Invalid --sha256: expected 64-char hex sha256, got "${args.sha256 ?? ''}"`);
}

const baseDir = args.outDir ?? path.resolve('deploy/package-managers/winget/manifests/v/Vexon/Vexon', args.version);
fs.mkdirSync(baseDir, { recursive: true });

const versionYaml = `# Created using Vexon Winget generator
# yaml-language-server: $schema=https://aka.ms/winget-manifest.version.1.10.0.schema.json

PackageIdentifier: Vexon.Vexon
PackageVersion: ${args.version}
DefaultLocale: en-US
ManifestType: version
ManifestVersion: 1.10.0
`;

const installerYaml = `# Created using Vexon Winget generator
# yaml-language-server: $schema=https://aka.ms/winget-manifest.installer.1.10.0.schema.json

PackageIdentifier: Vexon.Vexon
PackageVersion: ${args.version}
InstallerType: nullsoft
Scope: user
UpgradeBehavior: install
Installers:
  - Architecture: x64
    InstallerUrl: https://github.com/tranvanha-tyranno/Vexon-desktop/releases/download/v${args.version}/Vexon-${args.version}.exe
    InstallerSha256: ${args.sha256}
ManifestType: installer
ManifestVersion: 1.10.0
`;

const localeYaml = `# Created using Vexon Winget generator
# yaml-language-server: $schema=https://aka.ms/winget-manifest.defaultLocale.1.10.0.schema.json

PackageIdentifier: Vexon.Vexon
PackageVersion: ${args.version}
PackageLocale: en-US
Publisher: Vexon
PublisherUrl: https://vexonshop.shop
PublisherSupportUrl: https://github.com/tranvanha-tyranno/Vexon-desktop/issues
PackageName: Vexon
PackageUrl: https://github.com/tranvanha-tyranno/Vexon-desktop
License: MIT
LicenseUrl: https://github.com/tranvanha-tyranno/Vexon-desktop/blob/main/LICENSE
ShortDescription: Desktop workspace for AI coding agents powered by Vexon.
Description: Vexon is a desktop workspace for running, steering, and reviewing AI coding sessions with multi-provider gateway support.
Moniker: vexon
Tags:
  - ai
  - coding-agent
  - developer-tools
  - electron
  - vexon
ReleaseNotesUrl: https://github.com/tranvanha-tyranno/Vexon-desktop/releases/tag/v${args.version}
ManifestType: defaultLocale
ManifestVersion: 1.10.0
`;

fs.writeFileSync(path.join(baseDir, 'Vexon.Vexon.yaml'), versionYaml, 'utf8');
fs.writeFileSync(path.join(baseDir, 'Vexon.Vexon.installer.yaml'), installerYaml, 'utf8');
fs.writeFileSync(path.join(baseDir, 'Vexon.Vexon.locale.en-US.yaml'), localeYaml, 'utf8');
console.log(`Generated Winget manifests (${args.version}): ${baseDir}`);
