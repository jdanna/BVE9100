#!/usr/bin/env node
// Makes the desktop app for the system this runs on, in desktop/dist:
//
//   macOS     BVE-9100-<version>-mac-arm64.dmg (Apple Silicon)
//   Windows   BVE-9100-<version>-windows-x64-setup.exe, an installer (scripts/package/windows.nsi)
//   Linux     BVE-9100-<version>-linux-x64.AppImage (scripts/package/appimage.mjs)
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
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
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
const made = await { darwin: mac, win32: windows, linux }[platform]()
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
  const installer = join(OUT, `BVE-9100-${version}-windows-x64-setup.exe`)
  const makensis = [process.env.MAKENSIS, 'C:/Program Files (x86)/NSIS/makensis.exe'].find((path) => path && existsSync(path))
  if (!makensis) throw new Error('This takes NSIS (https://nsis.sourceforge.io), or its makensis.exe in MAKENSIS')
  run(makensis, '/V2', `/DVERSION=${version}`, `/DSOURCE=${folder}`, `/DICON=${join(DESKTOP, 'icon.ico')}`, `/DOUT=${installer}`, join(ROOT, 'scripts/package/windows.nsi'))
  return [folder, installer]
}

async function linux() {
  const { makeAppImage } = await import('./package/appimage.mjs')
  return [await makeAppImage({ folder, out: OUT, icon: join(DESKTOP, 'icon.png'), version, description, file: `BVE-9100-${version}-linux-x64` })]
}
