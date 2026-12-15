// Where sources go in the 720x486 frame (src/shared/frame.ts), in exact numbers
import assert from 'node:assert/strict'
import { conform, drawRect, FRAME_ASPECT, isNtsc, parseSar, type Picture } from '../src/shared/frame'

const both = (p: Picture) => [conform(p, 'letterbox'), conform(p, 'centercut')]
const frame = { x: 0, y: 0, w: 720, h: 486 }
const all = (p: Picture) => ({ x: 0, y: 0, w: p.width, h: p.height })

assert.ok(Math.abs(FRAME_ASPECT - 654.5454 / 486) < 1e-5)

// square pixels, 16:9: shown at their true shape on the 10:11 raster
const hd = { width: 1920, height: 1080, sar: 1 }
assert.deepEqual(conform(hd, 'letterbox'), { crop: all(hd), to: { x: 0, y: 60, w: 720, h: 368 }, native: false })
assert.deepEqual(conform(hd, 'centercut'), { crop: { x: 234, y: 0, w: 1454, h: 1080 }, to: frame, native: false })
const hd720 = { width: 1280, height: 720, sar: 1 }
assert.deepEqual(conform(hd720, 'letterbox').to, { x: 0, y: 60, w: 720, h: 368 })
assert.deepEqual(conform(hd720, 'centercut').crop, { x: 156, y: 0, w: 970, h: 720 })
// a file that does not say is square
assert.deepEqual(conform({ ...hd, sar: 0 }), conform(hd))
console.log('frame, square-pixel 16:9: ok')

// 4:3 fills the frame either way
for (const p of [{ width: 640, height: 480, sar: 1 }, { width: 1440, height: 1080, sar: 1 }, { width: 720, height: 576, sar: 12 / 11 }])
  for (const c of both(p)) assert.deepEqual(c, { crop: all(p), to: frame, native: false })
console.log('frame, 4:3: ok')

// NTSC: line for line, 480 lines on lines 4-483
const n486 = { width: 720, height: 486, sar: 10 / 11, interlaced: true }
const n480 = { width: 720, height: 480, sar: 8 / 9, interlaced: true }
for (const c of both(n486)) assert.deepEqual(c, { crop: all(n486), to: frame, native: true })
for (const c of both(n480)) assert.deepEqual(c, { crop: all(n480), to: { x: 0, y: 4, w: 720, h: 480 }, native: true })
for (const sar of [0, 1, 10 / 11, 8 / 9]) assert.ok(isNtsc({ width: 720, height: 480, sar }))
assert.ok(!isNtsc({ width: 720, height: 480, sar: 40 / 33 }))
assert.ok(!isNtsc({ width: 704, height: 480, sar: 10 / 11 }))
console.log('frame, NTSC: ok')

// anamorphic 16:9 NTSC goes by its shape
const wide = { width: 720, height: 480, sar: 40 / 33 }
assert.deepEqual(conform(wide, 'letterbox'), { crop: all(wide), to: { x: 0, y: 64, w: 720, h: 360 }, native: false })
assert.deepEqual(conform(wide, 'centercut'), { crop: { x: 94, y: 0, w: 534, h: 480 }, to: frame, native: false })
// taller than 4:3: bars at the sides, or the middle top to bottom
const phone = { width: 1080, height: 1920, sar: 1 }
assert.deepEqual(conform(phone, 'letterbox'), { crop: all(phone), to: { x: 210, y: 0, w: 300, h: 486 }, native: false })
assert.deepEqual(conform(phone, 'centercut'), { crop: { x: 0, y: 560, w: 1080, h: 802 }, to: frame, native: false })
console.log('frame, anamorphic and tall: ok')

// on a canvas: the crop scaled to the video's own size
assert.deepEqual(drawRect(hd, 'centercut', 1280, 720), [156, 0, 1454 * (1280 / 1920), 720, 0, 0, 720, 486])
assert.deepEqual(drawRect(n480, 'letterbox', 640, 480), [0, 0, 640, 480, 0, 4, 720, 480])
assert.deepEqual(drawRect(undefined, 'letterbox', 1920, 1080), [0, 0, 1920, 1080, 0, 60, 720, 368])
assert.equal(parseSar('10:11'), 10 / 11)
assert.equal(parseSar('0:1'), 0)
assert.equal(parseSar(undefined), 0)
console.log('frame, drawing rectangles: ok')
