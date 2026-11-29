#!/usr/bin/env bash
# Build Niarb as a single-file Linux AppImage.
#
#   scripts/build_appimage.sh              build (deps copied from ./.venv)
#   scripts/build_appimage.sh --pip        build (deps installed fresh from
#                                          backend/requirements.txt)
#   scripts/build_appimage.sh --skip-ui    reuse the existing dist/ (fast rebuild)
#
# The BUILD needs network (it downloads a relocatable CPython and appimagetool,
# both cached in ~/.cache/niarb-build). The RESULT never does.
#
# What goes inside:
#   usr/lib/python        relocatable CPython 3.10 (astral python-build-standalone)
#   usr/lib/electron      the window: prebuilt Electron (its own Chromium, so the
#                         host needs no browser and no webview)
#   usr/lib/niarb/backend the FastAPI backend + atlases + sample datasets
#   usr/lib/niarb/ui      the Vite-built frontend, served by the backend itself
#   AppRun                launcher: free port -> window (which starts the engine)
#
# Nothing here touches ./.venv, ./build or the dev workflow; the AppDir is
# staged in build/appimage/ and the finished file lands in dist-appimage/.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CACHE="${NIARB_BUILD_CACHE:-$HOME/.cache/niarb-build}"
STAGE="$ROOT/build/appimage"
APPDIR="$STAGE/Niarb.AppDir"
OUT_DIR="$ROOT/dist-appimage"

PY_MM="3.10"
PY_RELEASE="20260901"
PY_FULL="3.10.21"
PY_ASSET="cpython-${PY_FULL}+${PY_RELEASE}-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz"
PY_URL="https://github.com/astral-sh/python-build-standalone/releases/download/${PY_RELEASE}/${PY_ASSET}"
ELECTRON_VERSION="44.4.3"
ELECTRON_ASSET="electron-v${ELECTRON_VERSION}-linux-x64.zip"
ELECTRON_URL="https://github.com/electron/electron/releases/download/v${ELECTRON_VERSION}/${ELECTRON_ASSET}"
TOOL_URL="https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-x86_64.AppImage"

DEPS_MODE=venv
BUILD_UI=1
for arg in "$@"; do
	case "$arg" in
	--pip) DEPS_MODE=pip ;;
	--skip-ui) BUILD_UI=0 ;;
	-h | --help) sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
	*) echo "Unknown argument: $arg (try --help)" >&2; exit 2 ;;
	esac
done

log() { printf '\033[1;36m[appimage]\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m[appimage]\033[0m %s\n' "$*" >&2; exit 1; }

mkdir -p "$CACHE" "$OUT_DIR"

# ---------------------------------------------------------------- 1. the UI
if [ "$BUILD_UI" = "1" ]; then
	log "building the frontend (vite)"
	command -v bunx >/dev/null 2>&1 || die "bunx not found — install bun, or pass --skip-ui to reuse dist/"
	(cd "$ROOT" && bunx vite build)
fi
[ -f "$ROOT/dist/index.html" ] || die "dist/index.html missing — run without --skip-ui"

# ------------------------------------------------- 2. relocatable CPython
PY_TARBALL="$CACHE/$PY_ASSET"
if [ ! -f "$PY_TARBALL" ]; then
	log "downloading CPython $PY_FULL (once; cached in $CACHE)"
	curl -fL --retry 3 -o "$PY_TARBALL.part" "$PY_URL" || die "download failed: $PY_URL"
	if curl -fsSL --retry 2 -o "$PY_TARBALL.sha256" "$PY_URL.sha256" 2>/dev/null; then
		expected="$(tr -d '[:space:]' <"$PY_TARBALL.sha256" | cut -c1-64)"
		actual="$(sha256sum "$PY_TARBALL.part" | cut -d' ' -f1)"
		[ "$expected" = "$actual" ] || die "checksum mismatch for $PY_ASSET"
		log "checksum ok"
	fi
	mv "$PY_TARBALL.part" "$PY_TARBALL"
fi

# ------------------------------------------------------------- 2b. Electron
ELECTRON_ZIP="$CACHE/$ELECTRON_ASSET"
if [ ! -f "$ELECTRON_ZIP" ]; then
	log "downloading Electron $ELECTRON_VERSION (once; cached in $CACHE)"
	curl -fL --retry 3 -o "$ELECTRON_ZIP.part" "$ELECTRON_URL" || die "download failed: $ELECTRON_URL"
	mv "$ELECTRON_ZIP.part" "$ELECTRON_ZIP"
