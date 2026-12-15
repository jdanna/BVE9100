#!/bin/sh
# Starts the Linux app, from the AppImage or the deb. scripts/package/linux.mjs puts this file in place of the program, which
# it renames to bve-9100-bin. Every library the app needs is beside it. Libraries that belong to the system's graphics, sound
# and window system are taken from the system, and from host-lib/ only where it has none.
HERE=$(dirname "$(readlink -f "$0")")

# electron-builder's AppRun adds the AppImage's own folders. Remove them: the libraries here decide, and programs that the
# app opens (xdg-open) get the system's settings.
outside() {   # <list of folders>: the list without folders inside the AppImage
  [ -n "${APPDIR:-}" ] || { printf %s "$1"; return; }
  rest= IFS=:
  for dir in $1; do
    case "$dir" in "$APPDIR" | "$APPDIR"/*) ;; *) rest="$rest${rest:+:}$dir" ;; esac
  done
  unset IFS
  printf %s "$rest"
}
PATH=$(outside "$PATH")
LD_LIBRARY_PATH=$(outside "${LD_LIBRARY_PATH:-}")

have=$(PATH="$PATH:/sbin:/usr/sbin" ldconfig -p 2>/dev/null)
paths=
for dir in "$HERE"/host-lib/*; do
  case "$have" in
    *"${dir##*/} (libc6,x86-64"*) ;;
    *) paths="$paths${paths:+:}$dir" ;;
  esac
done
export BVE_HOST_PATH="$PATH" BVE_HOST_LIBRARIES="$LD_LIBRARY_PATH"
export PATH="$HERE/bin:$PATH"
export LD_LIBRARY_PATH="$paths${LD_LIBRARY_PATH:+${paths:+:}$LD_LIBRARY_PATH}"
[ -n "$LD_LIBRARY_PATH" ] || unset LD_LIBRARY_PATH
export GSETTINGS_SCHEMA_DIR="$HERE/schemas"
export GIO_MODULE_DIR="$HERE/none" # the system's modules need the system's GLib
# An AppImage has no sandbox: that needs a setuid program, which an AppImage cannot have, or user namespaces, which some
# systems forbid. The window only shows the app's own pages. The deb has a setuid chrome-sandbox where it needs one.
[ -z "${APPIMAGE:-}" ] || set -- --no-sandbox "$@"
exec "$HERE/bve-9100-bin" --gtk-version=3 "$@"
