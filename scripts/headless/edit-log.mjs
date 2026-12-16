#!/usr/bin/env node
// Makes edits on the keyboard of a new machine and checks the as-run log (GET /edits). Only what the record deck really
// recorded may be in it: not an edit that was stored in the EDL or previewed, and only the recorded part of one that
// was stopped. Cuts, dissolves, an audio-only insert and a split edit must be there exactly as in the EDL,
// picture and sound (the audio mixer follows the editor), with the fader moves. Run `npm run build:desktop` first. Works on
// copies in a temporary folder, so your own setup and EDL are not touched.

import { spawn } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const PORT = Number(process.env.BVE_PORT) || 8094
const BASE = `http://127.0.0.1:${PORT}`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const wires = new Function(`return {${readFileSync(join(ROOT, 'ui/index.html'), 'utf8').match(/const WIRE = \{([\s\S]*?)\n\};/)[1]}}`)()

const dir = mkdtempSync(join(tmpdir(), 'bve-edits-'))
for (const [from, to] of [['work/sys1.img', 'a.img'], ['work/sys2.img', 'b.img'], ['web/defaults/sram.bin', 'sram.bin']]) copyFileSync(join(ROOT, from), join(dir, to))
const emulator = spawn(join(ROOT, 'build/bve9100'), ['--boot', 'work/raw/rms.abs', '--disk-a', join(dir, 'a.img'), '--disk-b', join(dir, 'b.img'),
  '--sram', join(dir, 'sram.bin'), '--eeprom', join(dir, 'eeprom.bin'), '--no-gpi-udp', '--http', String(PORT)], { cwd: ROOT, stdio: 'ignore' })

