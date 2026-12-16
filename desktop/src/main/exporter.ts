import { execFile, spawn, type ChildProcess } from 'child_process'
import { existsSync, renameSync, rmSync } from 'fs'
import { basename } from 'path'
import type { Readable, Writable } from 'stream'
import { BAR_PARTS, BARS, TONE_HZ, TONE_PEAK } from '@shared/bars'
import { conform, FRAME_HEIGHT, FRAME_WIDTH, type Fit } from '@shared/frame'
import { CHANNELS, stereoSide } from '@shared/mix'
import { FRAME_PLAN, slotLength, slotsAt, slotTime, type RatePlan } from '@shared/rate'
import { TapeMap, type KeyLayer, type Layer, type Send } from '@shared/tape'
import { toTimecode } from '@shared/timecode'
import type { ExportOptions, RecordTape, Tape } from '@shared/types'
import { failure, findTool, planOf, probe, trackFilter, type Probe } from './ffmpeg'

// Makes a file of the record tape. The pictures are decoded from the original media, put together here by the same rules
// as in playback (src/shared/tape.ts) and encoded once; so is the sound, to the sample. The picture is the app's frame
// (src/shared/frame.ts): NTSC 720x486, 29.97 interlaced, lower field first, colours by SMPTE 170M. NTSC files and the
// MAXINE!'s keys go in line for line, so their fields stay as they were. For other sources, the file's frame rate decides
// which of its pictures each field shows (src/shared/rate.ts): 59.94p gives each field its own picture, 23.976p is pulled
// down 2:3, 24, 30 and 60 play 0.1 % slow with their sound, PAL repeats one field in about six.

const RATE = 48000
const PER_FRAME = (RATE * 1001) / 30000 // samples in a frame
const FADE = 240 // samples; a cut in the sound is a 5 ms crossfade, as a digital recorder makes it
const SKIP = 90 // frames a reader reads past rather than starting again
const IDLE = 60 // frames after which a reader that is not needed is closed
const KEPT = 4 // pictures a reader keeps, for the two fields of a frame
const BLACK = [64, 512] // luma, chroma: 10 bits

const sampleAt = (frame: number): number => Math.round(frame * PER_FRAME)

/** Reads a child's output in pieces of exactly the size asked for */
class Pieces {
  private iterator: AsyncIterator<Buffer>
  private rest: Buffer = Buffer.alloc(0)
  constructor(stream: Readable) {
    this.iterator = stream[Symbol.asyncIterator]()
  }
  /** Shorter than asked only at the end */
  async read(bytes: number): Promise<Buffer> {
    const out = Buffer.allocUnsafe(bytes)
    let have = 0
    while (have < bytes) {
      if (!this.rest.length) {
        const next = await this.iterator.next()
        if (next.done) break
        this.rest = next.value
      }
      const part = this.rest.subarray(0, bytes - have)
      part.copy(out, have)
      have += part.length
      this.rest = this.rest.subarray(part.length)
    }
    return out.subarray(0, have)
  }
}

async function write(to: Writable, data: Buffer): Promise<void> {
  if (!to.destroyed && !to.write(data) && !to.destroyed) {
    await new Promise<void>((done) => {
      const go = (): void => {
        to.off('drain', go)
        to.off('close', go)
        done()
      }
      to.on('drain', go)
      to.on('close', go)
    })
  }
  if (to.destroyed) throw new Error('The encoder stopped')
}

export class Export {
  private children = new Set<ChildProcess>()
  private probes = new Map<string, Probe>()
  private cancelled = false
  private errors = ''
  private readError: Error | null = null
  private width = FRAME_WIDTH
  private height = FRAME_HEIGHT

  constructor(private tape: RecordTape, private options: ExportOptions, private path: string, private progress: (fraction: number) => void) {}

  cancel(): void {
    this.cancelled = true
    for (const child of this.children) child.kill('SIGKILL')
  }

