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

# Pick the right asset URL without needing jq.
if [ "$OS" = "darwin" ]; then
  case "$ARCH" in
    arm64)      PATTERN='arm64.*\.dmg$' ;;
    x86_64)     PATTERN='x64.*\.dmg$' ;;
    *) die "Unsupported macOS architecture: $ARCH" ;;
  esac
else
  PATTERN='.*x86_64.*\.AppImage$'
fi

ASSET_URL=$(printf '%s' "$RELEASE_JSON" | grep -o '"browser_download_url": *"[^"]*"' \
  | sed 's/.*"\(https[^"]*\)"/\1/' | grep -E "$PATTERN" | head -1)

[ -n "$ASSET_URL" ] || die "No release asset matching '$PATTERN' found. Has v0.1.0 been built yet? (Push a tag to trigger the build workflow.)"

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
  mv "$TMP/asset" "$INSTALL_DIR/sys-hub"
  chmod +x "$INSTALL_DIR/sys-hub"
  trap - EXIT
  say "Installed to $INSTALL_DIR/sys-hub"
  case ":$PATH:" in
    *":$INSTALL_DIR:"*) say "Run it with:  sys-hub" ;;
    *) say "Add ~/.local/bin to your PATH, then run:  sys-hub" ;;
  esac
fi

say "Done. Enjoy SysHub ✦"