fi
command -v unzip >/dev/null 2>&1 || die "unzip not found — needed to unpack Electron"

# ------------------------------------------------------- 3. stage the AppDir
log "staging $APPDIR"
rm -rf "$APPDIR"
mkdir -p "$APPDIR/usr/lib/niarb" "$APPDIR/usr/share/icons/hicolor/256x256/apps"

# The install_only tarball unpacks to a single top-level ./python directory.
tar -xzf "$PY_TARBALL" -C "$APPDIR/usr/lib"
BPY="$APPDIR/usr/lib/python/bin/python3"
[ -x "$BPY" ] || die "extracted runtime has no bin/python3"
log "bundled interpreter: $("$BPY" -V)"

SITE="$APPDIR/usr/lib/python/lib/python$PY_MM/site-packages"
if [ "$DEPS_MODE" = "pip" ]; then
	log "installing backend dependencies with pip (needs network)"
	"$BPY" -m pip install --no-warn-script-location -r "$ROOT/backend/requirements.txt"
else
	SRC_SITE="$ROOT/.venv/lib/python$PY_MM/site-packages"
	[ -d "$SRC_SITE" ] || die "$SRC_SITE not found — create the venv first, or use --pip"
	log "copying backend dependencies from ./.venv"
	# The venv is the exact, tested dependency set (backend/requirements.txt is
	# pinned to it) and copying it keeps this build usable offline. cp -a, then
	# prune: cheaper and more predictable than teaching tar an exclude list.
	cp -a "$SRC_SITE/." "$SITE/"
fi

log "trimming the bundle"
# Build-time only. pytest/pip/setuptools are never imported by the server, and
# __pycache__ is dead weight in a read-only bundle that cannot write new ones.
for junk in pip setuptools pkg_resources _pytest pytest _distutils_hack \
	pip-*.dist-info setuptools-*.dist-info pytest-*.dist-info; do
	rm -rf "$SITE"/$junk
done
# Leaving this .pth behind after removing _distutils_hack makes every single
# interpreter start print a ModuleNotFoundError traceback.
rm -f "$SITE/distutils-precedence.pth"
find "$SITE" -name '__pycache__' -type d -prune -exec rm -rf {} + 2>/dev/null || true
find "$SITE" -name '*.pyc' -delete 2>/dev/null || true

log "copying the backend"
tar -C "$ROOT" -cf - \
	--exclude='__pycache__' \
	--exclude='*.pyc' \
	--exclude='backend/tests' \
	--exclude='backend/data/samples/richer' \
	backend | tar -C "$APPDIR/usr/lib/niarb" -xf -

log "copying the UI"
cp -a "$ROOT/dist/." "$APPDIR/usr/lib/niarb/ui/"

# The bundled UI is served by the backend on a port chosen at launch, so the
# page must learn its API base from where it was loaded — not from a constant.
"$BPY" - "$APPDIR/usr/lib/niarb/ui/index.html" <<'PY'
import re, sys
from pathlib import Path

p = Path(sys.argv[1])
html = p.read_text()
tag = "<script>window.__NIARB_API_BASE__ = window.location.origin;</script>"
if tag not in html:
    html, n = re.subn(r"<head>", "<head>\n    " + tag, html, count=1)
    if not n:
        raise SystemExit("index.html has no <head> — cannot inject the API base")
    p.write_text(html)
print("injected API base into", p.name)
PY

log "unpacking the Electron window"
mkdir -p "$APPDIR/usr/lib/electron"
unzip -q "$ELECTRON_ZIP" -d "$APPDIR/usr/lib/electron"
chmod +x "$APPDIR/usr/lib/electron/electron"
# Electron loads resources/app automatically; that directory IS our wrapper.
mkdir -p "$APPDIR/usr/lib/electron/resources/app"
cp "$ROOT/packaging/electron/main.js" "$ROOT/packaging/electron/package.json" \
	"$APPDIR/usr/lib/electron/resources/app/"
# The stock default_app bundle is Electron's "no app loaded" screen — dead
# weight once resources/app exists.
rm -f "$APPDIR/usr/lib/electron/resources/default_app.asar"
# Locales: the UI is English-only, and 50+ .pak files are pure bundle size.
find "$APPDIR/usr/lib/electron/locales" -type f ! -name 'en-US.pak' -delete 2>/dev/null || true

