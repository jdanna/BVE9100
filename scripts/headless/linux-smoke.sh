#!/bin/bash
# Tries the Linux packages that npm run package made (app-smoke.mjs): the AppImage on this system and in containers of other
# systems, which have only their base files (no GTK, X11 or graphics libraries; fonts come from this system), then the deb,
# installed here. linux-smoke.sh <desktop/dist>. The deb needs sudo.
set -euo pipefail
OUT=$(readlink -f "$1")
IMAGE=$(ls "$OUT"/*.AppImage) DEB=$(ls "$OUT"/*.deb)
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
    LD_LIBRARY_PATH=$path squashfs-root/resources/bin/ffmpeg -v error -f lavfi -i testsrc=d=1 -c:v libx264 -f null - && echo "ffmpeg ok"'
done

echo "== deb"
sudo apt-get install -y "$DEB"
dpkg -L bve-9100 | grep -qx /opt/BVE-9100/bve-9100
grep -q '^Exec=/opt/BVE-9100/bve-9100' /usr/share/applications/bve-9100.desktop
node scripts/headless/app-smoke.mjs /opt/BVE-9100/bve-9100 "$OUT/linux-deb.png"
sudo apt-get remove -y bve-9100
