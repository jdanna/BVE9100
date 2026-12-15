#!/usr/bin/env node
// AUTO REC on a new machine: stores six edits of three players, runs the list and checks what the recorder recorded, to
// the frame (npm run test:autorec, about a minute)
import { spawn } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ROOT = join(import.meta.dirname, '../..'), BASE = 'http://127.0.0.1:8096'
const dir = mkdtempSync(join(tmpdir(), 'bve-autorec-'))
cpSync(join(ROOT, 'web/defaults'), dir, { recursive: true })
const at = (name) => join(dir, name)
const emulator = spawn(join(ROOT, 'build/bve9100'), ['--boot', at('rms.abs'), '--disk-a', at('a.img'), '--disk-b', at('b.img'), '--sram', at('sram.bin'), '--eeprom', at('eeprom.bin'),
  '--ui-root', join(ROOT, 'ui'), '--http', '8096', '--no-gpi-udp', '--stop-with-stdin'], { stdio: ['pipe', 'ignore', 'ignore'] })
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const get = async (path) => (await fetch(BASE + path)).json()
const wire = new Function(`return {${/const WIRE = \{([\s\S]*?)\n\};/.exec(readFileSync(join(ROOT, 'ui/index.html'), 'utf8'))[1]}}`)()
const keys = async (...names) => { for (const name of names) { if (!wire[name]) throw new Error(`no key ${name}`); await fetch(`${BASE}/key`, { method: 'POST', body: wire[name] }); await sleep(250) } }
const screen = async () => (await get('/screen')).rows.map((row) => row.map(([c]) => (c < 32 || c > 126 ? ' ' : String.fromCharCode(c))).join('').trimEnd()).join('\n')

// player, its in point, duration in seconds: one after the other from 01:00:30:00
const EDITS = [['P1', '1010000', 3], ['P2', '1020000', 3], ['P3', '1030000', 2], ['P1', '1013000', 2], ['P2', '1021000', 3], ['P1', '1015000', 3]]
const CROSSPOINT = { P1: 2, P2: 3, P3: 4 }, PORT = { P1: 'B', P2: 'C', P3: 'D' }
const frames = (tc) => { const t = tc.padStart(8, '0'); return ((+t.slice(0, 2) * 60 + +t.slice(2, 4)) * 60 + +t.slice(4, 6)) * 30 + +t.slice(6) }
let failed = false
const check = (what, is, want) => { if (JSON.stringify(is) !== JSON.stringify(want)) { failed = true; console.log(`FAIL ${what}: ${JSON.stringify(is)}, not ${JSON.stringify(want)}`) } else console.log(`ok   ${what}`) }
try {
  for (let i = 0; ; i++) { await sleep(400); if (await get('/status').then((s) => s.realtime, () => false)) break; if (i > 150) throw new Error('no start') }
  await sleep(1500)
  for (const [i, [player, tc, seconds]] of EDITS.entries()) {
    await keys('CUT', player, 'ENTER', player, ...tc, 'SET IN', ...(i ? [] : ['R', ...'1003000', 'SET IN']), ...`${seconds}00`, 'SET DUR', 'STOR ED')
    await sleep(1300)
  }
  await keys('AUTO REC'); await sleep(700); await keys('1', 'ENTER'); await sleep(700); await keys('ENTER')
  await sleep(3000)
  for (let i = 0; i < 90 && /AUTO REC/.test(await screen()); i++) await sleep(500)
  const { recordings } = await get('/edits')
  check('recordings', recordings.length, 1)
  const [r] = recordings
  let t = r.in
  const want = EDITS.map(([player, tc, seconds]) => { const e = { at: t, player, in: frames(tc) }; t += seconds * 30; return e })
  check('length', r.out - r.in, t - r.in)
  check('first source', r.pgm, CROSSPOINT[want[0].player])
  check('cuts', r.takes.map((k) => [k.at, k.to]), want.slice(1).map((e) => [e.at, CROSSPOINT[e.player]]))
  for (const e of want) {
    const move = r.decks.filter((d) => d.port === PORT[e.player] && d.at <= e.at).at(-1)
    check(`${e.player} at ${e.at}`, [move?.speed, move?.frame + e.at - move?.at], [1, e.in])
  }
} catch (err) { failed = true; console.error(err) }
const gone = new Promise((done) => emulator.once('exit', done))
emulator.stdin.end()
await gone
rmSync(dir, { recursive: true, force: true })
process.exit(failed ? 1 : 0)
