#!/bin/bash
# Sets up Linux (Debian or Ubuntu) to develop BVE-9100, from a clone of this repo:
#   - the build tools from apt, and Node from NodeSource if Node is missing or too old
#   - the machine files in work/ (tools/unpack_ref.sh)
#   - the emulator and bve-decklink in build/ (npm run build:desktop)
#   - the desktop app's packages (npm ci in desktop/)
# Run it again at any time. It skips what is already done. It asks for your password for apt.
#
#   npm run setup            (or, with no Node yet: scripts/setup/linux.sh)
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
cd "$ROOT"
NODE_MIN=22
NODE_INSTALL=24

step() { printf '\n==> %s\n' "$*"; }
node_ok() { command -v node >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge "$NODE_MIN" ]; }
SUDO=
[ "$(id -u)" -eq 0 ] || SUDO=sudo

if ! command -v apt-get >/dev/null; then
  echo "This script uses apt-get (Debian or Ubuntu). On another system, install the packages listed below by hand." >&2
  exit 1
fi

step "Build tools"
# lhasa and unzip: tools/unpack_ref.sh. ffmpeg: the dev app finds ffmpeg and ffprobe on PATH.
# nasm, pkg-config and zlib1g-dev: npm run build:ffmpeg, for a package.
$SUDO apt-get update
$SUDO apt-get install -y --no-install-recommends \
  build-essential cmake git curl ca-certificates python3 unzip lhasa ffmpeg nasm pkg-config zlib1g-dev

step "Node $NODE_MIN or newer"
if ! node_ok; then
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_INSTALL}.x" | $SUDO -E bash -
  $SUDO apt-get install -y nodejs
fi
echo "node $(node --version), npm $(npm --version)"

step "Machine files (work/)"
if [ -f work/sys1.img ] && [ -f work/sys2.img ] && [ -f work/raw/rms.abs ]; then
  echo "work/ is ready"
else
  ./tools/unpack_ref.sh
fi

step "Emulator (build/)"
npm run build:desktop

step "Desktop app packages (desktop/node_modules)"
(cd desktop && npm ci)

cat <<'EOF'

==> Done. Start the app from the source:

  cd desktop && npm run dev     # with hot reload
  npm run app                   # or: build, then run the built app

The DeckLink output needs Blackmagic Desktop Video. Check that bve-decklink sees the card:

  BVE_DECKLINK_LIST=1 ./build/bve-decklink
EOF
