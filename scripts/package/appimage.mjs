// Makes the AppImage from the packaged Linux app: the app, every library it uses and the AppImage runtime, in one file.
// Needs patchelf, squashfs-tools, libglib2.0-bin (glib-compile-schemas) and the libraries themselves, installed.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

const RUNTIME = 'https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-x86_64'
const RUNTIME_SHA256 = '2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d'
const LIBRARIES = '/usr/lib/x86_64-linux-gnu'
// Loaded by name while the app runs, so ldd does not show them
const BY_NAME = ['libgtk-3.so.0', 'libnotify.so.4', 'libpulse.so.0', 'libudev.so.1', 'libpci.so.3', 'libXcursor.so.1', 'libXss.so.1', 'libXtst.so.6'].map((name) => join(LIBRARIES, name))
// Part of glibc, which every system has and which must be the system's
const GLIBC = /^(ld-linux.*|lib(anl|c|dl|m|mvec|pthread|resolv|rt|util|nss_(compat|dns|files|hesiod))\.so\..*|linux-vdso.*)$/
// What the system's graphics drivers, sound and fonts use too: the system's own come first (see AppRun). After the AppImage
// project's "excludelist"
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

export async function makeAppImage({ folder, out, icon, version, name, description, file }) {
  const tree = join(out, 'AppDir'), app = join(tree, 'app')
  rmSync(tree, { recursive: true, force: true })
  mkdirSync(tree)
  renameSync(folder, app)
  rmSync(join(app, 'chrome-sandbox'), { force: true })

  const programs = [
    ...readdirSync(app).map((n) => join(app, n)), join(app, 'resources/emulator/bve9100'), join(app, 'resources/bin/ffmpeg'), join(app, 'resources/bin/ffprobe')
  ].filter((path) => { try { return isProgram(path) } catch { return false } })
  const nss = readdirSync(join(LIBRARIES, 'nss')).map((n) => join(LIBRARIES, 'nss', n)) // NSS loads these from its own folder
  const libraries = needed([...programs, ...BY_NAME, ...nss.filter((n) => n.endsWith('.so'))], app)
  for (const path of BY_NAME) libraries.set(basename(path), path)

  const licenses = join(tree, 'usr/share/doc')
  const documented = new Set()
  const keepLicense = (path) => {
    const real = realpathSync(path)
    for (const name of [real, real.replace(/^\/usr/, '')]) {
      try {
        const owner = execFileSync('dpkg', ['-S', name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split(':')[0]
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
  for (const [name, path] of libraries) {
    if (HOST.test(name)) {
      put(path, join(tree, 'host-lib', name, name))
      counts.host++
    } else {
      put(path, join(app, name))
      run('patchelf', '--set-rpath', '$ORIGIN', join(app, name)) // its own neighbours before the system's
      counts.app++
    }
  }
  for (const path of nss) {
    const to = join(app, basename(path))
    copyFileSync(path, to)
    if (path.endsWith('.so')) run('patchelf', '--set-rpath', '$ORIGIN', to)
  }
  if (!output('patchelf', '--print-rpath', join(app, 'bve-9100')).includes('$ORIGIN')) run('patchelf', '--set-rpath', '$ORIGIN', join(app, 'bve-9100'))
  console.log(`libraries: ${counts.app} in the app, ${counts.host} for systems without their own`)

  // GTK's file dialog stops the program without these
  mkdirSync(join(app, 'schemas'))
  mkdirSync(join(app, 'none'))
  for (const name of readdirSync('/usr/share/glib-2.0/schemas')) if (/^org\.gtk\.Settings\..*\.xml$/.test(name)) copyFileSync(join('/usr/share/glib-2.0/schemas', name), join(app, 'schemas', name))
  run('glib-compile-schemas', '--strict', join(app, 'schemas'))

  for (const [script, to] of [['AppRun', 'AppRun'], ['xdg-open', 'bin/xdg-open']]) {
    mkdirSync(dirname(join(tree, to)), { recursive: true })
    copyFileSync(join(import.meta.dirname, script), join(tree, to))
    chmodSync(join(tree, to), 0o755)
  }
  const entry = ['[Desktop Entry]', 'Type=Application', 'Name=BVE-9100', `Comment=${description}`, 'Exec=AppRun', 'Icon=bve-9100', 'StartupWMClass=bve-9100', 'Categories=AudioVideo;Video;', `X-AppImage-Version=${version}`, ''].join('\n')
  for (const to of ['bve-9100.desktop', 'usr/share/applications/bve-9100.desktop']) {
    mkdirSync(dirname(join(tree, to)), { recursive: true })
    writeFileSync(join(tree, to), entry)
  }
  for (const to of ['bve-9100.png', '.DirIcon', 'usr/share/icons/hicolor/512x512/apps/bve-9100.png']) {
    mkdirSync(dirname(join(tree, to)), { recursive: true })
    cpSync(icon, join(tree, to))
  }
  run('chmod', '-R', 'u+rwX,go+rX', tree)

  const runtime = Buffer.from(await (await fetch(RUNTIME)).arrayBuffer())
  if (createHash('sha256').update(runtime).digest('hex') !== RUNTIME_SHA256) throw new Error('The AppImage runtime is not the expected file')
  const image = join(out, 'app.squashfs'), made = join(out, `${file}.AppImage`)
  rmSync(image, { force: true })
  run('mksquashfs', tree, image, '-root-owned', '-noappend', '-quiet', '-no-progress', '-comp', 'zstd', '-Xcompression-level', '19', '-b', '1M')
  writeFileSync(made, Buffer.concat([runtime, readFileSync(image)]))
  chmodSync(made, 0o755)
  rmSync(image)
  rmSync(tree, { recursive: true, force: true })
  return made
}