  /** Returns false when it was cancelled */
  async run(): Promise<boolean> {
    const map = new TapeMap(this.tape.recordings)
    const range = this.options.range === 'tape' ? { from: this.tape.start, to: this.tape.start + this.tape.frames } : map.recorded
    if (!range || range.to <= range.from) throw new Error('There is nothing on the tape to export.')
    const used = this.filesUsed(map)
    used.delete(BARS.key) // made here
    const lost = [...used].filter((path) => !existsSync(path))
    if (lost.length) throw new Error(`Not found: ${lost.map((path) => basename(path)).join(', ')}. The export needs the original files where they were when they were recorded.`)
    for (const path of used) this.probes.set(path, await probe(path))

    const part = this.path.replace(/(\.\w+)$/, '.part$1')
    try {
      const encoder = await this.encoder(part, range.from)
      const ended = new Promise<number | null>((done) => {
        encoder.once('error', () => done(-1))
        encoder.once('close', done)
      })
      const [video, audio] = [encoder.stdio[0] as Writable, encoder.stdio[3] as Writable]
      for (const stream of [video, audio]) stream.on('error', () => undefined) // told by the exit code
      const work = await Promise.allSettled([this.pictures(map, range.from, range.to, video), this.sound(map, range.from, range.to, audio)])
      const failed = work.find((w): w is PromiseRejectedResult => w.status === 'rejected')
      if (failed) encoder.kill('SIGKILL')
      const code = await ended
      if (this.cancelled) return false
      if (this.readError) throw this.readError
      if (failed && code !== null && code !== 0) throw new Error(`The export failed: ${this.errors.trim().split('\n').pop() || (failed.reason as Error).message}`)
      if (failed) throw failed.reason
      if (code !== 0) throw new Error(`The export failed: ${this.errors.trim().split('\n').pop() || `ffmpeg stopped (${code})`}`)
      renameSync(part, this.path)
      return true
    } finally {
      for (const child of this.children) child.kill('SIGKILL')
      rmSync(part, { force: true })
    }
  }

  /** The files that can be seen or heard on the tape: looked up at every point where something changes */
  private filesUsed(map: TapeMap): Set<string> {
    const edges = (takes: { at: number; frames: number }[]): number[] => takes.flatMap((k) => [k.at, k.at + k.frames / 2, k.at + k.frames])
    const points = new Set([
      ...map.tracks.flat().map((s) => s.from),
      ...this.tape.recordings.flatMap((r) => [...edges(r.takes), ...edges(r.keyer?.moves ?? []), ...edges(r.audio?.takes ?? []), ...(r.audio?.levels ?? []).map((l) => l.at), ...(r.key?.on ?? []).map((k) => k.at), ...(r.key?.lines ?? []).map((l) => l.at)])
    ])
    const files = new Set<string>()
    for (const t of points) {
      map.picture(t).forEach((layer) => [layer, ...(layer.under ?? [])].forEach(({ media }) => files.add(media.key)))
      for (let channel = 0; channel < CHANNELS; channel++) map.sound(t, channel).forEach((send) => files.add(send.media.key))
    }
    return files
  }

  private start(args: string[], stdio: ('pipe' | 'ignore')[], errors: (text: string) => void): ChildProcess {
    if (this.cancelled) throw new Error('cancelled')
    const child = spawn(findTool('ffmpeg'), ['-v', 'error', '-nostdin', ...args], { stdio, windowsHide: true })
    this.children.add(child)
    child.once('close', () => this.children.delete(child))
    child.stderr?.setEncoding('utf8').on('data', errors)
    return child
  }

  /** A decoder. One that fails fails the export: what it reads would be missing from the picture without a word. */
  private reader(args: string[]): ChildProcess {
    let errors = ''
    const child = this.start(args, ['ignore', 'pipe', 'pipe'], (text) => (errors = (errors + text).slice(-2000)))
    child.once('close', (code) => {
      if (!code) return // also when it was closed here
      const path = args[args.indexOf('-i') + 1]
      this.readError ??= failure(path, errors, code)
    })
    return child
  }

