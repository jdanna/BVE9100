#!/bin/bash
# Tries the AppImage (app-smoke.mjs) on this system, and in containers of other systems, which have only their base files: no GTK,
# X11 or graphics libraries. Fonts come from this system. appimage-smoke.sh <the AppImage> <folder for pictures>
set -euo pipefail
IMAGE=$(readlink -f "$1") OUT=$(readlink -f "$2")
cd "$(dirname "$0")/../.."
WORK=$(mktemp -d)
Xvfb :99 -screen 0 1600x1100x24 -ac & trap 'kill %1' EXIT
export DISPLAY=:99
sleep 2

echo "== here"
XDG_DATA_HOME="$WORK/data" node scripts/headless/app-smoke.mjs "$IMAGE" "$OUT/linux.png"
cat "$WORK/data/applications/bve-9100.desktop"
grep -qF "Exec=\"$IMAGE\"" "$WORK/data/applications/bve-9100.desktop"
cmp "$WORK/data/icons/hicolor/512x512/apps/bve-9100.png" desktop/icon.png

for system in ubuntu:22.04 ubuntu:24.04 debian:13 fedora:latest; do
  echo "== $system"
  cat > "$WORK/start" <<END
#!/bin/sh
exec docker run --rm --init --network host --ipc host --user $(id -u):$(id -g) -e DISPLAY -e HOME=/tmp -e APPIMAGE_EXTRACT_AND_RUN=1 \\
  -e BVE_PORT -e BVE_KEY_PORT -e BVE_USER_DATA -v /tmp:/tmp -v /usr/share/fonts:/usr/share/fonts:ro -v /etc/fonts:/etc/fonts:ro \\
  -v "$IMAGE:/app.AppImage:ro" $system /app.AppImage "\$@"
END
  chmod +x "$WORK/start"
  docker pull -q "$system"
  node scripts/headless/app-smoke.mjs "$WORK/start" "$OUT/linux-${system%%:*}-${system##*:}.png"
  # what the export runs
  docker run --rm -v "$IMAGE:/app.AppImage:ro" "$system" sh -c '/app.AppImage --appimage-extract > /dev/null
    for lib in squashfs-root/host-lib/*; do path=$path:$lib; done
    LD_LIBRARY_PATH=$path squashfs-root/app/resources/bin/ffmpeg -v error -f lavfi -i testsrc=d=1 -c:v libx264 -f null - && echo "ffmpeg ok"'
done
