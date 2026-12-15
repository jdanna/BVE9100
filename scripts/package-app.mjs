#!/usr/bin/env node
// Makes the desktop app for the system this runs on, in desktop/dist:
//
//   macOS     BVE-9100-<version>-mac-arm64.dmg (Apple Silicon)
//   Windows   BVE-9100-<version>-windows-x64.zip
//   Linux     BVE-9100-<version>-linux-x64.deb and .tar.gz
//
// Everything is inside: the emulator, its page, the machine's files (web/defaults/, with the Sony system disks, as in the
// web version) and ffmpeg (scripts/build-ffmpeg.sh). The app keeps its own machine with the user's data, on a Mac in
// ~/Library/Application Support/BVE-9100/machine. .github/workflows/package.yml makes and tries out all three.
//
// Mac: signed "ad hoc", which is enough for this Mac. To give it to others, set CODESIGN_IDENTITY to a Developer ID and have
// Apple notarize the result; without that, macOS blocks a downloaded copy until the user allows it in Privacy & Security.
//
// --no-native: use the emulator in build-app and the ffmpeg in build-ffmpeg as they are. On Windows those two come from an
// MSYS2 shell.
import { execFileSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DESKTOP = join(ROOT, 'desktop')
const OUT = join(DESKTOP, 'dist')
const { version, description } = JSON.parse(readFileSync(join(DESKTOP, 'package.json'), 'utf8'))
const run = (command, ...args) => execFileSync(command, args, { cwd: ROOT, stdio: 'inherit' })
const { platform, arch } = process
if (!['darwin arm64', 'win32 x64', 'linux x64'].includes(`${platform} ${arch}`)) throw new Error(`No package for ${platform} ${arch}`)
const EXE = platform === 'win32' ? '.exe' : ''

if (!process.argv.includes('--no-native')) {
  run('cmake', '-S', '.', '-B', 'build-app', '-DCMAKE_BUILD_TYPE=Release', '-DCMAKE_OSX_DEPLOYMENT_TARGET=12.0')
  run('cmake', '--build', 'build-app', '-j', '--target', 'bve9100')
  run('bash', 'scripts/build-ffmpeg.sh')
}
execFileSync(process.execPath, [join(DESKTOP, 'node_modules/electron-vite/bin/electron-vite.js'), 'build'], { cwd: DESKTOP, stdio: 'inherit' })

rmSync(OUT, { recursive: true, force: true })
const resources = join(OUT, 'resources')
mkdirSync(join(resources, 'emulator'), { recursive: true })
cpSync(join(ROOT, `build-app/bve9100${EXE}`), join(resources, `emulator/bve9100${EXE}`))
cpSync(join(ROOT, 'ui'), join(resources, 'emulator/ui'), { recursive: true })
cpSync(join(ROOT, 'web/defaults'), join(resources, 'emulator/machine'), { recursive: true })
cpSync(join(ROOT, 'build-ffmpeg/bin'), join(resources, 'bin'), { recursive: true })
for (const tool of ['ffmpeg', 'ffprobe']) if (!existsSync(join(resources, 'bin', tool + EXE))) throw new Error(`${tool} is missing: scripts/build-ffmpeg.sh`)

const { packager } = await import(pathToFileURL(createRequire(join(DESKTOP, 'package.json')).resolve('@electron/packager')))
const [folder] = await packager({
  dir: DESKTOP, out: OUT, name: 'BVE-9100', executableName: platform === 'linux' ? 'bve-9100' : 'BVE-9100', platform, arch, asar: true, overwrite: true, quiet: true, prune: false,
  appBundleId: 'tools.retrograde.bve9100', appCategoryType: 'public.app-category.video', icon: join(DESKTOP, platform === 'win32' ? 'icon.ico' : 'icon.icns'),
  ignore: (path) => path !== '' && path !== '/package.json' && !/^\/out(\/|$)/.test(path),
  extraResource: [join(resources, 'emulator'), join(resources, 'bin'), ...(platform === 'linux' ? [join(DESKTOP, 'icon.png')] : [])]
})
rmSync(resources, { recursive: true, force: true })
const made = { darwin: mac, win32: windows, linux }[platform]()
console.log(`\n${made.join('\n')}`)

function mac() {
  const app = join(folder, 'BVE-9100.app')
  const identity = process.env.CODESIGN_IDENTITY ?? '-'
  const sign = (path, ...more) => run('codesign', '--force', '--sign', identity, ...(identity === '-' ? [] : ['--options', 'runtime', '--timestamp', '--entitlements', join(DESKTOP, 'entitlements.plist')]), ...more, path)
  for (const tool of ['emulator/bve9100', 'bin/ffmpeg', 'bin/ffprobe']) sign(join(app, 'Contents/Resources', tool))
  sign(app, '--deep')
  run('codesign', '--verify', '--deep', '--strict', app)
  const image = join(OUT, 'image')
  mkdirSync(image)
  run('ditto', app, join(image, 'BVE-9100.app'))
  symlinkSync('/Applications', join(image, 'Applications'))
  const dmg = join(OUT, `BVE-9100-${version}-mac-arm64.dmg`)
  run('hdiutil', 'create', '-quiet', '-volname', `BVE-9100 ${version}`, '-srcfolder', image, '-format', 'ULFO', '-ov', dmg)
  rmSync(image, { recursive: true, force: true })
  return [app, dmg]
}

function windows() {
  const inside = join(OUT, 'BVE-9100')
  renameSync(folder, inside)
  const zip = join(OUT, `BVE-9100-${version}-windows-x64.zip`)
  run('powershell', '-NoProfile', '-Command', `Compress-Archive -Path '${inside}' -DestinationPath '${zip}'`)
  return [inside, zip]
}

function linux() {
  const inside = join(OUT, 'BVE-9100')
  renameSync(folder, inside)
  chmodSync(inside, 0o755) // made for this user only
  const name = `BVE-9100-${version}-linux-x64`
  run('tar', '-czf', join(OUT, `${name}.tar.gz`), '--owner=0', '--group=0', '-C', OUT, 'BVE-9100')

  const tree = join(OUT, 'deb')
  const put = (path, text, mode = 0o644) => {
    mkdirSync(dirname(join(tree, path)), { recursive: true })
    writeFileSync(join(tree, path), text)
    chmodSync(join(tree, path), mode)
  }
  mkdirSync(join(tree, 'opt'), { recursive: true })
  mkdirSync(join(tree, 'usr/bin'), { recursive: true })
  run('cp', '-a', inside, join(tree, 'opt/BVE-9100'))
  chmodSync(join(tree, 'opt/BVE-9100/chrome-sandbox'), 0o4755)       // what Chromium needs where user namespaces are restricted
  symlinkSync('/opt/BVE-9100/bve-9100', join(tree, 'usr/bin/bve-9100'))
  put('usr/share/applications/bve-9100.desktop', ['[Desktop Entry]', 'Type=Application', 'Name=BVE-9100', `Comment=${description}`, 'Exec=/opt/BVE-9100/bve-9100', 'Icon=bve-9100', 'Categories=AudioVideo;Video;', ''].join('\n'))
  mkdirSync(join(tree, 'usr/share/icons/hicolor/512x512/apps'), { recursive: true })
  cpSync(join(DESKTOP, 'icon.png'), join(tree, 'usr/share/icons/hicolor/512x512/apps/bve-9100.png'))
  // t64: the names since Debian 13 and Ubuntu 24.04
  const either = (lib) => `${lib} | ${lib}t64`
  put('DEBIAN/control', ['Package: bve-9100', `Version: ${version}`, 'Architecture: amd64', 'Section: video', 'Priority: optional', 'Maintainer: jdanna <jdanna@users.noreply.github.com>',
    'Homepage: https://github.com/jdanna/BVE9100', `Depends: ${[either('libgtk-3-0'), 'libnss3', 'libnotify4', 'libxss1', 'libxtst6', 'xdg-utils', either('libatspi2.0-0'), 'libuuid1', 'libgbm1', either('libasound2')].join(', ')}`,
    `Description: ${description}`, ''].join('\n'))
  const deb = join(OUT, `${name}.deb`)
  run('dpkg-deb', '--build', '--root-owner-group', tree, deb)
  rmSync(tree, { recursive: true, force: true })
  return [inside, join(OUT, `${name}.tar.gz`), deb]
}
