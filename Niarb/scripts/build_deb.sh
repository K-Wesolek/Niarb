#!/usr/bin/env bash
# Build niarb_<version>_amd64.deb from the AppDir that build_appimage.sh made.
#
#   scripts/build_appimage.sh      # first (assembles build/appimage/Niarb.AppDir)
#   scripts/build_deb.sh           # then  -> dist-appimage/niarb_<ver>_amd64.deb
#
# Same bytes as the AppImage, installed under /opt/niarb, with a menu entry and
# Chromium's sandbox switched back on (postinst makes chrome-sandbox setuid,
# which a read-only AppImage cannot). Double-click the .deb -> App Center ->
# Install. No network is needed to build it or to run it.
#
# Unlike the AppImage, /opt is writable at build time, so every .py is compiled
# to bytecode here: the engine then imports numpy/scipy/nilearn from .pyc
# instead of parsing source on every launch. The version carries the AppDir's
# build stamp, so a newer .deb installs as an upgrade, not a "reinstall".
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APPDIR="$ROOT/build/appimage/Niarb.AppDir"
OUT_DIR="$ROOT/dist-appimage"
[ -d "$APPDIR" ] || { echo "build_deb: run scripts/build_appimage.sh first ($APPDIR missing)" >&2; exit 1; }
command -v dpkg-deb >/dev/null || { echo "build_deb: dpkg-deb not found" >&2; exit 1; }

BASE="$(grep -m1 '"version"' "$ROOT/package.json" | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' || echo 1.0.0)"
STAMP="$(date -r "$APPDIR/usr/lib/niarb/VERSION" +%Y%m%d%H%M)"
REV="$(head -n1 "$APPDIR/usr/lib/niarb/VERSION" | tr -cd '[:alnum:]')"
VERSION="${BASE}+${STAMP}${REV:+.g$REV}"
PKG="$ROOT/build/deb/niarb_amd64"
rm -rf "$PKG"
mkdir -p "$PKG/DEBIAN" "$PKG/opt/niarb" "$PKG/usr/bin" "$PKG/usr/share/applications" \
	"$PKG/usr/share/icons/hicolor/256x256/apps"

cp -a "$APPDIR/." "$PKG/opt/niarb/"
rm -f "$PKG/opt/niarb/niarb.desktop" "$PKG/opt/niarb/.DirIcon"

# Bytecode, paths recorded as installed (/opt/niarb/...). A few stdlib test
# files are deliberately invalid Python, so compileall's exit code is noise.
"$PKG/opt/niarb/usr/lib/python/bin/python3" -I -m compileall -q -j0 \
	-s "$PKG" -p / "$PKG/opt/niarb/usr/lib" >/dev/null 2>&1 || true
echo "build_deb: $(find "$PKG/opt/niarb" -name '*.pyc' | wc -l) .pyc files precompiled"

cat >"$PKG/usr/bin/niarb" <<'SH'
#!/usr/bin/env bash
# Installed Niarb: the AppImage launcher, with Chromium's sandbox enabled.
export NIARB_ELECTRON_FLAGS=" "
exec /opt/niarb/AppRun "$@"
SH
chmod 755 "$PKG/usr/bin/niarb"

cp "$APPDIR/niarb.png" "$PKG/usr/share/icons/hicolor/256x256/apps/niarb.png"
cat >"$PKG/usr/share/applications/niarb.desktop" <<DESK
[Desktop Entry]
Type=Application
Name=Niarb
GenericName=fMRI preprocessing workbench
Comment=Learn and run fMRI preprocessing — offline
Exec=/usr/bin/niarb %F
Icon=niarb
Terminal=false
StartupNotify=true
Categories=Science;MedicalSoftware;
Keywords=fMRI;MRI;neuroimaging;NIfTI;connectivity;brain;
StartupWMClass=Niarb
DESK

SIZE_KB="$(du -sk "$PKG/opt" | cut -f1)"
cat >"$PKG/DEBIAN/control" <<CTRL
Package: niarb
Version: $VERSION
Architecture: amd64
Maintainer: Niarb <niarb@localhost>
Installed-Size: $SIZE_KB
Depends: libgtk-3-0 | libgtk-3-0t64, libnss3, libasound2 | libasound2t64, libxss1, libgbm1
Section: science
Priority: optional
Description: Learn and run fMRI preprocessing, offline
 Niarb is a desktop workbench for students: a guided preprocessing and
 denoising pipeline with a quality check after every step, a 2D/3D viewer,
 seed correlation maps and a reproducible notebook. Everything — Python,
 libraries, atlases and sample data — is inside; no network is needed.
CTRL

cat >"$PKG/DEBIAN/postinst" <<'POST'
#!/bin/sh
set -e
SB=/opt/niarb/usr/lib/electron/chrome-sandbox
if [ -f "$SB" ]; then chown root:root "$SB" && chmod 4755 "$SB"; fi
command -v update-desktop-database >/dev/null && update-desktop-database -q || true
command -v gtk-update-icon-cache >/dev/null && gtk-update-icon-cache -q /usr/share/icons/hicolor || true
exit 0
POST
chmod 755 "$PKG/DEBIAN/postinst"

cat >"$PKG/DEBIAN/postrm" <<'POST'
#!/bin/sh
set -e
command -v update-desktop-database >/dev/null && update-desktop-database -q || true
command -v gtk-update-icon-cache >/dev/null && gtk-update-icon-cache -q /usr/share/icons/hicolor || true
exit 0
POST
chmod 755 "$PKG/DEBIAN/postrm"

# Root-owned files must not be group-writable (the AppDir inherits umask 002).
chmod -R go-w "$PKG"

mkdir -p "$OUT_DIR"
# One installer in the folder: the previous build would only be clicked by mistake.
rm -f "$OUT_DIR"/niarb_*_amd64.deb
dpkg-deb --build --root-owner-group "$PKG" "$OUT_DIR/niarb_${VERSION}_amd64.deb"
echo "build_deb: $OUT_DIR/niarb_${VERSION}_amd64.deb ($(du -h "$OUT_DIR/niarb_${VERSION}_amd64.deb" | cut -f1))"