  private async encoder(to: string, first: number): Promise<ChildProcess> {
    const { format } = this.options
    const pick = async (hardware: string[], software: string[]): Promise<string[]> =>
      process.platform === 'darwin' && (await this.works(hardware)) ? hardware : software
    // ProRes is coded as two fields, lower first (prores_ks: VideoToolbox's ProRes is progressive only). H.264 is marked
    // progressive everywhere, because the Mac's encoder cannot code fields; the lines are the same.
    const picture = format === 'prores'
      ? ['-c:v', 'prores_ks', '-profile:v', 'hq', '-vendor', 'apl0', '-pix_fmt', 'yuv422p10le', '-flags', '+ildct']
      : await pick(['-c:v', 'h264_videotoolbox', '-profile:v', 'high', '-b:v', '8M', '-pix_fmt', 'nv12'], ['-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p'])
    const fields = format === 'prores' ? 'bff' : 'prog'
    // ProRes keeps the four tracks apart, for an editor; H.264 is for watching, in stereo: A1 and A3 left, A2 and A4 right
    const side = (n: number): string => Array.from({ length: CHANNELS }, (_, c) => c).filter((c) => stereoSide(c) === n).map((c) => `c${c}`).join('+')
    const sound = format === 'prores'
      ? ['-filter_complex', `[1:a]asplit=4${[0, 1, 2, 3].map((c) => `[s${c}]`).join('')};${[0, 1, 2, 3].map((c) => `[s${c}]pan=mono|c0=c${c}[a${c}]`).join(';')}`, ...[0, 1, 2, 3].flatMap((c) => ['-map', `[a${c}]`]), '-c:a', 'pcm_s24le']
      : ['-filter_complex', `[1:a]pan=stereo|c0=${side(0)}|c1=${side(1)}[a]`, '-map', '[a]', '-c:a', 'aac', '-b:a', '320k']
    return this.start([
      '-y', '-f', 'rawvideo', '-pix_fmt', 'yuv422p10le', '-s', `${this.width}x${this.height}`, '-r', '30000/1001', '-i', 'pipe:0',
      '-f', 'f32le', '-ar', String(RATE), '-ac', String(CHANNELS), '-channel_layout', 'quad', '-i', 'pipe:3',
      '-map', '0:v', '-vf', `setparams=field_mode=${fields}:range=tv:colorspace=smpte170m:color_primaries=smpte170m:color_trc=bt709,setsar=10/11`, ...picture, ...sound,
      '-colorspace', 'smpte170m', '-color_primaries', 'smpte170m', '-color_trc', 'bt709', '-color_range', 'tv', '-timecode', toTimecode(first, this.tape.df), '-movflags', '+faststart+write_colr', to
    ], ['pipe', 'ignore', 'pipe', 'pipe'], (text) => (this.errors = (this.errors + text).slice(-2000)))
  }

