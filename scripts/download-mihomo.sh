#!/usr/bin/env bash
set -euo pipefail

# Download latest MetaCubeX/mihomo binary for the target triple into src-tauri/binaries/
# Usage:
#   ./scripts/download-mihomo.sh                              # auto-detect current host
#   ./scripts/download-mihomo.sh aarch64-apple-darwin         # macOS Apple Silicon
#   ./scripts/download-mihomo.sh x86_64-apple-darwin          # macOS Intel
#   ./scripts/download-mihomo.sh x86_64-pc-windows-msvc       # Windows x64
#   ./scripts/download-mihomo.sh x86_64-unknown-linux-gnu     # Linux x64
#   ./scripts/download-mihomo.sh aarch64-unknown-linux-gnu    # Linux arm64

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN_DIR="$ROOT_DIR/src-tauri/binaries"
mkdir -p "$BIN_DIR"

TARGET="${1:-}"
if [ -z "$TARGET" ]; then
  OS="$(uname -s)"
  ARCH="$(uname -m)"
  case "$OS-$ARCH" in
    Linux-x86_64)   TARGET="x86_64-unknown-linux-gnu" ;;
    Linux-aarch64)  TARGET="aarch64-unknown-linux-gnu" ;;
    Darwin-arm64)   TARGET="aarch64-apple-darwin" ;;
    Darwin-x86_64)  TARGET="x86_64-apple-darwin" ;;
    *)
      echo "Unsupported host: $OS-$ARCH. Please pass a Rust target triple explicitly."
      exit 1
      ;;
  esac
fi

case "$TARGET" in
  x86_64-unknown-linux-gnu)   PREFIX="mihomo-linux-amd64-v2-";   EXT="gz";  OUT="mihomo-${TARGET}" ;;
  aarch64-unknown-linux-gnu)  PREFIX="mihomo-linux-arm64-";      EXT="gz";  OUT="mihomo-${TARGET}" ;;
  aarch64-apple-darwin)       PREFIX="mihomo-darwin-arm64-";     EXT="gz";  OUT="mihomo-${TARGET}" ;;
  x86_64-apple-darwin)        PREFIX="mihomo-darwin-amd64-v2-";  EXT="gz";  OUT="mihomo-${TARGET}" ;;
  x86_64-pc-windows-msvc)     PREFIX="mihomo-windows-amd64-v2-"; EXT="zip"; OUT="mihomo-${TARGET}.exe" ;;
  aarch64-pc-windows-msvc)    PREFIX="mihomo-windows-arm64-";    EXT="zip"; OUT="mihomo-${TARGET}.exe" ;;
  *)
    echo "Unsupported target: $TARGET"
    exit 1
    ;;
esac

AUTH_ARGS=(-H "Accept: application/vnd.github+json" -H "User-Agent: mihomo-meta-desktop-downloader")
if [ -n "${GITHUB_TOKEN:-}" ]; then
  AUTH_ARGS+=(-H "Authorization: Bearer ${GITHUB_TOKEN}")
fi

RELEASE_JSON="$(curl -fsSL --retry 3 "${AUTH_ARGS[@]}" https://api.github.com/repos/MetaCubeX/mihomo/releases/latest)"

URL="$(printf '%s' "$RELEASE_JSON" | python3 -c "
import sys, json
d = json.load(sys.stdin)
prefix = '${PREFIX}'
ext = '.${EXT}'
def pick(pfx):
    for a in d.get('assets', []):
        n = a['name']
        if n.startswith(pfx) and n.endswith(ext) and all(x not in n for x in ('go12', 'compatible', 'alpha')):
            return a['browser_download_url']
    return None
url = pick(prefix) or pick(prefix.replace('-v2-', '-'))
if not url:
    sys.exit(1)
print(url)
")"

echo "Target : $TARGET"
echo "URL    : $URL"
TMP_FILE="$(mktemp)"
curl -fsSL --retry 3 "$URL" -o "$TMP_FILE"

if [ "$EXT" = "gz" ]; then
  gunzip -f -c "$TMP_FILE" > "$BIN_DIR/$OUT"
  chmod +x "$BIN_DIR/$OUT"
else
  TMP_DIR="$(mktemp -d)"
  unzip -o "$TMP_FILE" -d "$TMP_DIR" >/dev/null
  EXE_PATH="$(find "$TMP_DIR" -name '*.exe' | head -n 1)"
  mv "$EXE_PATH" "$BIN_DIR/$OUT"
  rm -rf "$TMP_DIR"
fi
rm -f "$TMP_FILE"
echo "Saved to $BIN_DIR/$OUT"
