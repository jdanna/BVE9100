// electron-builder's afterPack step for Linux (desktop/electron-builder.config.cjs). It makes the packaged app run on a system
// with nothing installed: the AppImage and the deb both get every library the app uses, beside the program.
// Needs patchelf, libglib2.0-bin (glib-compile-schemas) and the libraries themselves, installed. Build on Ubuntu 22.04: the
// package then runs with glibc 2.35 or newer.
import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

const LIBRARIES = '/usr/lib/x86_64-linux-gnu'
// Loaded by name while the app runs, so ldd does not show them
const BY_NAME = ['libgtk-3.so.0', 'libnotify.so.4', 'libpulse.so.0', 'libudev.so.1', 'libpci.so.3', 'libXcursor.so.1', 'libXss.so.1', 'libXtst.so.6'].map((name) => join(LIBRARIES, name))
// Part of glibc, which every system has and which must be the system's
const GLIBC = /^(ld-linux.*|lib(anl|c|dl|m|mvec|pthread|resolv|rt|util|nss_(compat|dns|files|hesiod))\.so\..*|linux-vdso.*)$/
// What the system's graphics drivers, sound and fonts use too: the system's own come first (see launcher.sh). After the
// AppImage project's "excludelist"
const HOST = /^lib(stdc\+\+|gcc_s|GL|EGL|GLdispatch|GLX|OpenGL|glapi|gbm|drm.*|xcb.*|X11|X11-xcb|Xau|Xdmcp|wayland-.*|asound|pulse.*|fontconfig|freetype|harfbuzz|fribidi|expat|z|uuid|com_err|gpg-error|gmp|ICE|SM|udev|ffi|bsd|md)\.so\..*$/

const output = (command, ...args) => execFileSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 26 })
const run = (command, ...args) => execFileSync(command, args, { stdio: 'inherit' })
const isProgram = (path) => readFileSync(path).subarray(0, 4).equals(Buffer.from('\x7fELF', 'latin1'))

/** Everything these programs and libraries load, as name -> file */
function needed(files, own) {
  const found = new Map()
  for (const file of files) {
    for (const line of execFileSync('ldd', [file], { encoding: 'utf8', env: { ...process.env, LD_LIBRARY_PATH: own } }).split('\n')) {
      const [, name, path] = /^\s*(\S+) => (.+?)(?: \(0x|$)/.exec(line) ?? []
      if (!name) continue
      if (!path.startsWith('/')) throw new Error(`${basename(file)} needs ${name}, which is not installed here`)
      if (!GLIBC.test(name) && dirname(path) !== own) found.set(name, path)
    }
  }
  return found
}

export async function afterPack({ appOutDir: app, packager }) {
  const name = packager.executableName // bve-9100
  const programs = [
    ...readdirSync(app).map((n) => join(app, n)), join(app, 'resources/emulator/bve9100'), join(app, 'resources/emulator/bve-decklink'), join(app, 'resources/bin/ffmpeg'), join(app, 'resources/bin/ffprobe')
  ].filter((path) => { try { return isProgram(path) } catch { return false } })
  const nss = readdirSync(join(LIBRARIES, 'nss')).map((n) => join(LIBRARIES, 'nss', n)) // NSS loads these from its own folder
  const libraries = needed([...programs, ...BY_NAME, ...nss.filter((n) => n.endsWith('.so'))], app)
  for (const path of BY_NAME) libraries.set(basename(path), path)

  // The licence of each library's package, from the system that the libraries come from
  const licenses = join(app, 'licenses')
  const documented = new Set()
  const keepLicense = (path) => {
    const real = realpathSync(path)
    for (const file of [real, real.replace(/^\/usr/, '')]) {
      try {
        const owner = execFileSync('dpkg', ['-S', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split(':')[0]
        if (!documented.has(owner) && existsSync(`/usr/share/doc/${owner}/copyright`)) {
          mkdirSync(join(licenses, owner), { recursive: true })
          copyFileSync(realpathSync(`/usr/share/doc/${owner}/copyright`), join(licenses, owner, 'copyright'))
        }
        documented.add(owner)
        return
      } catch { /* the other name */ }
    }
    throw new Error(`No package owns ${path}`)
  }
  const put = (path, to) => {
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(realpathSync(path), to)
    chmodSync(to, 0o755)
    keepLicense(path)
  }
  const counts = { app: 0, host: 0 }
  for (const [lib, path] of libraries) {
    if (HOST.test(lib)) {
      put(path, join(app, 'host-lib', lib, lib))
      counts.host++
    } else {
      put(path, join(app, lib))
      run('patchelf', '--set-rpath', '$ORIGIN', join(app, lib)) // its own neighbours before the system's
      counts.app++
    }
  }
  for (const path of nss) {
    const to = join(app, basename(path))
    copyFileSync(path, to)
    if (path.endsWith('.so')) run('patchelf', '--set-rpath', '$ORIGIN', to)
  }
  if (!output('patchelf', '--print-rpath', join(app, name)).includes('$ORIGIN')) run('patchelf', '--set-rpath', '$ORIGIN', join(app, name))
  console.log(`  libraries: ${counts.app} in the app, ${counts.host} for systems without their own`)

  // GTK's file dialog stops the program without these
  mkdirSync(join(app, 'schemas'))
  mkdirSync(join(app, 'none'))
  for (const file of readdirSync('/usr/share/glib-2.0/schemas')) if (/^org\.gtk\.Settings\..*\.xml$/.test(file)) copyFileSync(join('/usr/share/glib-2.0/schemas', file), join(app, 'schemas', file))
  run('glib-compile-schemas', '--strict', join(app, 'schemas'))

  // The program starts through launcher.sh, which picks the libraries
  renameSync(join(app, name), join(app, `${name}-bin`))
  for (const [script, to] of [['launcher.sh', name], ['xdg-open', 'bin/xdg-open']]) {
    mkdirSync(dirname(join(app, to)), { recursive: true })
    copyFileSync(join(import.meta.dirname, script), join(app, to))
    chmodSync(join(app, to), 0o755)
  }
  run('chmod', '-R', 'u+rwX,go+rX', app)
}
