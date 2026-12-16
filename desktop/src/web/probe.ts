import type { Picture } from '@shared/frame'

// What ffprobe tells the desktop app of a media file, read in the browser from the file's own headers: the picture (size,
// pixel shape, scan, frame rate) and the audio streams. It knows MP4 and QuickTime (the boxes of the movie header),
// WebM and Matroska (the Tracks element) and WAV. Of other files it knows nothing; the browser's video element then tells
// what it can (media.ts).

export interface Probe {
  video?: Picture & { codec: string }
  /** channels of each audio stream, in the file's order */
  audio?: number[]
}

const LIMIT = 64 << 20 // the most of a file read for its header

const read = async (file: Blob, from: number, length: number): Promise<DataView> =>
  new DataView(await file.slice(from, Math.min(file.size, from + length)).arrayBuffer())

const text = (view: DataView, at: number, length: number): string =>
  String.fromCharCode(...Array.from({ length }, (_, i) => view.getUint8(at + i)))

export async function probe(file: Blob): Promise<Probe> {
  try {
    const head = await read(file, 0, 12)
    if (head.byteLength < 12) return {}
    if (head.getUint32(0) === 0x1a45dfa3) return await matroska(file)
    if (text(head, 0, 4) === 'RIFF' && text(head, 8, 4) === 'WAVE') return await wave(file)
    if (['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot'].includes(text(head, 4, 4))) return await movie(file)
  } catch {
    // a damaged or unusual header: as for a file that is not known
  }
  return {}
}

// ---- MP4 and QuickTime ----------------------------------------------------------------------------------------------

interface Box {
  type: string
  /** where its contents begin and end, in the view */
  from: number
  to: number
}

function boxes(view: DataView, from: number, to: number): Box[] {
  const all: Box[] = []
  for (let at = from; at + 8 <= to; ) {
    let size = view.getUint32(at)
    let header = 8
    if (size === 1) {
      size = Number(view.getBigUint64(at + 8))
      header = 16
    } else if (size === 0) size = to - at
    if (size < header) break
    all.push({ type: text(view, at + 4, 4), from: at + header, to: Math.min(to, at + size) })
    at += size
  }
  return all
}

const child = (view: DataView, box: Box | undefined, type: string): Box | undefined => box && boxes(view, box.from, box.to).find((b) => b.type === type)
const path = (view: DataView, box: Box | undefined, ...types: string[]): Box | undefined => types.reduce((b, type) => child(view, b, type), box)

async function movie(file: Blob): Promise<Probe> {
  // the movie header is a top-level box, before or after the media
  let moov: DataView | null = null
  for (let at = 0; at + 8 <= file.size; ) {
    const head = await read(file, at, 16)
    let size = head.getUint32(0)
    if (size === 1) size = Number(head.getBigUint64(8))
    else if (size === 0) size = file.size - at
    if (size < 8) break
    if (text(head, 4, 4) === 'moov') {
      if (size > LIMIT) return {}
      moov = await read(file, at, size)
      break
    }
    at += size
  }
  if (!moov) return {}
  const top = boxes(moov, 0, moov.byteLength)[0]
  const result: Probe = { audio: [] }
  for (const trak of boxes(moov, top.from, top.to).filter((b) => b.type === 'trak')) {
    const mdia = child(moov, trak, 'mdia')
    const hdlr = child(moov, mdia, 'hdlr')
    const mdhd = child(moov, mdia, 'mdhd')
    const stbl = path(moov, mdia, 'minf', 'stbl')
    const stsd = child(moov, stbl, 'stsd')
    if (!hdlr || !mdhd || !stsd) continue
    const kind = text(moov, hdlr.from + 8, 4)
    const entry = boxes(moov, stsd.from + 8, stsd.to)[0]
    if (!entry) continue
    if (kind === 'vide' && !result.video) {
      const timescale = moov.getUint32(mdhd.from + (moov.getUint8(mdhd.from) === 1 ? 20 : 12))
      const width = moov.getUint16(entry.from + 24)
      const height = moov.getUint16(entry.from + 26)
      const extras = boxes(moov, entry.from + 78, entry.to)
      const pasp = extras.find((b) => b.type === 'pasp')
      const fiel = extras.find((b) => b.type === 'fiel')
      const sar = pasp && moov.getUint32(pasp.from + 4) ? moov.getUint32(pasp.from) / moov.getUint32(pasp.from + 4) : 0
      const timing = rates(moov, child(moov, stbl, 'stts'), timescale)
      result.video = { codec: text(moov, entry.from - 4, 4), width, height, sar, interlaced: !!fiel && moov.getUint8(fiel.from) === 2, ...timing }
    } else if (kind === 'soun') {
      const version = moov.getUint16(entry.from + 8)
      // QuickTime's version 2 sound description has the count as 32 bits further on
      result.audio!.push(version === 2 ? moov.getUint32(entry.from + 40) : moov.getUint16(entry.from + 16))
    }
  }
  return result
}

