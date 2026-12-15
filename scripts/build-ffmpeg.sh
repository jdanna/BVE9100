#!/bin/sh
# Builds the ffmpeg and ffprobe that go into the packaged desktop app, into build-ffmpeg/<platform>-<arch>/ (gitignored).
# npm run build:ffmpeg runs it, and npm run vendor copies the result into the package.
#
# Twin: scripts/build-ffmpeg.sh in https://github.com/jdanna/MaxineStudio. Both have the same layout: a pinned commit that
# git checks, a build key, the same output folder and the same notice files. Only the licence setting and the configure
# options differ, on purpose.
#
# Licence: macOS uses only LGPL parts and what the system has, so it runs on a Mac without Homebrew (H.264 and, where the chip
# has it, ProRes come from VideoToolbox; otherwise ProRes from prores_ks). Linux, and Windows in an MSYS2 UCRT64 shell, add
# x264, which puts these two programs under the GPL. Those need nasm and zlib.
set -eu

# What to build
FFMPEG_TAG=n9.1
FFMPEG_COMMIT=74e4393595cf2b5857f0da925c4e0dd74ea306e5   # the tag's commit; git checks that the source is exactly this
X264_COMMIT=b35605ace3ddf7c1a5d67a2eb553f034aef41d55     # branch stable
PROGRAMS="ffmpeg ffprobe"

# For what system
ROOT=$(cd "$(dirname "$0")/.." && pwd)
EXE=
case "$(uname -s)" in
  Darwin) PLATFORM=darwin LICENCE=lgpl ;;
  MINGW* | MSYS*) PLATFORM=win32 LICENCE=gpl EXE=.exe ;;
  *) PLATFORM=linux LICENCE=gpl ;;
esac
case "$(uname -m)" in
  arm64 | aarch64) ARCH=arm64 ;;
  *) ARCH=x64 ;;
esac
OUT=${FFMPEG_OUT:-$ROOT/build-ffmpeg/$PLATFORM-$ARCH}
WORK=$OUT/work

# How
set -- --disable-autodetect --enable-zlib --disable-doc --disable-ffplay --disable-network --disable-debug --enable-static --disable-shared
if [ $PLATFORM = darwin ]; then
  set -- "$@" --enable-videotoolbox --enable-audiotoolbox --extra-cflags=-mmacosx-version-min=12.0 --extra-ldflags=-mmacosx-version-min=12.0
else
  set -- "$@" --enable-gpl --enable-libx264 --pkg-config-flags=--static
  [ $PLATFORM = linux ] || set -- "$@" --extra-ldflags=-static
fi

# Already built?
KEY="$FFMPEG_COMMIT $LICENCE $*"
[ $LICENCE = gpl ] && KEY="$KEY x264 $X264_COMMIT"
done=yes
for program in $PROGRAMS; do [ -x "$OUT/$program$EXE" ] || done=no; done
if [ $done = yes ] && [ "$KEY" = "$(cat "$OUT/.build-key" 2>/dev/null)" ]; then
  echo "$OUT is up to date"
  exit 0
fi

fetch() {   # <folder> <repository> <commit>
  rm -rf "$1" && git init -q "$1"
  git -C "$1" fetch -q --depth 1 "$2" "$3"
  git -C "$1" -c advice.detachedHead=false checkout -q FETCH_HEAD
}

JOBS=$(getconf _NPROCESSORS_ONLN)
rm -rf "$OUT" && mkdir -p "$WORK"
fetch "$WORK/ffmpeg" https://github.com/FFmpeg/FFmpeg.git "$FFMPEG_COMMIT"
echo "$FFMPEG_TAG" > "$WORK/ffmpeg/VERSION"
if [ $LICENCE = gpl ]; then
  fetch "$WORK/x264" https://code.videolan.org/videolan/x264.git "$X264_COMMIT"
  (cd "$WORK/x264" && ./configure --prefix="$WORK/prefix" --enable-static --enable-pic --disable-cli && make -j"$JOBS" && make install)
  export PKG_CONFIG_PATH="$WORK/prefix/lib/pkgconfig"
fi
(cd "$WORK/ffmpeg" && ./configure --prefix="$WORK/prefix" "$@" && make -j"$JOBS")

# The result, with its licence and where its source is
for program in $PROGRAMS; do cp "$WORK/ffmpeg/$program$EXE" "$OUT/"; done
if [ $LICENCE = gpl ]; then
  cp "$WORK/ffmpeg/COPYING.GPLv2" "$OUT/FFMPEG-LICENSE.txt"
  {
    echo "This app ships ffmpeg and ffprobe as separate programs. They are free software under the GNU General Public License, version 2"
    echo "or later (FFMPEG-LICENSE.txt). scripts/build-ffmpeg.sh in https://github.com/jdanna/BVE9100 built them from unchanged sources:"
    echo "FFmpeg $FFMPEG_TAG, https://github.com/FFmpeg/FFmpeg/tree/$FFMPEG_COMMIT"
    echo "x264, https://code.videolan.org/videolan/x264/-/tree/$X264_COMMIT"
    echo "Configured with: $*"
  } > "$OUT/FFMPEG-NOTICE.txt"
else
  cp "$WORK/ffmpeg/COPYING.LGPLv2.1" "$OUT/FFMPEG-LICENSE.txt"
  {
    echo "This app ships ffmpeg and ffprobe as separate programs, under the GNU Lesser General Public License, version 2.1 or later"
    echo "(FFMPEG-LICENSE.txt). scripts/build-ffmpeg.sh in https://github.com/jdanna/BVE9100 built them from unchanged sources:"
    echo "FFmpeg $FFMPEG_TAG, https://github.com/FFmpeg/FFmpeg/tree/$FFMPEG_COMMIT"
    echo "Configured with: $*"
  } > "$OUT/FFMPEG-NOTICE.txt"
fi
echo "$KEY" > "$OUT/.build-key"
rm -rf "$WORK"
echo "built: $OUT"