const get = async (path) => (await fetch(BASE + path)).json()
async function until(what, seconds, test) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(250)) {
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
const tc = (text) => [...text] // digits of a timecode, leading zeros left out
async function record(id) {
  await keys('REC')
  const done = await until(`recording ${id}`, 60, async () => (await get('/edits')).recordings.find((r) => r.id === id && r.out !== null))
  await until('the decks to park', 40, async () => (await get('/devices')).every((d) => d.kind !== 'vtr' || !d.edit.active))
  await sleep(1500)
  return done
}
const frames = (h, m, s, f = 0) => ((h * 60 + m) * 60 + s) * 30 + f // on the players' tapes
const drop = (h, m, s, f = 0) => frames(h, m, s, f) - 2 * (h * 60 + m - Math.floor((h * 60 + m) / 10)) // on the recorder's: the default setup is drop-frame
const deck = (r, port) => r.decks.filter((d) => d.port === port)
const sound = (r) => ({ in: r.audio.src, takes: r.audio.takes })
const four = (n) => [n, n, n, n]
const mixer = (command) => fetch(`${BASE}/devices/F`, { method: 'POST', body: command })
const roll = (port, at, frame) => [{ port, at, frame, speed: 1, edit: true }]

try {
  await until('the boot', 60, async () => (await get('/status')).realtime)
  await sleep(1000)

  await keys('P1', ...tc('1001000'), 'SET IN', 'R', ...tc('1002000'), 'SET IN', ...tc('200'), 'SET DUR')
  const recordings = async () => (await get('/edits')).recordings
  const vtrs = async () => (await get('/devices')).filter((d) => d.kind === 'vtr')
  const parked = () => until('the decks to park', 40, async () => (await vtrs()).every((d) => !d.edit.active))

  await keys('PREVIEW')
  await until('the preview to play past the in point', 40, async () => (await vtrs()).some((d) => d.port === 'A' && d.mode === 'play' && d.frame > drop(1, 0, 20) + 15))
  await parked()
  await sleep(1500)
  assert.deepEqual(await recordings(), [])
  console.log('preview records nothing: ok')

  const cut = await record(1)
  assert.deepEqual([cut.port, cut.in, cut.out, cut.tracks, cut.pgm, cut.takes], ['A', drop(1, 0, 20), drop(1, 0, 22), 0x1c, 2, []])
  assert.deepEqual(deck(cut, 'B'), roll('B', cut.in, frames(1, 0, 10)))
  assert.deepEqual(sound(cut), { in: four(2), takes: [] })
  assert.deepEqual(cut.track_changes, [])
  console.log('cut: ok')

  await keys('DISS', 'P1', 'ENTER', 'P2', 'ENTER', 'P1', ...tc('1003000'), 'SET IN', 'P2', ...tc('1004000'), 'SET IN', 'R', ...tc('1002200'), 'SET IN', ...tc('300'), 'SET DUR')
  const mix = await record(2)
  assert.deepEqual([mix.in, mix.out, mix.pgm], [drop(1, 0, 22), drop(1, 0, 25), 2])
  assert.deepEqual(mix.takes, [{ at: mix.in, type: 'mix', from: 2, to: 3, frames: 30 }])
  assert.deepEqual(deck(mix, 'B'), roll('B', mix.in, frames(1, 0, 30)))
  assert.deepEqual(deck(mix, 'C'), roll('C', mix.in, frames(1, 0, 40)))
  assert.deepEqual(sound(mix), { in: four(2), takes: [{ at: mix.in, frames: 30, src: four(3), route: '8421' }] })
  console.log('dissolve, picture and sound: ok')

  await keys('V', 'P2', ...tc('1005000'), 'SET IN', 'R', ...tc('1002100'), 'SET IN', ...tc('200'), 'SET DUR')
  const audio = await record(3)
  assert.deepEqual([audio.in, audio.out, audio.tracks], [drop(1, 0, 21), drop(1, 0, 23), 0x18])
  assert.deepEqual(deck(audio, 'C'), roll('C', audio.in, frames(1, 0, 50)))
  assert(deck(audio, 'B').every((d) => !d.edit), 'P1 is not part of the audio insert')
  assert.deepEqual(sound(audio), { in: four(3), takes: [] })
  console.log('audio-only insert: ok')

  // sound one second ahead of the picture (P2, the source left by the dissolve), with the mixer moved meanwhile
  await keys('V', 'P2', ...tc('1010000'), 'SET IN', 'R', ...tc('1004500'), 'SET IN', ...tc('300'), 'SET DUR', 'SPLIT', ...tc('100'), 'ENTER', 'REC')
  await until('the split edit to record', 40, async () => (await recordings()).length === 4)
  await sleep(500)
  for (const command of ['fader 1 -6', 'mute 2 1', 'patch C 8811']) await mixer(command)
  const split = await until('the split edit to end', 20, async () => (await recordings()).find((r) => r.id === 4 && r.out !== null))
  await parked()
  await sleep(1500)
  assert.deepEqual([split.in, split.out, split.tracks], [drop(1, 0, 44), drop(1, 0, 48), 0x18])
  assert.deepEqual(split.track_changes, [{ at: drop(1, 0, 45), tracks: 0x1c }])
  assert.deepEqual(split.takes, [{ at: drop(1, 0, 45), type: 'cut', from: 1, to: 3, frames: 0 }])
  assert.deepEqual(sound(split), { in: four(3), takes: [] })
  assert.deepEqual(deck(split, 'C'), roll('C', split.in, frames(1, 0, 59)))
  const { levels } = split.audio
  assert.equal(levels[0].at, split.in)
  assert.deepEqual(levels[0].fader, [0, 0, 0, 0])
  const last = levels.at(-1)
  assert(last.at > split.in + 10 && last.at < split.out)
  assert.deepEqual([last.fader, last.mute, last.patch.C], [[-6, 0, 0, 0], [false, true, false, false], '8811'])
  console.log('split edit with faders moved: ok')

  await keys('P1', ...tc('1001000'), 'SET IN', 'R', ...tc('1003000'), 'SET IN', ...tc('500'), 'SET DUR', 'SPLIT', 'F5', 'ENTER', 'STOR ED')
  await until('the stored edit to show in the EDL', 10, async () => (await get('/screen')).rows.some((row) => {
    const text = row.map(([code]) => String.fromCharCode(code)).join('')
    return text.includes('01:00:30,00') && text.includes('01:00:35,00')
  }))
  await sleep(3000)
  assert.equal((await recordings()).length, 4)
  console.log('storing an edit in the EDL records nothing: ok')

  await keys('P1', ...tc('1001000'), 'SET IN', 'R', ...tc('1004000'), 'SET IN', ...tc('500'), 'SET DUR', 'REC')
  await until('the recorder to go into record', 40, async () => (await recordings()).length === 5)
  const started = (await recordings())[4]
  assert.equal(started.out, null)
  await sleep(1500)
  await keys('ALL STOP')
  const stopped = await until('the recording to end', 10, async () => (await recordings()).find((r) => r.id === 5 && r.out !== null))
  const tape = (await vtrs()).find((d) => d.port === 'A')
  console.log(`stopped after ${stopped.out - stopped.in} of 150 frames, deck at ${tape.frame}`)
  assert.equal(stopped.in, drop(1, 0, 40))
  assert(stopped.out - stopped.in > 30 && stopped.out - stopped.in < 120, 'only part of the edit is recorded')
  await sleep(6000)
  assert.deepEqual((await recordings())[4], stopped)
  assert.equal((await recordings()).length, 5)
  console.log('a stopped edit keeps only what was recorded: ok')

  // pre-read: a dissolve from what is already on the record tape to P2
  await keys('DISS', 'R', 'ENTER', 'P2', 'ENTER', 'P2', ...tc('1003000'), 'SET IN', 'R', ...tc('1002100'), 'SET IN', ...tc('200'), 'SET DUR')
  const pre = await record(6)
  assert.deepEqual([pre.in, pre.out, pre.pgm], [drop(1, 0, 21), drop(1, 0, 23), 1])
  assert.deepEqual(pre.takes, [{ at: pre.in, type: 'mix', from: 1, to: 3, frames: 30 }])
  // A3 and A4, which are not recorded, go back to the recorder meanwhile: that must leave the dissolve on A1 and A2 alone
  assert.deepEqual(sound(pre), { in: four(1), takes: [{ at: pre.in, frames: 30, src: four(3), route: '8421' }, { at: pre.in + 1, frames: 0, src: [3, 3, 1, 1], route: '8421' }] })
  console.log('dissolve from the recorder: ok')

  // key edits: AX1 over the recorder. MIX IN brings in the key, FADE IN the whole picture from black
  for (const [name, at, start, what] of [['F2', '1005000', { key: 0, level: 1 }, 'key'], ['F4', '1010000', { key: 1, level: 0 }, 'level']]) {
    await keys('KEY', name, 'R', 'ENTER', 'AUX1', 'ENTER', 'R', ...tc(at), 'SET IN', ...tc('200'), 'SET DUR')
    const keyed = await record(name === 'F2' ? 7 : 8)
    assert.deepEqual([keyed.pgm, keyed.takes], [1, []])
    assert.deepEqual(keyed.keyer, { src: 8, ...start, moves: [{ at: keyed.in, what, src: 8, from: 0, to: 1, frames: 30 }] })
  }
  console.log('keys mixed and faded in: ok')

  // bars and tone from AX2, over a minute mark: two seconds are 60 frames, whatever the numbers say
  await keys('CUT', 'AUX2', 'ENTER', 'R', ...tc('1015900'), 'SET IN', ...tc('200'), 'SET DUR')
  const bars = await record(9)
  assert.deepEqual([bars.in, bars.out, bars.pgm, bars.takes], [drop(1, 1, 59), drop(1, 1, 59) + 60, 9, []])
  assert.deepEqual(sound(bars), { in: four(9), takes: [] })
  console.log('AX2, over a minute mark in drop frame: ok')

  // a preview sends the sources on the same frame as the dissolve, an edit a frame earlier: both must go to the new source
  await keys('DISS', 'MONI-BLACK', 'MONI-AUX2', 'R', ...tc('1012000'), 'SET IN', ...tc('200'), 'SET DUR')
  const n = (await recordings()).length
  await keys('PREVIEW')
  const buses = await until('the dissolve in the preview', 60, async () => {
    const all = await get('/devices')
    const [video, sound] = ['switcher', 'mixer'].map((kind) => all.find((d) => d.kind === kind))
    return video.in_transition && sound.in_transition && [video.take.from, video.take.to, sound.to.src.slice(0, 2)]
  })
  // V, A1 and A2 are in the edit
  assert.deepEqual(buses, [10, 9, [9, 9]])
  await parked()
  await sleep(1500)
  assert.equal((await recordings()).length, n)
  const toBars = await record(n + 1)
  assert.deepEqual([toBars.pgm, toBars.takes], [10, [{ at: toBars.in, type: 'mix', from: 10, to: 9, frames: 30 }]])
  console.log('dissolve from black to AX2, previewed and recorded: ok')

  // events of the switcher's and the mixer's own menus (tools/mkdlg.py): the key of M/E 1 mixes in and cuts out, P2 goes
  // on the preset bus and M/E 1 mixes to it; A1 and A2 fade to silence
  await keys('CUT', 'P1', 'ENTER', 'P1', ...tc('1010000'), 'SET IN', 'R', ...tc('1014000'), 'SET IN', ...tc('500'), 'SET DUR')
  const event = async (effect, at) => { await keys('F4', ...effect, 'ENTER', ...tc(at), 'SET IN', 'STOR ED'); await sleep(2500) }
  const [ME1, MIX, KEY_CUT, KEY_MIX] = ['F1', 'F2', 'F3', 'F4']
  await keys('SWMEM')
  await event([ME1, KEY_MIX, ...tc('100')], '1014100')
  await event([ME1, KEY_CUT], '1014300')
  await event([ME1, '3'], '1014310')
  await event([ME1, MIX, ...tc('15')], '1014315')
  await keys('RET', 'MXMEM')
  await event([...tc('10')], '1014100')
  await event(['F1', 'F2', ...tc('100')], '1014200')
  await keys('RET')
  const events = await record(n + 2)
  const from = events.in
  assert.deepEqual([events.pgm, events.takes], [2, [{ at: from + 105, type: 'mix', from: 2, to: 3, frames: 15 }]])
  assert.deepEqual(events.keyer, { src: 8, key: 0, level: 1, moves: [
    { at: from + 30, what: 'key', src: 8, from: 0, to: 1, frames: 30 }, { at: from + 90, what: 'key', src: 8, from: 1, to: 0, frames: 0 }] })
  // A3 and A4 are not recorded
  assert.deepEqual(events.audio.takes.filter((t) => t.at > from + 1).map((t) => [t.at, t.frames, t.src.slice(0, 2)]), [[from + 60, 30, [10, 10]]])
  console.log('SWMEM and MXMEM events: ok')

  // FRAME CONTROL MODE (INIT MENU 1, item 5) set to NON-DROP: the recorder goes along, at the same timecode
  const recorder = async () => (await vtrs()).find((d) => d.port === 'A')
  assert.equal((await recorder()).df, true)
  await fetch(`${BASE}/devices/A`, { method: 'POST', body: `goto ${drop(1, 5, 10)}` })
  await keys('INIT', 'F8', ...Array(4).fill('CURSOR DOWN'), 'F2', 'RET', 'RET')
  const plain = await until('the recorder to go to non-drop', 5, async () => {
    const d = await recorder()
    return d.df ? null : d
  })
  assert.deepEqual([plain.frame, plain.tc, (await get('/status')).drop_frame], [frames(1, 5, 10), '01:05:10:00', false])
  console.log('drop frame and non-drop by the INIT menu: ok')
} catch (err) {
  console.error(err.message, '\n', JSON.stringify(await get('/edits').catch(() => null)))
  process.exitCode = 1
} finally {
  const gone = new Promise((r) => emulator.once('exit', r))
  emulator.kill('SIGINT')
  await gone
  rmSync(dir, { recursive: true, force: true })
}