/** r_frame_rate and avg_frame_rate, from the time between samples: the most usual step, and the average */
function rates(view: DataView, stts: Box | undefined, timescale: number): { rate?: string; avg?: string } {
  if (!stts || !timescale) return {}
  const count = view.getUint32(stts.from + 4)
  let samples = 0
  let duration = 0
  let most = { count: 0, delta: 0 }
  for (let i = 0; i < count && stts.from + 16 + i * 8 <= stts.to; i++) {
    const n = view.getUint32(stts.from + 8 + i * 8)
    const delta = view.getUint32(stts.from + 12 + i * 8)
    samples += n
    duration += n * delta
    if (delta && n > most.count) most = { count: n, delta }
  }
  if (!most.delta) return {}
  return { rate: `${timescale}/${most.delta}`, avg: duration ? `${samples * timescale}/${duration}` : undefined }
}

// ---- WebM and Matroska ----------------------------------------------------------------------------------------------

interface Element {
  id: number
  from: number
  /** Infinity: size not known (a live stream's segment) */
  to: number
}

function elements(view: DataView, from: number, to: number): Element[] {
  const all: Element[] = []
  for (let at = from; at < to && at < view.byteLength; ) {
    const first = view.getUint8(at)
    const idLength = Math.clz32(first) - 23
    if (idLength < 1 || idLength > 4 || at + idLength >= view.byteLength) break
    let id = 0
    for (let i = 0; i < idLength; i++) id = id * 256 + view.getUint8(at + i)
    at += idLength
    const lead = view.getUint8(at)
    const sizeLength = Math.clz32(lead) - 23
    if (sizeLength < 1 || sizeLength > 8 || at + sizeLength > view.byteLength) break
    let size = lead & (0xff >> sizeLength)
    let unknown = size === 0xff >> sizeLength
    for (let i = 1; i < sizeLength; i++) {
      const byte = view.getUint8(at + i)
      size = size * 256 + byte
      unknown &&= byte === 0xff
    }
    at += sizeLength
    const end = unknown ? Infinity : at + size
    all.push({ id, from: at, to: end })
    if (end === Infinity) break
    at = end
  }
  return all
}

const uint = (view: DataView, e: Element): number => {
  let value = 0
  for (let i = e.from; i < e.to; i++) value = value * 256 + view.getUint8(i)
  return value
}

async function matroska(file: Blob): Promise<Probe> {
  const view = await read(file, 0, 4 << 20)
  const segment = elements(view, 0, view.byteLength).find((e) => e.id === 0x18538067)
  if (!segment) return {}
  const tracks = elements(view, segment.from, Math.min(segment.to, view.byteLength)).find((e) => e.id === 0x1654ae6b)
  if (!tracks || tracks.to > view.byteLength) return {}
  const result: Probe = { audio: [] }
  for (const entry of elements(view, tracks.from, tracks.to).filter((e) => e.id === 0xae)) {
    const fields = elements(view, entry.from, entry.to)
    const field = (id: number): Element | undefined => fields.find((e) => e.id === id)
    const type = field(0x83)
    if (!type) continue
    if (uint(view, type) === 1 && !result.video) {
      const v = field(0xe0)
      const parts = v ? elements(view, v.from, v.to) : []
      const value = (id: number): number | undefined => {
        const e = parts.find((p) => p.id === id)
        return e && uint(view, e)
      }
      const width = value(0xb0) ?? 0
      const height = value(0xba) ?? 0
      const shown = (value(0x54b2) ?? 0) === 0 && value(0x54b0) && value(0x54ba) ? [value(0x54b0)!, value(0x54ba)!] : null
      const sar = shown && width && height ? (shown[0] / shown[1]) / (width / height) : 0
      const codec = field(0x86)
      const duration = field(0x23e383)
      const ns = duration && uint(view, duration)
      result.video = {
        codec: codec ? text(view, codec.from, codec.to - codec.from) : '',
        width, height, sar: Math.abs(sar - 1) < 0.001 ? 1 : sar,
        interlaced: value(0x9a) === 1,
        ...(ns ? { rate: `1000000000/${ns}`, avg: `1000000000/${ns}` } : {})
      }
    } else if (uint(view, type) === 2) {
      const a = field(0xe1)
      const channels = a && elements(view, a.from, a.to).find((e) => e.id === 0x9f)
      result.audio!.push(channels ? uint(view, channels) : 1)
    }
  }
  return result
}

// ---- WAV --------------------------------------------------------------------------------------------------------------

async function wave(file: Blob): Promise<Probe> {
  for (let at = 12; at + 8 <= file.size && at < LIMIT; ) {
    const head = await read(file, at, 12)
    const size = head.getUint32(4, true)
    if (text(head, 0, 4) === 'fmt ') return { audio: [head.getUint16(10, true)] }
    at += 8 + size + (size & 1)
  }
  return {}
}
