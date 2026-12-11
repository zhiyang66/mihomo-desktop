#!/usr/bin/env bash
set -euo pipefail

# Build standard OpenWrt opkg .ipk package + portable .tar.gz bundle for Mio (kaze-openwrt).
# Usage:
#   scripts/build-openwrt-ipk.sh <binary_path> <arch> <version> [out_dir] [--no-tarball]
# Example:
#   scripts/build-openwrt-ipk.sh openwrt/server/target/x86_64-unknown-linux-musl/release/kaze-openwrt x86_64 1.0.2 dist-openwrt

if [ "$#" -lt 3 ]; then
  echo "Usage: $0 <binary_path> <arch> <version> [out_dir] [--no-tarball]" >&2
  exit 1
fi

BIN_PATH="$1"
ARCH="$2"
VERSION="$3"
OUT_DIR="${4:-dist-openwrt}"
NO_TARBALL="${5:-}"

if [ ! -f "$BIN_PATH" ]; then
  echo "ERROR: binary not found at $BIN_PATH" >&2
  exit 1
fi

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
FILES_DIR="$ROOT_DIR/openwrt/files"
mkdir -p "$OUT_DIR"
OUT_DIR="$(cd "$OUT_DIR" && pwd)"

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

DATA_DIR="$WORK_DIR/data"
CTRL_DIR="$WORK_DIR/control"
PKG_DIR="$WORK_DIR/pkg"
mkdir -p "$DATA_DIR/usr/bin" "$CTRL_DIR" "$PKG_DIR"

# Copy OpenWrt system integration files (UCI, procd init.d, LuCI view)
cp -a "$FILES_DIR/." "$DATA_DIR/"
cp "$BIN_PATH" "$DATA_DIR/usr/bin/kaze-openwrt"

chmod 0755 "$DATA_DIR/usr/bin/kaze-openwrt"
chmod 0755 "$DATA_DIR/etc/init.d/kaze"
chmod 0644 "$DATA_DIR/etc/config/kaze"
chmod 0644 "$DATA_DIR/usr/share/luci/menu.d/luci-app-mio.json"
chmod 0644 "$DATA_DIR/usr/share/rpcd/acl.d/luci-app-mio.json"
chmod 0644 "$DATA_DIR/www/luci-static/resources/view/mio/index.js"
chmod 0644 "$DATA_DIR/www/luci-static/resources/view/mio/service.js"

# Strip binary if compatible strip is available (ignore cross-arch strip errors)
strip "$DATA_DIR/usr/bin/kaze-openwrt" 2>/dev/null || true

# OpenWrt opkg expects Installed-Size in bytes
INSTALLED_SIZE="$(du -sb "$DATA_DIR" | awk '{print $1}')"

cat > "$CTRL_DIR/control" <<EOF
Package: mio-openwrt
Version: ${VERSION}-1
Depends: libc, ca-bundle
Recommends: kmod-tun
Section: net
Category: Network
Architecture: ${ARCH}
Installed-Size: ${INSTALLED_SIZE}
Maintainer: zhiyang <zhiyang66@users.noreply.github.com>
Homepage: https://github.com/zhiyang66/mio
Description: Mio lightweight Mihomo Meta router controller with embedded Web UI & LuCI entry
EOF

cat > "$CTRL_DIR/conffiles" <<'EOF'
/etc/config/kaze
EOF

cat > "$CTRL_DIR/postinst" <<'EOF'
#!/bin/sh
[ -n "${IPKG_INSTROOT}" ] && exit 0
rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache* 2>/dev/null || true
/etc/init.d/rpcd reload >/dev/null 2>&1 || true
/etc/init.d/kaze enable >/dev/null 2>&1 || true
/etc/init.d/kaze restart >/dev/null 2>&1 || true
echo "Mio OpenWrt installed! Open http://<router-ip>:9098 or LuCI -> Services -> Mio"
exit 0
EOF

cat > "$CTRL_DIR/prerm" <<'EOF'
#!/bin/sh
[ -n "${IPKG_INSTROOT}" ] && exit 0
/etc/init.d/kaze stop >/dev/null 2>&1 || true
/etc/init.d/kaze disable >/dev/null 2>&1 || true
rm -f \
  /usr/share/nftables.d/chain-pre/forward/99-mio.nft \
  /usr/share/nftables.d/chain-pre/input/99-mio.nft \
  /usr/share/nftables.d/table-post/99-mio-dns.nft 2>/dev/null || true
command -v fw4 >/dev/null 2>&1 && fw4 reload >/dev/null 2>&1 || true
exit 0
EOF

