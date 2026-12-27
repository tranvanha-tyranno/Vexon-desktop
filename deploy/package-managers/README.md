# Vexon Desktop Package Manager Setup (Homebrew & Winget)

Thư mục này chứa sẵn cấu hình và script cập nhật tự động cho macOS (Homebrew Tap) và Windows (Winget).

## Lệnh cài đặt cuối cùng cho người dùng

```bash
# CLI (Windows / macOS / Linux)
npm install -g vexon-cli@latest

# macOS (Homebrew Tap)
brew install --cask tranvanha-tyranno/vexon/vexon

# Windows (Winget, sau khi PR đầu tiên vào microsoft/winget-pkgs được duyệt)
winget install --id Vexon.Vexon -e
```

## 1. Kích hoạt Homebrew Tap (macOS)

1. Tạo repository public trên GitHub: `tranvanha-tyranno/homebrew-vexon`.
2. Copy thư mục `deploy/package-managers/homebrew/Casks/vexon.rb` sang `Casks/vexon.rb` trong repo `homebrew-vexon`.
3. Tạo GitHub Personal Access Token (fine-grained) có quyền **Contents: Read and write** vào repo `homebrew-vexon`.
4. Thêm secret vào repo `Vexon-desktop` (**Settings -> Secrets and variables -> Actions**):
   - Name: `HOMEBREW_TAP_TOKEN`
   - (Tùy chọn) Variable `HOMEBREW_TAP_REPO` nếu dùng tên repo tap khác `tranvanha-tyranno/homebrew-vexon`.

Từ bản release `v*` tiếp theo, workflow `.github/workflows/vexon-macos-release.yml` sẽ tự tính SHA256 của 2 file `.dmg` (`arm64`, `x64`) và push bản cập nhật `Casks/vexon.rb` sang repo tap.

## 2. Kích hoạt Winget (Windows)

1. Fork repository `https://github.com/microsoft/winget-pkgs`.
2. Copy thư mục `deploy/package-managers/winget/manifests/v/Vexon/Vexon/1.2.6/` vào `manifests/v/Vexon/Vexon/1.2.6/` trong bản fork.
3. Tạo Pull Request lên `microsoft/winget-pkgs` với tiêu đề `New package: Vexon.Vexon version 1.2.6`.
4. Sau khi PR đầu tiên được merge, tạo Personal Access Token có quyền **repo** (hoặc fine-grained PR/Contents trên bản fork `winget-pkgs`) và thêm secret `WINGET_GITHUB_TOKEN` vào repo `Vexon-desktop`.

Từ bản release `v*` tiếp theo, workflow `.github/workflows/vexon-windows-release.yml` sẽ tự mở PR cập nhật `Vexon.Vexon` lên `microsoft/winget-pkgs` qua `vedantmgoyal9/winget-releaser`.

## Tạo lại manifest thủ công

```bash
# Homebrew
node deploy/package-managers/homebrew/update-cask.mjs \
  --version 1.2.6 \
  --arm64-sha256 <sha256> \
  --x64-sha256 <sha256>

# Winget
node deploy/package-managers/winget/generate-manifests.mjs \
  --version 1.2.6 \
  --sha256 <sha256>
```
