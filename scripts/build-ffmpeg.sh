#!/bin/bash
# Builds the ffmpeg and ffprobe that go into the packaged desktop app (scripts/package-app.mjs), into build-ffmpeg/bin.
#
# macOS: they use only what the system has, so they run on a Mac without Homebrew, and only LGPL parts: no --enable-gpl,
# no x264 (H.264 and, where the chip has it, ProRes are encoded by VideoToolbox; otherwise ProRes by prores_ks).
# Linux, and Windows in an MSYS2 shell: with x264, which puts these two programs under the GPL. Needs nasm and zlib.
set -euo pipefail
VERSION=9.1
COMMIT=74e4393595cf2b5857f0da925c4e0dd74ea306e5   # tag n9.1; git checks that the source is exactly this
X264=b35605ace3ddf7c1a5d67a2eb553f034aef41d55     # branch stable
cd "$(dirname "$0")/.."
mkdir -p build-ffmpeg && cd build-ffmpeg
HERE=$PWD EXE="" BUILT="$COMMIT x264 $X264"
case "$(uname -s)" in
  Darwin) OS=mac BUILT=$COMMIT ;;
  MINGW* | MSYS*) OS=windows EXE=.exe ;;
  *) OS=linux ;;
esac
[ -x "bin/ffmpeg$EXE" ] && [ -x "bin/ffprobe$EXE" ] && [ "$(cat bin/ffmpeg-commit.txt 2>/dev/null)" = "$BUILT" ] && exit 0
JOBS=$(getconf _NPROCESSORS_ONLN)

fetch() {   # <folder> <repository> <commit>
  rm -rf "$1" && git init -q "$1"
  git -C "$1" fetch -q --depth 1 "$2" "$3"
  git -C "$1" -c advice.detachedHead=false checkout -q FETCH_HEAD
}

rm -rf bin out && mkdir bin
fetch source https://github.com/FFmpeg/FFmpeg.git "$COMMIT"
echo "n$VERSION" > source/VERSION
OPTIONS="--disable-autodetect --enable-zlib --disable-doc --disable-ffplay --disable-network --disable-debug --enable-static --disable-shared"
if [ $OS = mac ]; then
  OPTIONS="$OPTIONS --enable-videotoolbox --enable-audiotoolbox --extra-cflags=-mmacosx-version-min=12.0 --extra-ldflags=-mmacosx-version-min=12.0"
else
  fetch x264 https://code.videolan.org/videolan/x264.git "$X264"
  (cd x264 && ./configure --prefix="$HERE/out" --enable-static --enable-pic --disable-cli && make -j"$JOBS" && make install)
  export PKG_CONFIG_PATH="$HERE/out/lib/pkgconfig"
  OPTIONS="$OPTIONS --enable-gpl --enable-libx264 --pkg-config-flags=--static"
  [ $OS = linux ] || OPTIONS="$OPTIONS --extra-ldflags=-static"
fi
(cd source && ./configure --prefix="$HERE/out" $OPTIONS && make -j"$JOBS")
cp "source/ffmpeg$EXE" "source/ffprobe$EXE" bin/
if [ $OS = mac ]; then
  cp source/COPYING.LGPLv2.1 bin/ffmpeg-LICENSE.txt
else
  cp source/COPYING.GPLv2 bin/ffmpeg-LICENSE.txt
  cat > bin/ffmpeg-SOURCE.txt <<END
The programs ffmpeg and ffprobe in this folder are free software under the GNU General Public License, version 2 or later
(ffmpeg-LICENSE.txt). scripts/build-ffmpeg.sh in https://github.com/jdanna/BVE9100 built them from unchanged sources:
FFmpeg $VERSION, https://github.com/FFmpeg/FFmpeg, commit $COMMIT
x264, https://code.videolan.org/videolan/x264, commit $X264
END
fi
echo "$BUILT" > bin/ffmpeg-commit.txt
rm -rf source x264 out
echo "built: $HERE/bin"
