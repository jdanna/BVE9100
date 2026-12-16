// The frame rate rules (src/shared/rate.ts): which plan a source gets, and the exact cadence of its fields
import assert from 'node:assert/strict'
import { FRAME_PLAN, PULL_DOWN, pictureFor, planFor, ratePlan, slotsAt, slotTime, tapeFrames, fileSeconds, type RatePlan } from '../src/shared/rate'

const plan = (rate: string, more: { avg?: string; interlaced?: boolean; native?: boolean } = {}): RatePlan => ratePlan({ rate, avg: rate, ...more })
const kind = (p: RatePlan): string => `${p.name} ${p.cadence} ${p.speed === 1 ? 1 : '1000/1001'} ${p.slots.join('/')}${p.split ? ' split' : ''}`

assert.equal(kind(plan('30000/1001')), '29.97p frame 1 30000/1001')
assert.equal(kind(plan('30000/1001', { interlaced: true, native: true })), '29.97i frame 1 30000/1001')
assert.equal(kind(plan('2997/100')), '29.97p frame 1 30000/1001')
assert.equal(kind(plan('30000/1001', { interlaced: true })), '29.97i fields 1 60000/1001 split')
assert.equal(kind(plan('60000/1001')), '59.94p fields 1 60000/1001')
assert.equal(kind(plan('60000/1001', { native: true })), '59.94p fields 1 60000/1001')
assert.equal(kind(plan('24000/1001')), '23.976p pulldown 1 24000/1001')
assert.equal(kind(plan('2397/100')), '23.976p pulldown 1 24000/1001')
assert.equal(kind(plan('24000/1001', { interlaced: true })), '23.976 PsF pulldown 1 24000/1001')
assert.equal(kind(plan('24')), '24p pulldown 1000/1001 24/1')
assert.equal(kind(plan('30')), '30p frame 1000/1001 30/1')
assert.equal(kind(plan('60')), '60p fields 1000/1001 60/1')
assert.equal(kind(plan('25')), '25p pal 1 50/1')
assert.equal(kind(plan('25', { interlaced: true })), '50i pal 1 50/1 split')
assert.equal(kind(plan('50')), '50p pal 1 50/1')
assert.equal(kind(plan('15')), '15p nearest 1 60000/1001')
assert.equal(kind(plan('120')), '120p nearest 1 60000/1001')
// a phone's variable frame rate: r_frame_rate and avg_frame_rate differ
assert.equal(kind(ratePlan({ rate: '30', avg: '1799/60' })), 'variable nearest 1 60000/1001')
assert.equal(ratePlan({ rate: '0/0' }), FRAME_PLAN)
assert.equal(planFor(undefined), FRAME_PLAN)
assert.equal(planFor({ width: 720, height: 486, sar: 10 / 11, interlaced: true, rate: '30000/1001' }).cadence, 'frame')
assert.equal(planFor({ width: 1920, height: 1080, sar: 1, interlaced: true, rate: '30000/1001' }).split, true)
console.log('rate, plans by frame rate and scan: ok')

// [lower field, upper field] of frames 0, 1, 2 ... at play speed
const fields = (p: RatePlan, frames: number, first = 0): number[][] => Array.from({ length: frames }, (_, n) => slotsAt(p, first + n + 0.5, 1))
assert.deepEqual(fields(plan('30000/1001'), 3), [[0, 0], [1, 1], [2, 2]])
assert.deepEqual(fields(plan('60000/1001'), 3), [[0, 1], [2, 3], [4, 5]])
assert.deepEqual(fields(plan('60'), 3), [[0, 1], [2, 3], [4, 5]])
// 2:3 pulldown: AA BB BC CD DD, then again from E
assert.deepEqual(fields(plan('24000/1001'), 10), [[0, 0], [1, 1], [1, 2], [2, 3], [3, 3], [4, 4], [5, 5], [5, 6], [6, 7], [7, 7]])
assert.deepEqual(fields(plan('24'), 5, 500), [[400, 400], [401, 401], [401, 402], [402, 403], [403, 403]])
// each film frame is 2 or 3 fields, in turn
const runs = (list: number[]): number[] => list.reduce<number[]>((all, v, i) => (i && v === list[i - 1] ? [...all.slice(0, -1), all.at(-1)! + 1] : [...all, 1]), [])
assert.deepEqual(runs(fields(plan('24000/1001'), 20).flat()), Array.from({ length: 16 }, (_, i) => (i % 2 ? 3 : 2)))
// PAL: of each 1200 fields, 1001 are fields of the source and 199 repeat the one before: about one in six. The repeats are
// spread evenly: 6 or 7 fields apart.
const pal = fields(plan('50'), 600).flat()
assert.equal(new Set(pal).size, 1001)
assert.ok(pal.every((v, i) => !i || v - pal[i - 1] === 0 || v - pal[i - 1] === 1))
const repeated = pal.map((v, i) => (i && v === pal[i - 1] ? i : -1)).filter((i) => i >= 0)
assert.equal(repeated.length, 199)
assert.ok(repeated.slice(1).every((i, k) => i - repeated[k] === 6 || i - repeated[k] === 7))
assert.deepEqual(fields(plan('50'), 4), [[0, 0], [1, 2], [3, 4], [5, 5]])
// 25p: its pictures are slots 2n and 2n+1
assert.deepEqual(fields(plan('25'), 4).map((f) => f.map((s) => Math.floor(s / 2))), [[0, 0], [0, 1], [1, 2], [2, 2]])
// a still shows one picture in both fields; so do frames of 29.97 played fast
assert.deepEqual(slotsAt(plan('60000/1001'), 10, 0), [20, 20])
assert.deepEqual(slotsAt(plan('24000/1001'), 12, 0), [9, 9])
assert.deepEqual(slotsAt(plan('30000/1001'), 10.5, 2), [10, 10])
console.log('rate, cadences: 59.94p, 2:3 pulldown, PAL field repeats, stills: ok')

// 0.1 % slow: 10 s of 24p are 300 tape frames (10.01 s), and the last one is the file's last picture
const slow = plan('24')
assert.equal(slow.speed, PULL_DOWN)
assert.equal(tapeFrames(slow, 10), 300)
assert.equal(tapeFrames(plan('24000/1001'), 10), 300)
assert.equal(tapeFrames(plan('30'), 1), 30)
assert.deepEqual(slotsAt(slow, 299.5, 1), [239, 239])
assert.equal(fileSeconds(slow, 300), 10)
assert.equal(slotTime(slow, 240), 10)
console.log('rate, 24, 30 and 60 frames 0.1 % slow: lengths: ok')

// by time: the last picture that begins before the middle of the slot, as ffmpeg's fps filter (round=near) picks
const times = Array.from({ length: 20 }, (_, k) => k / 15)
assert.deepEqual(Array.from({ length: 10 }, (_, slot) => pictureFor(plan('15'), slot, times)), [0, 0, 0, 0, 1, 1, 1, 1, 2, 2])
assert.equal(pictureFor(plan('15'), 0, [0.5]), -1)
console.log('rate, by time: ok')
