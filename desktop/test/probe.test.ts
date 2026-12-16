// The web version's reading of media headers (src/web/probe.ts), which stands in for ffprobe: the test clip of
// test:web, and small files made here
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { planFor } from '../src/shared/rate'
import { probe } from '../src/web/probe'

// npm test runs in desktop/
const clip = await probe(new Blob([readFileSync(join(process.cwd(), '../scripts/headless/media/clip.mp4'))]))
assert.deepEqual(clip.audio, [2])
assert.equal(clip.video?.codec, 'avc1')
assert.deepEqual([clip.video?.width, clip.video?.height, clip.video?.interlaced], [640, 360, false])
assert.equal(planFor(clip.video).name, '29.97p')

// WAV: the channels of its fmt chunk
const wav = new DataView(new ArrayBuffer(44))
const ascii = (at: number, text: string): void => [...text].forEach((c, i) => wav.setUint8(at + i, c.charCodeAt(0)))
ascii(0, 'RIFF'), wav.setUint32(4, 36, true), ascii(8, 'WAVE'), ascii(12, 'fmt '), wav.setUint32(16, 16, true)
wav.setUint16(20, 1, true), wav.setUint16(22, 4, true), wav.setUint32(24, 48000, true), ascii(36, 'data'), wav.setUint32(40, 0, true)
assert.deepEqual(await probe(new Blob([wav.buffer])), { audio: [4] })

// Matroska: one video track at 23.976 (DefaultDuration in ns), 720x480 shown at 4:3, and a 6-channel audio track
const element = (id: number[], ...body: number[][]): number[] => {
  const data = body.flat()
  return [...id, 0x01, ...Array.from({ length: 7 }, (_, i) => Math.floor(data.length / 256 ** (6 - i)) % 256), ...data]
}
const uint = (id: number[], value: number, bytes = 4): number[] => element(id, Array.from({ length: bytes }, (_, i) => Math.floor(value / 256 ** (bytes - 1 - i)) % 256))
const mkv = [
  ...element([0x1a, 0x45, 0xdf, 0xa3], uint([0x42, 0x86], 1, 1)),
  ...element([0x18, 0x53, 0x80, 0x67], element([0x16, 0x54, 0xae, 0x6b],
    element([0xae], uint([0x83], 1, 1), element([0x86], [...'V_VP9'].map((c) => c.charCodeAt(0))), uint([0x23, 0xe3, 0x83], 41708333),
      element([0xe0], uint([0xb0], 720, 2), uint([0xba], 480, 2), uint([0x54, 0xb0], 640, 2), uint([0x54, 0xba], 480, 2))),
    element([0xae], uint([0x83], 2, 1), element([0xe1], uint([0x9f], 6, 1)))))
]
const film = await probe(new Blob([new Uint8Array(mkv)]))
assert.deepEqual(film.audio, [6])
assert.equal(film.video?.codec, 'V_VP9')
assert.equal(planFor(film.video).name, '23.976p')
assert.ok(Math.abs(film.video!.sar - 8 / 9) < 1e-6)

// Not a file it knows
assert.deepEqual(await probe(new Blob([new Uint8Array(64)])), {})
console.log('probe: ok')
