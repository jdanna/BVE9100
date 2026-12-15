#!/bin/bash
# Sets up a Mac to develop BVE-9100, from a clone of this repo:
#   - Xcode command line tools, Homebrew, and the build tools from Homebrew
#   - the machine files in work/ (tools/unpack_ref.sh)
#   - the emulator and bve-decklink in build/ (npm run build:desktop)
#   - the desktop app's packages (npm ci in desktop/)
# Run it again at any time. It skips what is already done.
#
#   npm run setup            (or, with no Node yet: scripts/setup/mac.sh)
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
cd "$ROOT"
NODE_MIN=22

step() { printf '\n==> %s\n' "$*"; }
node_ok() { command -v node >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge "$NODE_MIN" ]; }
brew_env() {
  for brew in /opt/homebrew/bin/brew /usr/local/bin/brew; do
    if [ -x "$brew" ]; then eval "$("$brew" shellenv)"; return 0; fi
  done
  return 1
}

step "Xcode command line tools"
if ! xcode-select -p >/dev/null 2>&1; then
  xcode-select --install || true
  echo "Finish the install in the window that opened, then run this script again."
  exit 1
fi

step "Homebrew"
if ! brew_env; then
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
  brew_env
fi

step "Build tools: cmake, lhasa, python, ffmpeg, nasm, pkgconf"
# lhasa: tools/absfile.py unpacks the system disks' modules with lha.
# ffmpeg and ffprobe: the dev app finds them on PATH, for preview copies and exports.
# nasm and pkgconf: npm run build:ffmpeg, for a package.
brew install cmake lhasa python ffmpeg nasm pkgconf

step "Node $NODE_MIN or newer"
if ! node_ok; then brew install node; fi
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
