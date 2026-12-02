#!/usr/bin/env bash
set -euo pipefail

REPO="tranvanha-tyranno/Vexon-desktop"
APP_NAME="Vexon.app"

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "Error: This installer is for macOS only." >&2
  exit 1
fi

RAW_ARCH="$(uname -m)"
case "$RAW_ARCH" in
  arm64|aarch64)
    ARCH="arm64"
    ;;
  x86_64|amd64)
    ARCH="x64"
    ;;
  *)
    echo "Error: Unsupported macOS architecture: $RAW_ARCH" >&2
    exit 1
    ;;
esac

if [[ -n "${VEXON_VERSION:-}" ]]; then
  TAG="v${VEXON_VERSION#v}"
else
  RELEASE_JSON="$(curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest")"
  TAG="$(printf '%s\n' "$RELEASE_JSON" | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
  if [[ -z "$TAG" ]]; then
    echo "Error: Could not resolve latest Vexon release tag from GitHub." >&2
    exit 1
  fi
fi

VERSION="${TAG#v}"
DMG_NAME="Vexon-${VERSION}-mac-${ARCH}.dmg"
DMG_URL="https://github.com/${REPO}/releases/download/${TAG}/${DMG_NAME}"

TMP_DIR="$(mktemp -d)"
MOUNT_DIR="${TMP_DIR}/mnt"
DMG_PATH="${TMP_DIR}/${DMG_NAME}"
mkdir -p "$MOUNT_DIR"

cleanup() {
  if mount | grep -Fq "on ${MOUNT_DIR} "; then
    hdiutil detach "$MOUNT_DIR" -quiet >/dev/null 2>&1 || hdiutil detach "$MOUNT_DIR" -force -quiet >/dev/null 2>&1 || true
  fi
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

echo "Downloading Vexon ${VERSION} (${ARCH})..."
curl -fL --progress-bar "$DMG_URL" -o "$DMG_PATH"

echo "Mounting ${DMG_NAME}..."
hdiutil attach "$DMG_PATH" -nobrowse -readonly -mountpoint "$MOUNT_DIR" -quiet

SRC_APP="${MOUNT_DIR}/${APP_NAME}"
if [[ ! -d "$SRC_APP" ]]; then
  echo "Error: ${APP_NAME} not found inside ${DMG_NAME}." >&2
  exit 1
fi

# Quit Vexon if it is currently running so the replacement is clean.
osascript -e 'tell application "Vexon" to quit' >/dev/null 2>&1 || true
sleep 1

DEST_DIR="/Applications"
DEST_APP="${DEST_DIR}/${APP_NAME}"

install_app() {
  local target_dir="$1"
  local target_app="${target_dir}/${APP_NAME}"
  mkdir -p "$target_dir"
  rm -rf "$target_app"
  ditto "$SRC_APP" "$target_app"
  xattr -dr com.apple.quarantine "$target_app" >/dev/null 2>&1 || true
  DEST_APP="$target_app"
}

if [[ -w "$DEST_DIR" ]]; then
  echo "Installing to ${DEST_APP}..."
  install_app "$DEST_DIR"
elif command -v sudo >/dev/null 2>&1 && [[ -t 0 || -t 1 ]]; then
  echo "Installing to ${DEST_APP} (administrator password may be requested)..."
  if sudo rm -rf "$DEST_APP" && sudo ditto "$SRC_APP" "$DEST_APP"; then
    sudo xattr -dr com.apple.quarantine "$DEST_APP" >/dev/null 2>&1 || true
  else
    echo "Falling back to ${HOME}/Applications..."
    install_app "${HOME}/Applications"
  fi
else
  echo "Installing to ${HOME}/Applications/${APP_NAME}..."
  install_app "${HOME}/Applications"
fi

hdiutil detach "$MOUNT_DIR" -quiet >/dev/null 2>&1 || true

echo "Vexon ${VERSION} installed at ${DEST_APP}."
echo "Launching Vexon..."
open -a "$DEST_APP"
