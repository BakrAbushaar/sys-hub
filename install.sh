#!/usr/bin/env sh
# SysHub one-line installer for macOS & Linux.
#   curl -fsSL https://raw.githubusercontent.com/BakrAbushaar/sys-hub/main/install.sh | sh
set -e

REPO="BakrAbushaar/sys-hub"

say() { printf '\033[1;35m==>\033[0m %s\n' "$1"; }
die() { printf '\033[1;31merror:\033[0m %s\n' "$1" >&2; exit 1; }

command -v curl >/dev/null 2>&1 || die "curl is required but not installed."

OS=$(uname -s | tr '[:upper:]' '[:lower:]')
ARCH=$(uname -m)

case "$OS" in
  darwin) ;;
  linux)  ;;
  *) die "Unsupported OS: $OS (Windows users: run install.ps1 instead)" ;;
esac

say "Detecting latest SysHub release…"
RELEASE_JSON=$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" \
  || die "Could not reach the GitHub API. Is there internet?")

# Pick the right asset URL without needing jq. Tauri names them
# SysHub_<ver>_aarch64.dmg / _x64.dmg (macOS) and SysHub_<ver>_amd64.AppImage (Linux).
if [ "$OS" = "darwin" ]; then
  case "$ARCH" in
    arm64)  PATTERN='_aarch64\.dmg$'; FALLBACK='\.dmg$' ;;
    x86_64) PATTERN='_x64\.dmg$';     FALLBACK='\.dmg$' ;;
    *) die "Unsupported macOS architecture: $ARCH" ;;
  esac
else
  case "$ARCH" in
    x86_64)        PATTERN='_amd64\.AppImage$';   FALLBACK='\.AppImage$' ;;
    aarch64|arm64) PATTERN='_aarch64\.AppImage$'; FALLBACK='_aarch64\.AppImage$' ;;
    *) die "Unsupported Linux architecture: $ARCH" ;;
  esac
fi

pick_asset() {
  printf '%s' "$RELEASE_JSON" | grep -o '"browser_download_url": *"[^"]*"' \
    | sed 's/.*"\(https[^"]*\)"/\1/' | grep -E "$1" | head -1
}

ASSET_URL=$(pick_asset "$PATTERN")
[ -n "$ASSET_URL" ] || ASSET_URL=$(pick_asset "$FALLBACK")

[ -n "$ASSET_URL" ] || die "No release asset matching '$PATTERN' (or fallback '$FALLBACK') found. Has the build workflow run yet? (Push a v* tag to trigger it.)"

VERSION=$(printf '%s' "$RELEASE_JSON" | grep -o '"tag_name": *"[^"]*"' | head -1 | sed 's/.*"\(v[^"]*\)"/\1/')
say "Installing SysHub $VERSION ($OS/$ARCH)…"

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
curl -fL --progress-bar -o "$TMP/asset" "$ASSET_URL" || die "Download failed."

if [ "$OS" = "darwin" ]; then
  MOUNT=$(hdiutil attach "$TMP/asset" -nobrowse -readonly | grep '/Volumes/' | sed 's/.*\(\/Volumes\/.*\)/\1/')
  APP=$(ls -d "$MOUNT"/*.app | head -1)
  [ -n "$APP" ] || die "No .app found inside the disk image."
  rm -rf "/Applications/SysHub.app"
  cp -R "$APP" /Applications/
  hdiutil detach "$MOUNT" -quiet
  xattr -dr com.apple.quarantine /Applications/SysHub.app 2>/dev/null || true
  say "Installed to /Applications/SysHub.app — launch it from Launchpad."
else
  INSTALL_DIR="$HOME/.local/bin"
  mkdir -p "$INSTALL_DIR"
  mv "$TMP/asset" "$INSTALL_DIR/syshub"
  chmod +x "$INSTALL_DIR/syshub"
  rm -f "$INSTALL_DIR/sys-hub" # name used by the old Electron build
  trap - EXIT
  say "Installed to $INSTALL_DIR/syshub"
  case ":$PATH:" in
    *":$INSTALL_DIR:"*) say "Run it with:  syshub   (on a server, share its stats with:  syshub --agent)" ;;
    *) say "Add ~/.local/bin to your PATH, then run:  syshub" ;;
  esac
fi

say "Done. Enjoy SysHub ✦"