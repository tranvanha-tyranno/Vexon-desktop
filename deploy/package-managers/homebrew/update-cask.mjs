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
    } else if (token === '--arm64-sha256' && argv[i + 1]) {
      out.arm64Sha = argv[i + 1].trim().toLowerCase();
      i += 1;
    } else if (token === '--x64-sha256' && argv[i + 1]) {
      out.x64Sha = argv[i + 1].trim().toLowerCase();
      i += 1;
    } else if (token === '--output' && argv[i + 1]) {
      out.output = path.resolve(argv[i + 1]);
      i += 1;
    }
  }
  return out;
}

function assertSha256(value, label) {
  if (!/^[a-f0-9]{64}$/.test(value ?? '')) {
    throw new Error(`Invalid ${label}: expected 64-char hex sha256, got "${value ?? ''}"`);
  }
}

export function renderCask({ version, arm64Sha, x64Sha }) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version ?? '')) {
    throw new Error(`Invalid version: "${version ?? ''}"`);
  }
  assertSha256(arm64Sha, '--arm64-sha256');
  assertSha256(x64Sha, '--x64-sha256');

  return `cask "vexon" do
  arch arm: "arm64", intel: "x64"

  version "${version}"
  sha256 arm:   "${arm64Sha}",
         intel: "${x64Sha}"

  url "https://github.com/tranvanha-tyranno/Vexon-desktop/releases/download/v#{version}/Vexon-#{version}-mac-#{arch}.dmg"
  name "Vexon"
  desc "Desktop workspace for AI coding agents powered by Vexon"
  homepage "https://vexonshop.shop"

  livecheck do
    url :url
    strategy :github_latest
  end

  depends_on macos: ">= :ventura"

  app "Vexon.app"

  postflight do
    system_command "/usr/bin/xattr",
                   args:         ["-dr", "com.apple.quarantine", "#{appdir}/Vexon.app"],
                   must_succeed: false
  end

  zap trash: [
    "~/.config/vexon",
    "~/Library/Application Support/vexon-desktop",
    "~/Library/Caches/vexon-desktop",
    "~/Library/Logs/Vexon",
    "~/Library/Preferences/shop.vexon.desktop.plist",
    "~/Library/Saved Application State/shop.vexon.desktop.savedState",
  ]
end
`;
}

const args = parseArgs(process.argv.slice(2));
const outputPath = args.output ?? path.resolve('deploy/package-managers/homebrew/Casks/vexon.rb');
const content = renderCask(args);
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, content, 'utf8');
console.log(`Updated Homebrew cask: ${outputPath}`);