# --------------------------------------------------------------- 4. metadata
(cd "$ROOT" && git rev-parse --short HEAD 2>/dev/null || echo "local") \
	>"$APPDIR/usr/lib/niarb/VERSION"

cp "$ROOT/packaging/appimage/AppRun" "$APPDIR/AppRun"
chmod +x "$APPDIR/AppRun"
cp "$ROOT/packaging/appimage/niarb.desktop" "$APPDIR/niarb.desktop"

ICON="$APPDIR/niarb.png"
if command -v rsvg-convert >/dev/null 2>&1; then
	rsvg-convert -w 256 -h 256 "$ROOT/assets/niarb.svg" -o "$ICON"
elif command -v inkscape >/dev/null 2>&1; then
	inkscape "$ROOT/assets/niarb.svg" -w 256 -h 256 -o "$ICON" >/dev/null 2>&1
elif command -v convert >/dev/null 2>&1; then
	convert -background none -density 384 "$ROOT/assets/niarb.svg" -resize 256x256 "$ICON"
else
	"$BPY" -c "
from PIL import Image, ImageDraw
img = Image.new('RGBA', (256, 256), (17, 24, 39, 255))
d = ImageDraw.Draw(img)
d.ellipse((48, 48, 208, 208), fill=(99, 102, 241, 255))
img.save('$ICON')
"
fi
[ -f "$ICON" ] || die "icon generation failed"
cp "$ICON" "$APPDIR/usr/share/icons/hicolor/256x256/apps/niarb.png"
cp "$ICON" "$APPDIR/usr/lib/electron/resources/app/niarb.png"

log "AppDir staged: $(du -sh "$APPDIR" | cut -f1)"

# ------------------------------------------------------------ 5. smoke test
log "smoke-testing the bundled interpreter"
"$BPY" -c "
import sys
sys.path.insert(0, '$APPDIR/usr/lib/niarb/backend')
import numpy, scipy, nibabel, nilearn, fastapi, uvicorn, matplotlib, sklearn, pandas
matplotlib.use('Agg')
import matplotlib.pyplot  # noqa: F401
print('imports ok:', sys.version.split()[0], 'numpy', numpy.__version__, 'nilearn', nilearn.__version__)
" || die "the bundled interpreter cannot import the backend stack — the AppImage would be broken"

log "smoke-testing the bundled window"
# NOT `electron --version`: once resources/app exists, Electron hands argv to
# OUR app, which happily opens a window and never returns. ELECTRON_RUN_AS_NODE
# runs the same binary as plain node, so this checks that it links and starts
# without putting anything on screen.
ELECTRON_VER_OUT="$(ELECTRON_RUN_AS_NODE=1 "$APPDIR/usr/lib/electron/electron" \
	-e 'console.log(process.versions.electron, "chromium", process.versions.chrome)' 2>&1)" \
	|| die "the bundled Electron will not start: $ELECTRON_VER_OUT"
log "bundled window: Electron $ELECTRON_VER_OUT"
if ldd "$APPDIR/usr/lib/electron/electron" 2>/dev/null | grep -q "not found"; then
	die "the bundled Electron is missing host libraries: $(ldd "$APPDIR/usr/lib/electron/electron" | grep 'not found')"
fi

# ------------------------------------------------------- 6. build the image
TOOL="$CACHE/appimagetool-x86_64.AppImage"
if [ ! -f "$TOOL" ]; then
	log "downloading appimagetool (once; cached)"
	curl -fL --retry 3 -o "$TOOL.part" "$TOOL_URL" || die "download failed: $TOOL_URL"
	mv "$TOOL.part" "$TOOL"
	chmod +x "$TOOL"
fi

OUT="$OUT_DIR/Niarb-x86_64.AppImage"
rm -f "$OUT"
log "packing (squashfs, this takes a minute)"
# APPIMAGE_EXTRACT_AND_RUN: appimagetool is itself an AppImage, and this way it
# runs on machines without libfuse2 as well.
APPIMAGE_EXTRACT_AND_RUN=1 ARCH=x86_64 "$TOOL" --no-appstream "$APPDIR" "$OUT"

log "done: $OUT ($(du -h "$OUT" | cut -f1))"
log "run it:  $OUT"