chmod 0755 "$CTRL_DIR/postinst" "$CTRL_DIR/prerm"
cat > "$CTRL_DIR/postrm" <<'EOF'
#!/bin/sh
[ -n "${IPKG_INSTROOT}" ] && exit 0
rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache* 2>/dev/null || true
/etc/init.d/rpcd reload >/dev/null 2>&1 || true
exit 0
EOF
chmod 0755 "$CTRL_DIR/postrm"
chmod 0644 "$CTRL_DIR/control" "$CTRL_DIR/conffiles"

printf '2.0\n' > "$PKG_DIR/debian-binary"

# Use GNU tar format (matches OpenWrt scripts/ipkg-build) so opkg never hits PAX header errors
tar --format=gnu --numeric-owner --owner=0 --group=0 -C "$CTRL_DIR" -czf "$PKG_DIR/control.tar.gz" ./control ./conffiles ./postinst ./prerm ./postrm
tar --format=gnu --numeric-owner --owner=0 --group=0 -C "$DATA_DIR" -czf "$PKG_DIR/data.tar.gz" .

IPK_FILE="$OUT_DIR/mio-openwrt_${VERSION}_${ARCH}.ipk"
tar --format=gnu --numeric-owner --owner=0 --group=0 -C "$PKG_DIR" -czf "$IPK_FILE" ./debian-binary ./control.tar.gz ./data.tar.gz

if [ "$NO_TARBALL" != "--no-tarball" ]; then
  PORTABLE_DIR="$WORK_DIR/mio-openwrt-${VERSION}-${ARCH}"
  mkdir -p "$PORTABLE_DIR"
  cp -a "$DATA_DIR/." "$PORTABLE_DIR/"
  cat > "$PORTABLE_DIR/install.sh" <<'EOF'
#!/bin/sh
set -e
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

# Stop running service & remove old binary first to avoid ETXTBSY (BusyBox POSIX compatible — no GNU install needed)
if [ -x /etc/init.d/kaze ]; then
  /etc/init.d/kaze stop >/dev/null 2>&1 || true
fi

mkdir -p /usr/bin /etc/init.d /etc/config
rm -f /usr/bin/kaze-openwrt
cp -f "$SCRIPT_DIR/usr/bin/kaze-openwrt" /usr/bin/kaze-openwrt
chmod 0755 /usr/bin/kaze-openwrt

cp -f "$SCRIPT_DIR/etc/init.d/kaze" /etc/init.d/kaze
chmod 0755 /etc/init.d/kaze

if [ ! -f /etc/config/kaze ]; then
  cp -f "$SCRIPT_DIR/etc/config/kaze" /etc/config/kaze
  chmod 0644 /etc/config/kaze
fi

if [ -d /usr/share/luci/menu.d ]; then
  mkdir -p /usr/share/luci/menu.d /usr/share/rpcd/acl.d /www/luci-static/resources/view/mio
  cp -f "$SCRIPT_DIR/usr/share/luci/menu.d/luci-app-mio.json" /usr/share/luci/menu.d/luci-app-mio.json
  chmod 0644 /usr/share/luci/menu.d/luci-app-mio.json
  cp -f "$SCRIPT_DIR/usr/share/rpcd/acl.d/luci-app-mio.json" /usr/share/rpcd/acl.d/luci-app-mio.json
  chmod 0644 /usr/share/rpcd/acl.d/luci-app-mio.json
  cp -f "$SCRIPT_DIR/www/luci-static/resources/view/mio/index.js" /www/luci-static/resources/view/mio/index.js
  chmod 0644 /www/luci-static/resources/view/mio/index.js
  cp -f "$SCRIPT_DIR/www/luci-static/resources/view/mio/service.js" /www/luci-static/resources/view/mio/service.js
  chmod 0644 /www/luci-static/resources/view/mio/service.js
  rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache* 2>/dev/null || true
  /etc/init.d/rpcd reload >/dev/null 2>&1 || true
fi

if [ -x /etc/init.d/kaze ]; then
  /etc/init.d/kaze enable || true
  /etc/init.d/kaze restart || true
fi
echo "Mio OpenWrt installed successfully! Web UI: http://<router-ip>:9098 or LuCI -> Services -> Mio"
EOF
  chmod 0755 "$PORTABLE_DIR/install.sh"

  TGZ_FILE="$OUT_DIR/mio-openwrt_${VERSION}_${ARCH}.tar.gz"
  tar --format=gnu --numeric-owner --owner=0 --group=0 -C "$WORK_DIR" -czf "$TGZ_FILE" "mio-openwrt-${VERSION}-${ARCH}"
fi

echo "Built OpenWrt packages for ${ARCH}:"
ls -lh "$OUT_DIR"/mio-openwrt_${VERSION}_${ARCH}.*
