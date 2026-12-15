// What is on the record tape after recordings over each other: npm test
import assert from 'node:assert/strict'
import { placeKey } from '../src/shared/key'
import { newTape, relabel, TapeMap } from '../src/shared/tape'
import { dayOf, fromTimecode, toTimecode } from '../src/shared/timecode'
import type { TapedRecording } from '../src/shared/types'

const media = { B: { key: 'b', name: 'b', start: 100 }, C: { key: 'c', name: 'c', start: 0 } }
const ALL = 0x7c
const same = (n: number) => ({ src: [n, n, n, n], route: '8421' })
const levels = (fader = [0, 0, 0, 0]) => [{ at: 0, fader, mute: [false, false, false, false], patch: {} }]
/** P1 (port B, at frame 1000 at the in point) unless told otherwise */
const rec = (from: number, to: number, more: Partial<TapedRecording> = {}): TapedRecording => ({
  id: 1, port: 'A', in: from, out: to, tracks: ALL, track_changes: [], manual: false, pgm: 2, takes: [],
  audio: { ...same(2), takes: [], levels: levels() },
  decks: [{ port: 'B', at: from, frame: 1000, speed: 1, edit: true }, { port: 'C', at: from, frame: 5000, speed: 1, edit: true }], media, ...more
})
const spans = (map: TapeMap) => map.tracks.map((t) => t.map((s) => `${s.from}-${s.to}:${s.rec}`).join(' '))
const picture = (map: TapeMap, t: number) => map.picture(t).map((l) => [l.media.key, l.frame, +l.gain.toFixed(3)])
const sound = (map: TapeMap, t: number, channel: number) => map.sound(t, channel).map((l) => [l.media.key, l.frame, l.track, +l.gain.toFixed(3)])

const blank = new TapeMap(newTape().recordings)
assert.deepEqual([blank.recorded, blank.picture(10), blank.sound(10, 0)], [null, [], []])

// an insert in the middle of a recording, video only
let map = new TapeMap([rec(0, 100), rec(40, 60, { tracks: 4, pgm: 3 })])
assert.deepEqual(spans(map), ['0-40:0 40-60:1 60-100:0', ...Array(4).fill('0-100:0')])
assert.deepEqual(map.recorded, { from: 0, to: 100 })
assert.deepEqual([39.5, 40, 59.9, 60, 100].map((t) => picture(map, t)), [[['b', 939.5, 1]], [['c', 5000, 1]], [['c', 5019.9, 1]], [['b', 960, 1]], []])
assert.deepEqual(sound(map, 50, 1), [['b', 950, 1, 1]])

// taking the insert off again gives back what was under it
assert.deepEqual(spans(new TapeMap([map.recordings[0]]))[0], '0-100:0')

// a split edit: the picture joins at 20
map = new TapeMap([rec(0, 100, { tracks: 0x78, track_changes: [{ at: 20, tracks: ALL }] })])
assert.deepEqual(spans(map), ['20-100:0', ...Array(4).fill('0-100:0')])

// a dissolve, picture linear and sound at constant power, with A1 down 6 dB from 50 on and A2 muted
map = new TapeMap([rec(0, 100, {
  takes: [{ at: 10, type: 'mix', from: 2, to: 3, frames: 20 }],
  audio: { ...same(2), takes: [{ at: 10, frames: 20, ...same(3) }], levels: [...levels(), { at: 50, fader: [-6, 0, 0, 0], mute: [false, true, false, false], patch: { C: '1421' } }] }
})])
assert.deepEqual(picture(map, 15), [['b', 915, 0.75], ['c', 5015, 0.25]])
assert.deepEqual(sound(map, 20, 0), [['b', 920, 0, 0.707], ['c', 5020, 0, 0.707]])
assert.deepEqual(picture(map, 30), [['c', 5030, 1]])
assert.deepEqual(sound(map, 60, 0), [['c', 5060, 3, 0.501]])
assert.deepEqual(sound(map, 60, 1), [])

// a cut on A3 and A4 a frame into the dissolve leaves the sound of A1 and A2 dissolving
map = new TapeMap([rec(0, 100, { audio: { ...same(2), takes: [{ at: 10, frames: 20, ...same(3) }, { at: 11, frames: 0, src: [3, 3, 2, 2], route: '8421' }], levels: levels() } })])
assert.deepEqual(sound(map, 20, 0), [['b', 920, 0, 0.707], ['c', 5020, 0, 0.707]])
assert.deepEqual(sound(map, 20, 2), [['b', 920, 2, 1]])
assert.deepEqual(sound(map, 30, 1), [['c', 5030, 1, 1]])

// from the recorder itself: a dissolve out of what was already there
const under = rec(0, 100)
const out = rec(50, 100, { pgm: 1, takes: [{ at: 50, type: 'mix', from: 1, to: 3, frames: 10 }], audio: { ...same(1), takes: [{ at: 50, frames: 10, ...same(3) }], levels: levels() } })
map = new TapeMap([under, out])
assert.deepEqual(picture(map, 55), [['b', 955, 0.5], ['c', 5005, 0.5]])
assert.deepEqual(sound(map, 55, 2), [['b', 955, 2, 0.707], ['c', 5005, 2, 0.707]])
assert.deepEqual(picture(new TapeMap([out]), 55), [['c', 5005, 0.5]]) // out of black

