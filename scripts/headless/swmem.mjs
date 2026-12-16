#!/usr/bin/env node
// SWMEM on a new machine, through the editor's keys: an edit with three events of M/E 1 (tools/mkdlg.py), KEY CUT at the
// in point and at two seconds, which put the key on and take it off, and CUT at three, which takes the preset bus. SWMEM
// stores the switcher's panel at the first STOR ED and puts it back before the events run. Checks the switcher frame by
// frame in a preview (the key stays on from the in point: the edit's own cut there, a frame later in a preview, took it
// off before), then the recordings of CTRL+REC and of AUTO REC with a second edit (GET /edits), and that the next edit,
// without events, has no key. `npm run test:swmem`, after `npm run build:desktop`. Works on copies in a temporary folder.

import { spawn } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const PORT = Number(process.env.BVE_PORT) || 8098
const BASE = `http://127.0.0.1:${PORT}`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const wires = new Function(`return {${readFileSync(join(ROOT, 'ui/index.html'), 'utf8').match(/const WIRE = \{([\s\S]*?)\n\};/)[1]}}`)()

const dir = mkdtempSync(join(tmpdir(), 'bve-swmem-'))
for (const [from, to] of [['work/sys1.img', 'a.img'], ['work/sys2.img', 'b.img'], ['web/defaults/sram.bin', 'sram.bin']]) copyFileSync(join(ROOT, from), join(dir, to))
const emulator = spawn(join(ROOT, 'build/bve9100'), ['--boot', 'work/raw/rms.abs', '--disk-a', join(dir, 'a.img'), '--disk-b', join(dir, 'b.img'),
  '--sram', join(dir, 'sram.bin'), '--eeprom', join(dir, 'eeprom.bin'), '--no-gpi-udp', '--http', String(PORT)], { cwd: ROOT, stdio: 'ignore' })

const get = async (path) => (await fetch(BASE + path)).json()
async function until(what, seconds, test) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(200)) {
    const value = await test().catch(() => null)
    if (value) return value
  }
  throw new Error(`timed out: ${what}`)
}
async function keys(...names) {
  for (const name of names) {
    assert(wires[name], `no key ${name}`)
    await fetch(`${BASE}/key`, { method: 'POST', body: wires[name] })
    await sleep(300)
  }
}
const tc = (text) => [...text]
const switcher = async () => (await get('/devices')).find((d) => d.kind === 'switcher')
const panel = async (...commands) => { for (const c of commands) await fetch(`${BASE}/devices/E`, { method: 'POST', body: c }) }
const recordings = async () => (await get('/edits')).recordings
const parked = () => until('the decks to park', 40, async () => (await get('/devices')).every((d) => d.kind !== 'vtr' || !d.edit.active))
const frames = (h, m, s, f = 0) => ((h * 60 + m) * 60 + s) * 30 + f
const drop = (h, m, s, f = 0) => frames(h, m, s, f) - 2 * (h * 60 + m - Math.floor((h * 60 + m) / 10)) // the recorder's tape is drop-frame
const screen = async () => (await get('/screen')).rows.map((row) => row.map(([c]) => (c < 32 || c > 126 ? ' ' : String.fromCharCode(c))).join('')).join('\n')
// SET EFF: the bank (F1, M/E 1), then its effect keys
const [ME1, CUT, KEY_CUT] = ['F1', 'F1', 'F3']
const event = async (effect, at) => { await keys('F4', ME1, effect, 'ENTER', ...tc(at), 'SET IN', 'STOR ED'); await sleep(2500) }

// The recording of an edit from IN: the key on at `on` frames (0 = the in point) and off at two seconds, M/E 1 from P1 to
// `to` (on PVW in the panel) at three
function check(r, IN, on, to, what) {
  assert.deepEqual([r.in, r.out, r.pgm], [IN, IN + 150, 2], what)
  assert.deepEqual(r.takes, [{ at: IN + 90, type: 'cut', from: 2, to, frames: 0 }], what)
  const off = { at: IN + 60, what: 'key', src: 8, from: 1, to: 0, frames: 0 }
  assert.deepEqual(r.keyer, on ? { src: 8, key: 0, level: 1, moves: [{ at: IN + on, what: 'key', src: 8, from: 0, to: 1, frames: 0 }, off] }
    : { src: 8, key: 1, level: 1, moves: [off] }, what)
}

