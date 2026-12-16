#!/usr/bin/env node
// The ends of a player's tape (`limits <first> <last>` on a virtual VTR, as the desktop app sends them for a deck with a
// file: 10 s before its first picture and after its last). P1 gets 01:00:00:00 to 01:00:40:00, as for a 20 s file from
// 01:00:10:00. Checks GO TO, a cue, play, FF, REW, shuttle and jog at the ends, through HTTP and through the editor's keys;
// then a preview and a recording whose pre-roll would start before the first end, and a recording whose source runs past
// the last. `npm run test:limits`, after `npm run build:desktop`. Works on copies in a temporary folder.

import { spawn } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const PORT = Number(process.env.BVE_PORT) || 8097
const BASE = `http://127.0.0.1:${PORT}`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const wires = new Function(`return {${readFileSync(join(ROOT, 'ui/index.html'), 'utf8').match(/const WIRE = \{([\s\S]*?)\n\};/)[1]}}`)()

const dir = mkdtempSync(join(tmpdir(), 'bve-limits-'))
for (const [from, to] of [['work/sys1.img', 'a.img'], ['work/sys2.img', 'b.img'], ['web/defaults/sram.bin', 'sram.bin']]) copyFileSync(join(ROOT, from), join(dir, to))
const emulator = spawn(join(ROOT, 'build/bve9100'), ['--boot', 'work/raw/rms.abs', '--disk-a', join(dir, 'a.img'), '--disk-b', join(dir, 'b.img'),
  '--sram', join(dir, 'sram.bin'), '--eeprom', join(dir, 'eeprom.bin'), '--no-gpi-udp', '--http', String(PORT)], { cwd: ROOT, stdio: 'ignore' })

const get = async (path) => (await fetch(BASE + path)).json()
const post = (path, body) => fetch(BASE + path, { method: 'POST', body })
async function until(what, seconds, test) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(100)) {
    const value = await test().catch(() => null)
    if (value) return value
  }
  throw new Error(`timed out: ${what}`)
}
async function keys(...names) {
  for (const name of names) {
    assert(wires[name], `no key ${name}`)
    await post('/key', wires[name])
    await sleep(300)
  }
}
const tc = (text) => [...text]
const frames = (h, m, s, f = 0) => ((h * 60 + m) * 60 + s) * 30 + f // on the players' tapes
const drop = (h, m, s, f = 0) => frames(h, m, s, f) - 2 * (h * 60 + m - Math.floor((h * 60 + m) / 10)) // the recorder's
const p1 = async () => (await get('/devices')).find((d) => d.port === 'B')
const p1do = async (command) => assert.equal((await post('/devices/B', command)).status, 200, command)
const parked = () => until('the decks to park', 40, async () => (await get('/devices')).every((d) => d.kind !== 'vtr' || !d.edit.active))
const recordings = async () => (await get('/edits')).recordings
const FIRST = frames(1, 0, 0), LAST = frames(1, 0, 40)
// P1 stops at an end: in `mode`, and stays there
async function stopsAt(frame, mode, what) {
  const deck = await until(what, 20, async () => {
    const d = await p1()
    return d.frame === frame && d.speed === 0 && d.mode === mode && d
  })
  await sleep(500)
  assert.deepEqual([(await p1()).frame, (await p1()).mode], [frame, mode], what)
  return deck
}