// the MAXINE! keyed over the program from 20 to 40, then recorded over with a dissolve out of it (pre-read)
const mx = { key: 'mx', name: 'mx', start: 0 }
const capture = { path: 'mx', marks: [[0, 1000], [30, 2001], [60, 3102]] as [number, number][] } // 3 frames late by the last mark
const key = placeKey(capture, mx, [[0, false], [1667.33, true], [2334.67, false]], (ms) => ((ms - 1000) * 30) / 1001)
assert.deepEqual(key, { media: mx, lines: [{ at: 0, frame: 0 }, { at: 63, frame: 60 }], on: [{ at: -30, on: false }, { at: 20, on: true }, { at: 40, on: false }] })
const keyed = rec(0, 100, { key })
map = new TapeMap([keyed])
const deep = (m: TapeMap, t: number) => m.picture(t).map((l) => [l.media.key, l.frame, +l.gain.toFixed(3), !!l.fill, (l.under ?? []).map((k) => `${k.media.key} ${k.frame}`).join()])
assert.deepEqual([19, 20, 40].map((t) => deep(map, t).length), [1, 2, 1])
assert.deepEqual(deep(map, 30), [['b', 930, 1, false, 'mx 30'], ['mx', 30, 1, true, '']])
map = new TapeMap([keyed, rec(30, 100, { pgm: 1, takes: [{ at: 30, type: 'mix', from: 1, to: 3, frames: 20 }] })])
assert.deepEqual(deep(map, 35), [['b', 935, 0.75, false, 'mx 35'], ['mx', 35, 0.75, true, ''], ['c', 5005, 0.25, false, '']])
assert.deepEqual(deep(new TapeMap([rec(0, 100, { key, pgm: 8 })]), 10), [['mx', 10, 1, true, '']]) // as a source, on AX1

// the editor's KEY edits: the key mixed in over the recorder from 10 to 30, and the keyed picture up from black
const keyer = (key: number, level: number, what: 'key' | 'level') => ({ src: 8, key, level, moves: [{ at: 10, what, src: 8, from: 0, to: 1, frames: 20 }] })
const captured = { ...key, on: [] }
const gains = (m: TapeMap, t: number) => m.picture(t).map((l) => [l.media.key, +l.gain.toFixed(3), ...(l.under ?? []).map((k) => +(k.gain ?? 1).toFixed(3))])
map = new TapeMap([rec(0, 100), rec(0, 100, { pgm: 1, key: captured, keyer: keyer(0, 1, 'key') })])
assert.deepEqual([5, 15, 50].map((t) => gains(map, t)), [[['b', 1]], [['b', 1, 0.25], ['mx', 0.25]], [['b', 1, 1], ['mx', 1]]])
map = new TapeMap([rec(0, 100), rec(0, 100, { pgm: 1, key: captured, keyer: keyer(1, 0, 'level') })])
assert.deepEqual([5, 15, 50].map((t) => gains(map, t)), [[], [['b', 0.25, 1], ['mx', 0.25]], [['b', 1, 1], ['mx', 1]]])

// a deck that stops during the recording, and one with no tape
map = new TapeMap([rec(0, 100, { decks: [{ port: 'B', at: 0, frame: 1000, speed: 1, edit: false }, { port: 'B', at: 30, frame: 1030, speed: 0, edit: false }] })])
assert.deepEqual([picture(map, 29), picture(map, 80)], [[['b', 929, 1]], [['b', 930, 1]]])
assert.deepEqual(picture(new TapeMap([rec(0, 10, { pgm: 4 })]), 5), [])

// bars and tone on AX2, dissolving into P1
map = new TapeMap([rec(0, 100, { pgm: 9, takes: [{ at: 10, type: 'mix', from: 9, to: 2, frames: 20 }], audio: { ...same(9), takes: [{ at: 10, frames: 20, ...same(2) }], levels: levels() } })])
assert.deepEqual([picture(map, 5), picture(map, 15)], [[['bve:bars', 5, 1]], [['bve:bars', 15, 0.75], ['b', 915, 0.25]]])
assert.deepEqual([sound(map, 5, 2), sound(map, 20, 2), sound(map, 40, 2)], [[['bve:bars', 5, 2, 1]], [['bve:bars', 20, 2, 0.707], ['b', 920, 2, 0.707]], [['b', 940, 2, 1]]])
console.log('tape: ok')

// drop-frame timecode
for (const [text, frame] of [['00:00:59;29', 1799], ['00:01:00;02', 1800], ['00:10:00;00', 17982], ['01:00:00;00', 107892], ['01:01:00;02', 109692], ['23:59:59;29', 2589407]] as const) {
  assert.equal(toTimecode(frame, true), text)
  assert.equal(fromTimecode(text, true), frame)
}
assert.deepEqual([fromTimecode('1010000', true), fromTimecode('01:00:00:00'), toTimecode(108000)], [109692, 108000, '01:00:00:00'])
for (let n = 0, before = ''; n < dayOf(true); n++) {
  const text = toTimecode(n, true)
  assert(text > before && !/[1-9]:00;0[01]$/.test(text), text)
  if (n % 97 === 0 || text.includes(':00;')) assert.equal(fromTimecode(text, true), n)
  before = text
}
const plain = relabel(newTape(), false)
assert.deepEqual([plain.start, plain.frames, plain.df, relabel(plain, true)], [58 * 1800, 30 * 1800, false, newTape()])
console.log('drop-frame timecode: ok')
