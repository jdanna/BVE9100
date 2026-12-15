// Exports a tape made of numbered pictures and samples, and checks every frame and sample of the result. Needs ffmpeg.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Export } from '../src/main/exporter'
import { newTape } from '../src/shared/tape'
import type { ExportOptions, RecordTape, Tape, TapedRecording } from '../src/shared/types'

const dir = mkdtempSync(join(tmpdir(), 'bve-export-'))
const run = (...args: string[]): Buffer => execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', ...args], { maxBuffer: 1 << 30 })
const PER_FRAME = 1601.6
try {
  // picture n is luma 64+n; sample n of track k is a ramp that repeats every 30000 samples, at 1/(k+1) of full height
  const ramp = (k: number): string => `mod(n\\,30000)/40000/${k + 1}`
  const make = (name: string, seconds: number, tracks: number, more: string[] = []): string => {
    const path = join(dir, name)
    run('-f', 'lavfi', '-i', `color=s=320x180:r=30000/1001:d=${seconds},format=yuv422p10le,geq=lum=64+N:cb=512:cr=512,setparams=colorspace=bt709:range=tv`,
      '-f', 'lavfi', '-i', `aevalsrc=${Array.from({ length: tracks }, (_, k) => ramp(k)).join('|')}:s=48000:d=${seconds}`, '-c:v', 'ffv1', '-g', '12', '-c:a', 'pcm_f32le', ...more, path)
    return path
  }
  const b = { key: make('b.mov', 20, 2), name: 'b', start: 100 }
  const c = { key: make('c.mov', 8, 4), name: 'c', start: 0 }

  const same = (n: number) => ({ src: [n, n, n, n], route: '8421' })
  const levels = [{ at: 0, fader: [0, 0, 0, 0], mute: [false, false, false, false], patch: {} }]
  const rec = (from: number, to: number, more: Partial<TapedRecording> = {}): TapedRecording => ({
    id: 1, port: 'A', in: from, out: to, tracks: 0x7c, track_changes: [], manual: false, pgm: 2, takes: [], audio: { ...same(2), takes: [], levels },
    decks: [{ port: 'B', at: from, frame: 100 + from, speed: 1, edit: true }, { port: 'C', at: from, frame: from, speed: 1, edit: true }], media: { B: b, C: c }, ...more
  })
  const START = 108000 // 01:00:00:00
  const at = (r: TapedRecording): TapedRecording => ({ ...r, in: r.in + START, out: r.out! + START, takes: r.takes.map((k) => ({ ...k, at: k.at + START })), decks: r.decks.map((d) => ({ ...d, at: d.at + START })),
    audio: { ...r.audio!, takes: r.audio!.takes.map((k) => ({ ...k, at: k.at + START })) } })
  const tape: RecordTape = {
    ...newTape({ start: START - 10, frames: 300 }),
    recordings: [
      rec(0, 100), // P1, frames 0-99 of b
      rec(100, 160, { takes: [{ at: 110, type: 'mix', from: 2, to: 3, frames: 20 }], audio: { ...same(2), takes: [{ at: 110, frames: 20, ...same(3) }], levels } }), // to P2, c 100-
      rec(40, 60, { tracks: 0x04, pgm: 3 }), // picture only: c 40-59
      rec(170, 200, { pgm: 3, audio: { ...same(3), takes: [], levels }, decks: [{ port: 'C', at: 170, frame: 225, speed: 1, edit: true }] }) // c runs out at 240
    ].map(at)
  }
  const make2 = async (name: string, options: ExportOptions): Promise<string> => {
    const path = join(dir, name)
    let last = 0
    assert.equal(await new Export(tape, options, path, (f) => (last = f)).run(), true)
    assert(last > 0.9)
    return path
  }
  const luma = (path: string): number[] => {
    const raw = run('-i', path, '-vf', 'format=yuv422p10le,crop=2:2:iw/2:ih/2,extractplanes=y', '-f', 'rawvideo', '-')
    return Array.from({ length: raw.length / 8 }, (_, i) => raw.readUInt16LE(i * 8) - 64)
  }
  const near = (what: string, got: number, want: number, by: number): void => assert(Math.abs(got - want) <= by, `${what}: ${got}, not ${want}`)

  const mov = await make2('t.mov', { format: 'prores', range: 'recorded' })
  const picture = luma(mov)
  assert.equal(picture.length, 200)
  const p = (n: number): number => (n - 110 + 0.5) / 20
  const want = (n: number): number => (n >= 40 && n < 60 ? n : n < 110 ? n : n < 130 ? n * (1 - p(n)) + n * p(n) : n < 160 ? n : n < 170 ? 0 : n - 170 + 225 < 240 ? n - 170 + 225 : 0)
  picture.forEach((got, n) => near(`picture ${n}`, got, want(n), 1))
  console.log('export, picture of every frame: ok')

  const probe = (path: string) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,channels,width,height,r_frame_rate,field_order,sample_aspect_ratio,display_aspect_ratio,color_space:stream_tags=timecode', '-of', 'json', path], { encoding: 'utf8' })).streams
  const info = probe(mov)
  assert.deepEqual(info.filter((s: { codec_type: string }) => s.codec_type === 'audio').map((s: { channels: number }) => s.channels), [1, 1, 1, 1])
  const v = info[0]
  // ffmpeg calls Apple's lower-field-first ProRes (fiel 2, 14) 'bt'; each frame says it is interlaced, bottom field first
  assert.deepEqual([v.codec_name, v.width, v.height, v.r_frame_rate, v.field_order, v.sample_aspect_ratio, v.display_aspect_ratio, v.color_space, v.tags.timecode],
    ['prores', 720, 486, '30000/1001', 'bt', '10:11', '400:297', 'smpte170m', '01:00:00:00'])
  const frameFlags = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-read_intervals', '%+#1', '-show_entries', 'frame=interlaced_frame,top_field_first', '-of', 'csv=p=0', mov], { encoding: 'utf8' }).trim()
  assert.equal(frameFlags, '1,0')
  console.log('export, ProRes 720x486 29.97i, lower field first, 10:11: ok')

  for (let k = 0; k < 4; k++) {
    const raw = run('-i', mov, '-map', `0:a:${k}`, '-f', 'f32le', '-')
    near('samples', raw.length / 4, Math.round(200 * PER_FRAME), 1)
    const value = (n: number): number => raw.readFloatLE(n * 4)
    const file = (n: number): number => (n < 0 ? 0 : (n % 30000) / 40000 / (k + 1))
    for (let n = 300; n < 200 * PER_FRAME - 2; n += 7) {
      const t = n / PER_FRAME
      const [q, joins] = [(t - 110) / 20, [100, 110, 130, 160, 170, 185].some((j) => Math.abs(t - j) < 0.3)]
      if (joins) continue
      const fromB = k < 2 ? file(n) : 0 // b has two tracks; its sound goes on under the picture insert
      const wanted = t < 110 ? fromB : t < 130 ? fromB * Math.cos((q * Math.PI) / 2) + file(n) * Math.sin((q * Math.PI) / 2) : t < 160 ? file(n) : t < 170 ? 0 : t < 185 ? file(n + Math.round(55 * PER_FRAME)) : 0
      near(`A${k + 1} sample ${n} (frame ${t.toFixed(2)})`, value(n), wanted, t > 110 && t < 130 ? 0.002 : 0.00005)
    }
  }
  console.log('export, every track to the sample: ok')

  // where sources go in the 720x486 frame (src/shared/frame.ts), and NTSC fields that stay apart
  const frameOf = (path: string, n: number): Buffer => run('-i', path, '-vf', `select=eq(n\\,${n}),format=yuv422p10le`, '-frames:v', '1', '-f', 'rawvideo', '-')
  const Y = (raw: Buffer, x: number, y: number): number => raw.readUInt16LE((y * 720 + x) * 2) - 64
  const alone = async (name: string, media: Tape, frames = 6): Promise<string> => {
    const one: RecordTape = { ...newTape(), recordings: [at(rec(0, frames, { tracks: 0x04, decks: [{ port: 'B', at: 0, frame: 0, speed: 1, edit: true }], media: { B: media } }))] }
    const path = join(dir, name)
    await new Export(one, { format: 'prores', range: 'recorded' }, path, () => undefined).run()
    return path
  }
  const source = (name: string, size: string, lum: string, more = ''): string => {
    const path = join(dir, name)
    run('-f', 'lavfi', '-i', `color=s=${size}:r=30000/1001:d=1,format=yuv422p10le,geq=lum='${lum}':cb=512:cr=512${more}`, '-c:v', 'ffv1', '-g', '1', path)
    return path
  }
  // square pixels, 16:9, grey with white bands at the sides that only the letterbox shows
  const wide = source('wide.mkv', '640x360', 'if(lt(X,60)+gte(X,580),864,364)', ',setsar=1')
  const letterbox = frameOf(await alone('lb.mov', { key: wide, name: 'wide', start: 0 }), 2)
  for (const [x, y, want] of [[360, 243, 300], [360, 63, 300], [360, 424, 300], [30, 243, 800], [700, 243, 800], [360, 2, 0], [360, 57, 0], [360, 430, 0], [360, 485, 0]])
    near(`letterboxed at ${x},${y}`, Y(letterbox, x, y), want, 4)
  const cut = frameOf(await alone('cc.mov', { key: wide, name: 'wide', start: 0, fit: 'centercut' }), 2)
  for (const [x, y] of [[360, 243], [360, 0], [360, 485], [2, 243], [717, 243]]) near(`centre cut at ${x},${y}`, Y(cut, x, y), 300, 4)
  console.log('export, square-pixel 16:9, letterboxed and centre cut: ok')

  const four = frameOf(await alone('43.mov', { key: source('43.mkv', '640x480', '564'), name: '4:3', start: 0 }), 2)
  for (const [x, y] of [[0, 0], [719, 0], [0, 485], [719, 485], [360, 243]]) near(`4:3 at ${x},${y}`, Y(four, x, y), 500, 4)
  console.log('export, 4:3 fills the frame: ok')

  // NTSC: each line of the file is a line of the frame, and the two fields stay apart. The fields differ, and change each frame.
  const line = (y: number, n: number): number => (y % 2 ? 500 - 4 * n : 100 + 4 * n) + (Math.floor(y / 2) % 50) * 2
  for (const height of [486, 480]) {
    const file = source(`ntsc${height}.mkv`, `720x${height}`, '64+if(mod(Y,2),500-4*N,100+4*N)+mod(floor(Y/2),50)*2', ',setfield=bff,setsar=10/11')
    const out = await alone(`ntsc${height}.mov`, { key: file, name: 'ntsc', start: 0 })
    const top = height === 480 ? 4 : 0
    for (const n of [0, 3, 5]) {
      const raw = frameOf(out, n)
      for (let y = 0; y < 486; y++) {
        const inside = y >= top && y < top + height
        for (const x of [8, 360, 710]) near(`NTSC ${height}, frame ${n}, line ${y}`, Y(raw, x, y), inside ? line(y - top, n) : 0, 3)
      }
    }
  }
  console.log('export, NTSC 720x486 and 720x480 (4 lines down) line for line, fields kept: ok')

  const mp4 = await make2('t.mp4', { format: 'h264', range: 'tape' })
  const whole = luma(mp4)
  assert.equal(whole.length, 300)
  assert(whole.slice(0, 10).every((v) => Math.abs(v) < 5) && whole.slice(212).every((v) => Math.abs(v) < 5))
  near('H.264 picture', whole[60], 50, 8)
  const h = probe(mp4)[0]
  assert.deepEqual([h.codec_name, h.width, h.height, h.r_frame_rate, h.field_order ?? 'progressive', h.sample_aspect_ratio], ['h264', 720, 486, '30000/1001', 'progressive', '10:11'])
  console.log('export, whole tape in H.264, 720x486 progressive: ok')

  // the MAXINE!: white at half key over the middle, solid blue below on the lines of one field, nothing elsewhere; frame n of
  // its file has n as blue's level
  const k = { key: join(dir, 'k.mkv'), name: 'k', start: 0 }
  const solid = 'gt(Y,400)*not(mod(Y,2))'
  run('-f', 'lavfi', '-i', `color=s=720x486:r=30000/1001:d=4,format=rgba,geq=r='if(between(Y,200,299),128,0)':g='if(between(Y,200,299),128,0)':b='if(between(Y,200,299),128,if(${solid},100+N,0))':a='if(between(Y,200,299),128,if(${solid},255,0))'`, '-vf', 'format=bgra,setfield=bff,setsar=10/11', '-c:v', 'ffv1', '-g', '1', k.key)
  const keyTape: RecordTape = { ...newTape(), recordings: [at(rec(0, 60))] }
  keyTape.recordings[0].key = { media: k, lines: [{ at: START, frame: 10 }], on: [{ at: START, on: false }, { at: START + 20, on: true }] }
  const keyedPath = join(dir, 'k.mov')
  await new Export(keyTape, { format: 'prores', range: 'recorded' }, keyedPath, () => undefined).run()
  const spot = (x: number, y: number, n: number): number[] => { // Y, Cb at a point, from black and grey
    const raw = run('-i', keyedPath, '-vf', `select=eq(n\\,${n}),format=yuv422p10le,crop=2:2:${x}:${y}`, '-frames:v', '1', '-f', 'rawvideo', '-')
    return [raw.readUInt16LE(0) - 64, raw.readUInt16LE(8) - 512]
  }
  const half = 128 / 255
  for (const n of [5, 19, 20, 50]) {
    const keyed = n >= 20
    near(`half key, frame ${n}`, spot(360, 250, n)[0], keyed ? half * 876 + (1 - half) * n : n, 3)
    near(`no key, frame ${n}`, spot(360, 100, n)[0], n, 1)
    near(`letterbox bar, frame ${n}`, spot(360, 20, n)[0], 0, 1)
    const blue = (110 + n) / 255
    near(`solid, frame ${n}`, spot(360, 410, n)[0], keyed ? 0.114 * blue * 876 : n, 3)
    near(`solid's colour, frame ${n}`, spot(360, 410, n)[1], keyed ? 0.5 * blue * 896 : 0, 5)
    near(`the other field beside the solid, frame ${n}`, spot(360, 411, n)[0], n, 3)
  }
  for (const path of [k.key, keyedPath]) rmSync(path)
  console.log('export, keyed picture: ok')

  // bars and tone on a drop-frame tape
  const bars: RecordTape = { ...newTape(), recordings: [rec(109692, 109722, { pgm: 9, audio: { ...same(9), takes: [], levels } })] }
  const barsPath = join(dir, 'bars.mov')
  await new Export(bars, { format: 'prores', range: 'recorded' }, barsPath, () => undefined).run()
  const tc = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream_tags=timecode', '-of', 'csv=p=0', barsPath], { encoding: 'utf8' }).trim()
  assert.equal(tc, '01:01:00;02')
  const colour = (x: number, y: number): number[] => {
    const raw = run('-i', barsPath, '-vf', `select=eq(n\\,12),format=yuv422p10le,crop=2:2:${x}:${y}`, '-frames:v', '1', '-f', 'rawvideo', '-')
    return [0, 8, 12].map((at) => raw.readUInt16LE(at))
  }
  // Y, Cb, Cr by BT.601: grey and yellow at 75 %, white, and the PLUGE's steps
  for (const [x, y, wanted] of [[50, 150, [721, 512, 512]], [150, 150, [646, 176, 567]], [190, 440, [940, 512, 512]], [530, 440, [29, 512, 512]], [566, 440, [64, 512, 512]], [600, 440, [99, 512, 512]]] as const)
    colour(x, y).forEach((got, i) => near(`bars at ${x},${y}`, got, wanted[i], 3))
  for (let track = 0; track < 4; track++) {
    const raw = run('-i', barsPath, '-map', `0:a:${track}`, '-f', 'f32le', '-')
    let [peak, turns] = [0, 0]
    for (let n = 480; n < 48000 - 1; n++) {
      const [now, next] = [raw.readFloatLE(n * 4), raw.readFloatLE(n * 4 + 4)]
      peak = Math.max(peak, Math.abs(now))
      if (now < 0 && next >= 0) turns++
    }
    near(`tone's level on A${track + 1}`, peak, 0.1, 0.0005)
    near(`tone's pitch on A${track + 1}`, turns, 990, 1)
  }
  rmSync(barsPath)
  console.log('export, bars and tone, drop frame: ok')

  const stopped = new Export(tape, { format: 'prores', range: 'tape' }, join(dir, 'x.mov'), () => stopped.cancel())
  assert.equal(await stopped.run(), false)
  assert.deepEqual(readdirSync(dir).filter((name) => !/^(wide|43|ntsc|lb|cc)/.test(name)).sort(), ['b.mov', 'c.mov', 't.mov', 't.mp4'])
  rmSync(c.key)
  await assert.rejects(new Export(tape, { format: 'prores', range: 'recorded' }, join(dir, 'y.mov'), () => undefined).run(), /Not found: c\.mov/)
  assert(!existsSync(join(dir, 'y.mov')))
  console.log('export, cancel and missing media: ok')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
