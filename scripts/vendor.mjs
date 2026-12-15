#!/usr/bin/env node
// npm run vendor: puts what goes into the package, beside the app itself, in desktop/resources/<platform>-<arch>/ (gitignored).
// electron-builder (desktop/electron-builder.config.cjs) copies its two folders into the app's resources:
//
//   emulator/   bve9100 and bve-decklink (npm run build:emulator), the emulator's page (ui/) and a new machine
//               (web/defaults/, with the Sony system disks, as in the web version)
//   bin/        ffmpeg and ffprobe, with their licence and notice (npm run build:ffmpeg)
//
// Fails if anything is missing, so a package cannot be made without it.
import { chmodSync, cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const target = `${process.platform}-${process.arch}`
if (!['darwin-arm64', 'win32-x64', 'linux-x64'].includes(target)) throw new Error(`No package for ${target}`)
const EXE = process.platform === 'win32' ? '.exe' : ''
const dest = join(ROOT, 'desktop/resources', target)
const need = (path, fix) => { if (!existsSync(path)) throw new Error(`${relative(ROOT, path)} is missing: ${fix}`) }

const emulator = join(ROOT, `build-app/bve9100${EXE}`), decklink = join(ROOT, `build-app/bve-decklink${EXE}`), ffmpeg = join(ROOT, 'build-ffmpeg', target)
need(emulator, 'npm run build:emulator')
need(decklink, 'npm run build:emulator')
for (const file of [`ffmpeg${EXE}`, `ffprobe${EXE}`, 'FFMPEG-LICENSE.txt', 'FFMPEG-NOTICE.txt']) need(join(ffmpeg, file), 'npm run build:ffmpeg')
for (const file of ['rms.abs', 'a.img', 'b.img', 'sram.bin']) need(join(ROOT, 'web/defaults', file), 'npm run snapshot:web')

rmSync(dest, { recursive: true, force: true })
mkdirSync(join(dest, 'emulator'), { recursive: true })
cpSync(emulator, join(dest, `emulator/bve9100${EXE}`))
cpSync(decklink, join(dest, `emulator/bve-decklink${EXE}`))
cpSync(join(ROOT, 'ui'), join(dest, 'emulator/ui'), { recursive: true })
cpSync(join(ROOT, 'web/defaults'), join(dest, 'emulator/machine'), { recursive: true })
mkdirSync(join(dest, 'bin'))
for (const file of [`ffmpeg${EXE}`, `ffprobe${EXE}`, 'FFMPEG-LICENSE.txt', 'FFMPEG-NOTICE.txt']) cpSync(join(ffmpeg, file), join(dest, 'bin', file))
for (const program of [`emulator/bve9100${EXE}`, `emulator/bve-decklink${EXE}`, `bin/ffmpeg${EXE}`, `bin/ffprobe${EXE}`]) chmodSync(join(dest, program), 0o755)
console.log(relative(ROOT, dest))
