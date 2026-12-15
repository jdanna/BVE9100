#!/usr/bin/env node
// On Windows the build tools (gcc, cmake, ninja, sh, nasm) come from MSYS2 UCRT64, which npm run setup installs in C:\msys64
// (MSYS2_ROOT for another folder). Those folders are not on the Windows PATH, so the npm scripts that build run through this:
//
//   node scripts/msys2.mjs <program> [arguments]
//
// It puts MSYS2's ucrt64\bin and usr\bin at the front of PATH and runs the program, as an MSYS2 UCRT64 shell would. On macOS
// and Linux, and in an MSYS2 shell, it only runs the program.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** The environment for a build: on Windows with MSYS2 UCRT64's tools first on PATH */
export function buildEnv(env = process.env) {
  if (process.platform !== 'win32' || env.MSYSTEM) return env // an MSYS2 shell has its own PATH, as the CI job has
  const root = env.MSYS2_ROOT || 'C:\\msys64'
  const bins = [join(root, 'ucrt64', 'bin'), join(root, 'usr', 'bin')]
  if (!bins.every((bin) => existsSync(bin))) return env
  const key = Object.keys(env).find((name) => name.toUpperCase() === 'PATH') ?? 'Path'
  const rest = (env[key] ?? '').split(';').filter((dir) => dir && !bins.some((bin) => dir.toLowerCase() === bin.toLowerCase()))
  return { ...env, [key]: [...bins, ...rest].join(';'), MSYSTEM: 'UCRT64', CHERE_INVOKING: '1' }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [program, ...args] = process.argv.slice(2)
  if (!program) throw new Error('Usage: node scripts/msys2.mjs <program> [arguments]')
  const result = spawnSync(program, args, { stdio: 'inherit', env: buildEnv() })
  if (result.error?.code === 'ENOENT') {
    console.error(`${program} is missing.${process.platform === 'win32' ? ' Run npm run setup, which installs it in MSYS2 (C:\\msys64).' : ''}`)
    process.exit(1)
  }
  if (result.error) throw result.error
  process.exit(result.status ?? 1)
}