try {
  await until('the boot', 90, async () => (await get('/status')).realtime)
  await sleep(1000)

  assert.equal((await post('/devices/B', 'limits 200 100')).status, 400)
  await p1do(`limits ${FIRST} ${LAST}`)
  const deck = await p1()
  assert.deepEqual([deck.limits, deck.end], [[FIRST, LAST], 'first'])
  assert.equal((await get('/devices')).find((d) => d.port === 'A').limits, null, 'the recorder has none')

  // HTTP: goto and cue land on the ends; play, FF and REW stop there
  await p1do(`goto ${FIRST - 5000}`)
  assert.deepEqual([(await p1()).frame, (await p1()).end], [FIRST, 'first'])
  await p1do(`cue ${LAST + 5000}`)
  await stopsAt(LAST, 'still', 'a cue past the last end lands on it')
  assert.equal((await p1()).end, 'last')
  await p1do(`goto ${LAST - 30}`)
  await p1do('play')
  await stopsAt(LAST, 'stop', 'play stops at the last end')
  await p1do('rew')
  await stopsAt(FIRST, 'stop', 'REW stops at the first end')
  await p1do('ff')
  await stopsAt(LAST, 'stop', 'FF stops at the last end')
  console.log('HTTP: goto, cue, play, FF and REW: ok')

  // the editor: GO TO past an end, shuttle and jog with the search dial
  await keys('P1', ...tc('1000000'), 'SET IN', 'GO TO')
  await stopsAt(FIRST, 'still', 'GO TO before the first end')
  await keys('SHTL')
  await post('/dial', '+60')
  await until('P1 to shuttle', 10, async () => (await p1()).mode === 'shuttle' && (await p1()).speed > 0)
  await post('/dial', '-60')
  await post('/dial', '-60')
  await stopsAt(FIRST, 'shuttle', 'shuttle back stops at the first end, and the deck stays in shuttle')
  await post('/dial', '+120') // the dial's place sets the speed: back past the middle, forward
  await until('P1 to shuttle away from the end', 10, async () => (await p1()).frame > FIRST)
  await keys('JOG')
  await p1do(`goto ${FIRST + 5}`)
  await keys('JOG')
  await post('/dial', '-200')
  await until('P1 to jog to the first end', 10, async () => (await p1()).frame === FIRST)
  await sleep(500)
  assert.equal((await p1()).frame, FIRST)
  await keys('STOP')
  console.log('editor: GO TO, shuttle and jog: ok')

  // a preview and a recording whose pre-roll would start before the first end: P1 parks on the end, rolls 120 frames
  // before its in point and is there on time
  await keys('CUT', 'P1', 'ENTER', 'P1', ...tc('1000400'), 'SET IN', 'R', ...tc('1003000'), 'SET IN', ...tc('1000'), 'SET DUR')
  await keys('PREVIEW')
  await until('P1 to park on the first end', 40, async () => {
    const d = await p1()
    return d.edit.active && d.mode === 'still' && d.frame === FIRST
  })
  const seen = await until('the recorder at the in point', 40, async () => {
    const all = await get('/devices')
    const r = all.find((d) => d.port === 'A')
    return r.mode === 'play' && r.frame >= drop(1, 0, 30) && { r: r.frame, p: all.find((d) => d.port === 'B').frame }
  })
  assert(Math.abs(seen.p - seen.r + drop(1, 0, 30) - frames(1, 0, 4)) <= 2, `P1 in step with the recorder: ${JSON.stringify(seen)}`)
  await parked()
  await sleep(1000)
  await keys('REC')
  const short = await until('the recording', 60, async () => (await recordings()).find((r) => r.id === 1 && r.out !== null))
  await parked()
  assert.deepEqual([short.in, short.out], [drop(1, 0, 30), drop(1, 0, 40)])
  assert.deepEqual(short.decks.filter((d) => d.port === 'B'), [{ port: 'B', at: short.in, frame: frames(1, 0, 4), speed: 1, edit: true }])
  console.log('pre-roll before the first end, previewed and recorded: ok')

  // a recording from P1 at 01:00:35:00 for 10 s: P1 holds its last picture from 01:00:40:00, and the edit ends as it should
  await sleep(1000)
  await keys('CUT', 'P1', 'ENTER', 'P1', ...tc('1003500'), 'SET IN', 'R', ...tc('1004000'), 'SET IN', ...tc('1000'), 'SET DUR', 'REC')
  const long = await until('the long recording', 60, async () => (await recordings()).find((r) => r.id === 2 && r.out !== null))
  await parked()
  assert.deepEqual([long.in, long.out], [drop(1, 0, 40), drop(1, 0, 50)])
  const b = long.decks.filter((d) => d.port === 'B')
  assert.deepEqual(b[0], { port: 'B', at: long.in, frame: frames(1, 0, 35), speed: 1, edit: true })
  assert(b.some((d) => d.frame === LAST && d.speed === 0), `P1 holds at the last end: ${JSON.stringify(b)}`)
  assert((await p1()).frame <= LAST)
  console.log('a source past the last end, recorded: ok')

  await p1do('limits off')
  await p1do(`goto ${FIRST - 5000}`)
  assert.deepEqual([(await p1()).frame, (await p1()).limits], [FIRST - 5000, null])
  console.log('limits off: ok')
} catch (err) {
  console.error(err.message, '\n', JSON.stringify(await get('/devices').catch(() => null)))
  process.exitCode = 1
} finally {
  const gone = new Promise((r) => emulator.once('exit', r))
  emulator.kill('SIGINT')
  await gone
  rmSync(dir, { recursive: true, force: true })
}