  private works(codec: string[]): Promise<boolean> {
    return new Promise((done) => execFile(findTool('ffmpeg'), ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', `color=s=${this.width}x${this.height}:r=30:d=0.2`, ...codec, '-f', 'null', '-'], (err) => done(!err)))
  }

  // Picture

  private async pictures(map: TapeMap, from: number, to: number, out: Writable): Promise<void> {
    const [luma, size] = [this.width * this.height, this.width * this.height * 2]
    const black = new Uint16Array(size).fill(BLACK[0], 0, luma).fill(BLACK[1], luma)
    const blackKey = new Uint16Array(luma)
    const bytes = (samples: Uint16Array): Buffer => Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)
    const readers: PictureReader[] = []
    /** A picture of a file, by its slot (shared/rate.ts). `own`: the reader of the frame's other field, tried first. */
    const slot = async (media: Tape, part: Part, plan: RatePlan, info: Probe, wanted: number, at: number, own?: PictureReader): Promise<[Uint16Array | null, PictureReader | undefined]> => {
      if (wanted < 0) return [null, own]
      let reader = own?.can(wanted) ? own : readers.find((r) => r.path === media.key && r.part === part && r.usedAt < at && r.can(wanted))
      if (!reader) readers.push((reader = new PictureReader(media.key, part, info, media.fit ?? 'letterbox', plan, wanted, (args) => this.reader(args))))
      reader.usedAt = at
      return [await reader.read(wanted), reader]
    }
    /** The frame of a layer: its two fields from the pictures the file's plan gives them, woven when they differ */
    const read = async ({ media, frame, speed }: KeyLayer, part: Part, at: number): Promise<Uint16Array | null> => {
      const info = this.probes.get(media.key)
      if (!info?.video) return null
      // the MAXINE!'s keys are the frame already
      const plan = part === 'picture' ? planOf(info) : FRAME_PLAN
      const [lower, upper] = slotsAt(plan, frame, speed)
      const [first, reader] = await slot(media, part, plan, info, lower, at)
      if (upper === lower) return first
      const [second] = await slot(media, part, plan, info, upper, at, reader)
      return first || second ? weave(first, second, part === 'key' ? blackKey : black) : null
    }
    let bars: Uint16Array | undefined
    const picture = async (layer: Layer, at: number): Promise<Uint16Array> =>
      layer.media.key === BARS.key ? (bars ??= barsPicture(this.width, this.height)) : (await read(layer, layer.fill ? 'fill' : 'picture', at)) ?? black
    for (let frame = from; frame < to; frame++) {
      const layers = map.picture(frame + 0.5)
      if (layers.length === 1 && layers[0].gain === 1 && !layers[0].under) await write(out, bytes(await picture(layers[0], frame)))
      else if (!layers.length) await write(out, bytes(black))
      else {
        const sum = new Float32Array(size)
        const mattes = new Map<string, Uint16Array | null>()
        for (const layer of layers) {
          const samples = await picture(layer, frame)
          const { gain } = layer
          const through = await this.through(layer, (key) => mattes.get(key.media.key) ?? read(key, 'key', frame).then((matte) => (mattes.set(key.media.key, matte), matte)))
          if (through) {
            const { width } = this
            for (let i = 0; i < luma; i++) sum[i] += gain * through[i] * (samples[i] - BLACK[0])
            for (let i = luma, half = width / 2, plane = luma / 2; i < size; i++) {
              const n = (i - luma) % plane // a colour sample covers two pixels of its line
              const at = Math.floor(n / half) * width + (n % half) * 2
              sum[i] += (gain * (through[at] + through[at + 1]) * (samples[i] - BLACK[1])) / 2
            }
          } else {
            for (let i = 0; i < luma; i++) sum[i] += gain * (samples[i] - BLACK[0])
            for (let i = luma; i < size; i++) sum[i] += gain * (samples[i] - BLACK[1])
          }
        }
        const mixed = new Uint16Array(size)
        for (let i = 0; i < size; i++) mixed[i] = Math.max(4, Math.min(1019, sum[i] + (i < luma ? BLACK[0] : BLACK[1]) + 0.5))
        await write(out, bytes(mixed))
      }
      for (let i = readers.length - 1; i >= 0; i--) if (frame - readers[i].usedAt > IDLE) readers.splice(i, 1)[0].close()
      if ((frame - from) % 10 === 0) this.progress((frame - from) / (to - from))
    }
    readers.forEach((reader) => reader.close())
    out.end()
  }

  /** How much of a layer the keys over it let through, by pixel; null = all */
  private async through(layer: Layer, matte: (key: KeyLayer) => Promise<Uint16Array | null> | Uint16Array): Promise<Float32Array | null> {
    let through: Float32Array | null = null
    for (const key of layer.under ?? []) {
      const samples = await matte(key)
      if (!samples) continue
      const gain = key.gain ?? 1
      through ??= new Float32Array(this.width * this.height).fill(1)
      for (let i = 0; i < through.length; i++) through[i] *= 1 - (gain * samples[i]) / 1023
    }
    return through
  }

  // Sound

  private async sound(map: TapeMap, from: number, to: number, out: Writable): Promise<void> {
    /** One track of a file on its way to one track of the tape */
    interface Path { channel: number; track: number; reader: Sound; gain: number }
    const paths = new Map<string, Path>()
    const readers = new Map<string, Sound>()
    for (let frame = from; frame < to; frame++) {
      const [first, end] = [sampleAt(frame), sampleAt(frame + 1)]
      const count = end - first
      const gains = new Map<string, [number, number]>() // at the start and the end of the frame
      for (const [edge, t] of [frame, frame + 0.999].entries()) {
        for (let channel = 0; channel < CHANNELS; channel++) {
          for (const send of map.sound(t, channel)) {
            const info = this.probes.get(send.media.key)
            const tone = send.media.key === BARS.key
            if (send.speed !== 1 || (!tone && !info?.audio?.length)) continue // sound is recorded only at play speed
            const line = `${send.media.key} ${lead(send, t)}`
            const key = `${channel} ${send.track} ${line}`
            if (!readers.has(line)) readers.set(line, tone ? new Tone() : new SoundReader(send.media.key, info!, lead(send, t), (args) => this.reader(args)))
            if (!paths.has(key)) paths.set(key, { channel, track: send.track, reader: readers.get(line)!, gain: 0 })
            const gain = gains.get(key) ?? gains.set(key, [0, 0]).get(key)!
            gain[edge] += send.gain
          }
        }
      }
      const mixed = new Float32Array(count * CHANNELS)
      const blocks = new Map<Sound, Float32Array>()
      for (const [key, path] of paths) {
        const [start, finish] = gains.get(key) ?? [0, 0]
        if (!blocks.has(path.reader)) blocks.set(path.reader, await path.reader.read(first, count))
        const samples = blocks.get(path.reader)!
        for (let i = 0; i < count; i++) {
          const level = start + ((finish - start) * i) / count
          const gain = i < FADE ? level + (path.gain - start) * (1 - i / FADE) : level
          mixed[i * CHANNELS + path.channel] += gain * samples[i * CHANNELS + path.track]
        }
        path.gain = finish
        if (!gains.has(key)) paths.delete(key) // has faded out
      }
      for (const [line, reader] of readers) {
        if ([...paths.values()].some((path) => path.reader === reader)) continue
        reader.close()
        readers.delete(line)
      }
      await write(out, Buffer.from(mixed.buffer))
    }
    readers.forEach((reader) => reader.close())
    out.end()
  }
}

/** Samples a file is ahead of the tape; the same all along one uninterrupted stretch of it */
const lead = (send: Send, t: number): number => Math.round((send.frame - t) * PER_FRAME)

type Start = (args: string[]) => ChildProcess

/** Of a recorded key: its fill, or the key itself as grey, 0-1023 */
type Part = 'picture' | 'fill' | 'key'

/**
 * Pictures of a file from a slot onwards (shared/rate.ts): the file's pictures as a steady stream at its plan's slot rate,
 * by their timestamps, each in the frame where conform() puts it. An NTSC picture keeps its lines and its fields; so do the
 * MAXINE!'s keys, which are the frame already. The fields of other interlaced pictures are made pictures of their own first
 * (yadif, a picture for each field), so that each field of the frame can show its own moment.
 */
class PictureReader {
  at: number // slot read last, or the first
  usedAt = -Infinity
  private child: ChildProcess
  private pieces: Pieces
  private kept = new Map<number, Uint16Array | null>() // the last slots read
  private next: number
  private skip: number
  private width = FRAME_WIDTH
  private height = FRAME_HEIGHT
  constructor(readonly path: string, readonly part: Part, info: Probe, fit: Fit, plan: RatePlan, first: number, start: Start) {
    this.at = this.next = first
    this.skip = Math.ceil((SKIP * slotLength(FRAME_PLAN)) / slotLength(plan))
    const time = slotTime(plan, first)
    const before = Math.max(0, time - 0.5)
    const video = info.video!
    // each picture goes to the slot nearest its time, then each slot shows the last picture before its middle. In the
    // slots' own time base the fps filter rounds the same wherever it starts.
    const slots = `settb=${plan.slots[1]}/${plan.slots[0]},fps=${plan.slots.join('/')}:start_time=${time.toFixed(6)}`
    const filters = [`setpts=PTS-${info.begins}/TB`]
    if (part === 'picture') {
      const { crop, to, native } = conform(video, fit)
      // files often do not say how their colours are coded; then it goes by their size
      const colours = ['unknown', 'unspecified', 'reserved'].includes(video.matrix) ? `:in_color_matrix=${video.height >= 720 ? 'bt709' : 'bt601'}` : ''
      if (plan.split) filters.push('yadif=mode=send_field:deint=interlaced')
      filters.push(slots)
      if (crop.x || crop.y || crop.w !== video.width || crop.h !== video.height) filters.push(`crop=${crop.w}:${crop.h}:${crop.x}:${crop.y}:exact=1`)
      // an NTSC picture of 29.97 frames is scaled (to 4:2:2) field by field
      filters.push(native ? `scale=interl=${video.height % 4 || plan.cadence !== 'frame' ? 0 : 1}${colours}:out_color_matrix=bt601:out_range=tv` : `scale=w=${to.w}:h=${to.h}:flags=bicubic${colours}:out_color_matrix=bt601:out_range=tv`)
      filters.push('format=yuv422p10le', `pad=${this.width}:${this.height}:${to.x}:${to.y}`)
    } else {
      // the key's fill, already multiplied by the key, or the key itself as grey
      filters.push('format=gbrap', part === 'key' ? 'alphaextract' : 'format=gbrp', slots)
      if (part === 'fill') filters.push('scale=out_color_matrix=bt601:out_range=tv')
      filters.push(`format=${part === 'key' ? 'gray10le' : 'yuv422p10le'}`)
    }
    this.child = start([
      '-copyts', ...(before > 0 ? ['-ss', before.toFixed(6)] : []), '-i', path, '-map', '0:v:0', '-vf', filters.join(','),
      '-f', 'rawvideo', '-fps_mode', 'passthrough', 'pipe:1'
    ])
    this.pieces = new Pieces(this.child.stdout!)
  }
  /** Whether it has this slot, or can read on to it */
  can(slot: number): boolean {
    return this.kept.has(slot) || (slot >= this.next && slot <= this.at + this.skip)
  }
  /** null past the end of the file */
  async read(slot: number): Promise<Uint16Array | null> {
    const bytes = this.width * this.height * (this.part === 'key' ? 2 : 4)
    let last: Uint16Array | null = null
    if (this.kept.has(slot)) last = this.kept.get(slot)!
    while (this.next <= slot) {
      const data = await this.pieces.read(bytes)
      last = data.length === bytes ? new Uint16Array(data.buffer, data.byteOffset, bytes / 2) : null
      this.kept.set(this.next, last)
      if (this.kept.size > KEPT) this.kept.delete(this.kept.keys().next().value!)
      this.next = last ? this.next + 1 : Infinity
    }
    this.at = Math.max(this.at, slot)
    return last
  }
  close(): void {
    this.child.kill('SIGKILL')
  }
}

/**
 * One frame of two pictures: the lower field (the odd lines from 0, first) from `lower`, the upper field (the even lines)
 * from `upper`; black where one is missing. The planes are those of yuv422p10le, or one plane of grey for a key: each has
 * 486 lines, so a line of each plane belongs to the same field.
 */
function weave(lower: Uint16Array | null, upper: Uint16Array | null, black: Uint16Array): Uint16Array {
  const out = new Uint16Array(black.length)
  const lineLength = black.length / FRAME_HEIGHT === FRAME_WIDTH ? [FRAME_WIDTH] : [FRAME_WIDTH, FRAME_WIDTH / 2, FRAME_WIDTH / 2]
  let start = 0
  for (const length of lineLength) {
    for (let line = 0; line < FRAME_HEIGHT; line++, start += length) out.set(((line % 2 ? lower : upper) ?? black).subarray(start, start + length), start)
  }
  return out
}

/** The bars in the frame, as the export wants them: luma, then the two colours at half the width; by BT.601 */
function barsPicture(width: number, height: number): Uint16Array {
  const out = new Uint16Array(width * height * 2)
  const half = width / 2
  for (const [[left, top, right, bottom], [r, g, b]] of BAR_PARTS) {
    const y = 0.299 * r + 0.587 * g + 0.114 * b
    const colours = [(b - y) / 1.772, (r - y) / 1.402].map((c) => Math.round(512 + 896 * c))
    const [from, to] = [left, right].map((x) => Math.round(x * half)) // whole colour samples
    for (let line = Math.round(top * height); line < Math.round(bottom * height); line++) {
      out.fill(Math.round(64 + 876 * y), line * width + from * 2, line * width + to * 2)
      colours.forEach((c, i) => out.fill(c, width * height * (1 + i / 2) + line * half + from, width * height * (1 + i / 2) + line * half + to))
    }
  }
  return out
}

interface Sound {
  /** Four tracks of sound; `first`: sample of the tape. Calls must follow on from each other */
  read(first: number, count: number): Promise<Float32Array>
  close(): void
}

class Tone implements Sound {
  async read(first: number, count: number): Promise<Float32Array> {
    return Float32Array.from({ length: count * CHANNELS }, (_, i) => TONE_PEAK * Math.sin((2 * Math.PI * TONE_HZ * ((first + Math.floor(i / CHANNELS)) % RATE)) / RATE))
  }
  close(): void {}
}

/**
 * The four tracks of a file, along with the tape. A file played 0.1 % slow (24, 30 and 60 frames a second, shared/rate.ts)
 * has its sound slowed as much, as a tape's pull-down does: resampled to 48048 a second, which then play at 48000.
 */
class SoundReader implements Sound {
  private child: ChildProcess | null = null
  private pieces: Pieces | null = null
  /** samples of the tape in a second of the file */
  private perSecond: number
  constructor(private path: string, private info: Probe, private lead: number, private start: Start) {
    this.perSecond = Math.round(RATE / planOf(info).speed)
  }
  async read(first: number, count: number): Promise<Float32Array> {
    const samples = new Float32Array(count * CHANNELS)
    const at = first + this.lead
    const missing = Math.min(count, Math.max(0, -at)) // before the beginning of the file
    if (missing === count) return samples
    if (!this.child) {
      const { perSecond } = this
      const from = at + missing
      const slow = perSecond === RATE ? '' : `,asetrate=${RATE}`
      const filter = `${trackFilter(this.info.audio!, true)};[a]aresample=${perSecond}:async=1:first_pts=0${slow},atrim=start_sample=${from % perSecond}[out]`
      this.child = this.start([...(from >= perSecond ? ['-ss', String(Math.floor(from / perSecond))] : []), '-i', this.path, '-filter_complex', filter, '-map', '[out]', '-f', 'f32le', 'pipe:1'])
      this.pieces = new Pieces(this.child.stdout!)
    }
    const data = await this.pieces!.read((count - missing) * CHANNELS * 4)
    Buffer.from(samples.buffer).set(data, missing * CHANNELS * 4)
    return samples
  }
  close(): void {
    this.child?.kill('SIGKILL')
  }
}
