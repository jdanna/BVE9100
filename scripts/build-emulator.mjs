#!/usr/bin/env node
// npm run build:emulator: builds the emulator and the DeckLink output's program (bve-decklink) for the package, for the
// system this runs on, into build-app/.
// A release build that needs nothing installed: Linux links the C++ runtime statically, Windows (MSYS2 UCRT64) links
// everything statically (CMakeLists.txt), and the Mac build runs on macOS 12 or newer. On Windows, cmake and gcc come from
// MSYS2 (scripts/msys2.mjs).
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildEnv } from './msys2.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const run = (...args) => execFileSync('cmake', args, { cwd: ROOT, stdio: 'inherit', env: buildEnv() })
run('-S', '.', '-B', 'build-app', '-DCMAKE_BUILD_TYPE=Release', '-DCMAKE_OSX_DEPLOYMENT_TARGET=12.0',
  ...(process.platform === 'linux' ? ['-DCMAKE_EXE_LINKER_FLAGS=-static-libstdc++ -static-libgcc'] : []))
run('--build', 'build-app', '-j', '4', '--target', 'bve9100', 'bve-decklink')
