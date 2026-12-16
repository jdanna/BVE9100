// Runs the tests in this folder (npm test)
import { build } from 'esbuild'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const dir = mkdtempSync(join(tmpdir(), 'bve-test-'))
try {
  for (const name of ['frame', 'rate', 'tape', 'monitor', 'floppy', 'export', 'decklink', 'probe', 'speedEditor']) {
    const outfile = join(dir, `${name}.mjs`)
    await build({ entryPoints: [join(import.meta.dirname, `${name}.test.ts`)], outfile, bundle: true, platform: 'node', format: 'esm', logLevel: 'warning', alias: { '@shared': join(import.meta.dirname, '../src/shared') } })
    await import(pathToFileURL(outfile))
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}