try {
  await until('the boot', 90, async () => (await get('/status')).realtime)
  await sleep(1000)

  // the panel when the events are stored: P1 on M/E 1, P3 on PVW, the downstream key on
  await keys('CUT', 'P1', 'ENTER', 'P1', ...tc('1010000'), 'SET IN', 'R', ...tc('1021000'), 'SET IN', ...tc('500'), 'SET DUR')
  await panel('pgm 2', 'pst 4', 'dsk 1')
  await keys('SWMEM')
  await event(KEY_CUT, '1021000')
  await event(KEY_CUT, '1021200')
  await event(CUT, '1021300')
  assert.match(await screen(), /003\/003 ME1-CUT/)
  assert.equal((await switcher()).stored, 0)
  await keys('RET')
  console.log('three events stored, and the panel: ok')

  // the panel changes; the preview puts it back, and the key goes on and off once each
  await panel('pgm 10', 'pst 9', 'dsk 0')
  const before = await switcher()
  await keys('PREVIEW')
  const seen = []
  const IN = drop(1, 2, 10)
  for (const end = Date.now() + 40000; Date.now() < end; await sleep(10)) {
    const [s, r] = await get('/devices').then((all) => [all.find((d) => d.kind === 'switcher'), all.find((d) => d.port === 'A')])
    const now = { key: s.keyer.key.to, pgm: s.pgm, dsk: s.dsk }
    if (r.mode === 'play' && (!seen.length || JSON.stringify(seen.at(-1).now) !== JSON.stringify(now))) seen.push({ at: r.frame - IN, now })
    if (r.mode === 'play' && r.frame > IN + 120) break
  }
  await parked()
  const after = await switcher()
  console.log('preview:', JSON.stringify(seen))
  assert.equal(after.snapshot, 0)
  assert.equal(after.keyer.changes - before.keyer.changes, 2, 'the key goes on and off once each')
  const keyed = seen.filter((s) => s.now.key === 1)
  assert(keyed.length && keyed[0].at >= -1 && keyed[0].at <= 2, 'the key goes on at the in point')
  const off = seen.find((s) => s.at > keyed[0].at && s.now.key === 0)
  assert(off && off.at >= 58 && off.at <= 63, 'and off at two')
  assert(seen.filter((s) => s.at >= 0).every((s) => s.now.dsk), 'the downstream key is on as in the panel')
  const cut = seen.find((s) => s.now.pgm === 4)
  assert(cut && cut.at >= 88 && cut.at <= 93, 'M/E 1 cuts to P3 at three seconds')
  console.log('preview, with the panel put back: ok')

  await panel('pgm 10', 'pst 9', 'dsk 0')
  await keys('REC')
  const recorded = await until('the recording', 60, async () => (await recordings()).find((r) => r.id === 1 && r.out !== null))
  await parked()
  await sleep(1500)
  check(recorded, IN, 0, 4, 'CTRL+REC')
  assert.equal((await switcher()).dsk, true)
  console.log('CTRL+REC: ok')

  // a second edit with the same events, stored in the EDL with another panel (P2 on PVW, no downstream key), then AUTO REC
  // from that edit: it records the edits that are not recorded yet
  await keys('CUT', 'P1', 'ENTER', 'P1', ...tc('1010000'), 'SET IN', 'R', ...tc('1022000'), 'SET IN', ...tc('500'), 'SET DUR')
  await panel('pgm 2', 'pst 3', 'dsk 0')
  await keys('SWMEM')
  await event(KEY_CUT, '1022100')
  await event(KEY_CUT, '1022200')
  await event(CUT, '1022300')
  await keys('RET', 'STOR ED')
  await sleep(1500)
  await panel('pgm 10', 'pst 9', 'dsk 1')
  await keys('AUTO REC'); await sleep(700); await keys('2', 'ENTER'); await sleep(700); await keys('ENTER')
  const auto = await until('the AUTO REC recording', 90, async () => (await recordings()).find((r) => r.id === 2 && r.out !== null))
  await parked()
  await sleep(1500)
  check(auto, drop(1, 2, 20), 30, 3, 'AUTO REC')
  assert.equal((await switcher()).dsk, false)
  console.log('AUTO REC: ok')

  // the next edit has no events: no key, and the switcher does not put the panel back
  await keys('CUT', 'P2', 'ENTER', 'P2', ...tc('1010000'), 'SET IN', 'R', ...tc('1024000'), 'SET IN', ...tc('200'), 'SET DUR')
  await panel('key 1')
  await keys('REC')
  const next = await until('the next recording', 60, async () => (await recordings()).find((r) => r.id === 3 && r.out !== null))
  await parked()
  assert.equal(next.pgm, 3)
  // the log leaves the keyer out of a recording in which it stays off
  assert.deepEqual([next.keyer?.key ?? 0, (next.keyer?.moves ?? []).filter((m) => m.at >= next.in)], [0, []])
  console.log('the next edit, without events: ok')
} catch (err) {
  console.error(err.message, '\n', JSON.stringify(await get('/edits').catch(() => null)), '\n', await screen().catch(() => ''))
  process.exitCode = 1
} finally {
  const gone = new Promise((r) => emulator.once('exit', r))
  emulator.kill('SIGINT')
  await gone
  rmSync(dir, { recursive: true, force: true })
}
