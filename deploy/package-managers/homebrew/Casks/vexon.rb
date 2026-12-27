cask "vexon" do
  arch arm: "arm64", intel: "x64"

  version "1.2.6"
  sha256 arm:   "ffcc7e93cefa7eb5966b048fdc59ee198c2df8de2e4c83fd8b6269e7854e4e5b",
         intel: "c775c5c4ef0616f2339bdc4fdb33b65b2a0bf9f0ddfe43888b5f3f462b5fe1c3"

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
