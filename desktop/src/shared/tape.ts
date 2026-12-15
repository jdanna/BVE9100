import { BARS } from './bars'
import { BARS_CROSSPOINT, CHANNELS, CROSSPOINT_PORTS, dbToGain, LIVE_CROSSPOINT, sameFeed, STRAIGHT, trackGain } from './mix'
import { keyedAt, keyFrame } from './key'
import { dayOf, fromTimecode, toTimecode } from './timecode'
import type { AudioBus, RecordTape, Tape, TapedRecording } from './types'

// The record tape: what is on it at any point, worked out from the recordings made on it. Each recording covers what was
// there before on the tracks it recorded, and nothing else, as on a real tape. Used for playback and for the export.

/** The recorder's own crosspoint: the tape as it was before the recording */
const SELF = 1
export const VIDEO = 0 // tracks of the tape: 0 = V, 1-4 = A1-A4
const TRACK_BITS = [0x04, 0x08, 0x10, 0x20, 0x40]
const NO_AUDIO: AudioBus = { src: [0, 0, 0, 0], route: STRAIGHT }

/** A place in a media file, at a share of its full level */
export interface Layer {
  media: Tape
  /** frames from the first picture of the file; may be off either end */
  frame: number
  /** 1 = play speed */
  speed: number
  gain: number
  /** the MAXINE!'s captured fill */
  fill?: boolean
  /** recorded keys over it: each lets only 1 - key of it through */
  under?: KeyLayer[]
}
export type KeyLayer = Pick<Layer, 'media' | 'frame' | 'speed'> & {
  /** how far the key is on, 0-1; 1 when left out */
  gain?: number
}
export interface Send extends Layer {
  /** audio track of the file, from 0 */
  track: number
}
export interface Segment {
  from: number
  to: number
  /** index of the recording */
  rec: number
}

export class TapeMap {
  /** for V, A1-A4: what is on the tape, in order, without overlaps */
  readonly tracks: Segment[][]
  constructor(readonly recordings: TapedRecording[]) {
    this.tracks = TRACK_BITS.map((bit) => {
      let segments: Segment[] = []
      recordings.forEach((r, rec) => {
        for (const { from, to } of spans(r, bit)) {
          const kept = segments.flatMap((s) => [{ ...s, to: Math.min(s.to, from) }, { ...s, from: Math.max(s.from, to) }]).filter((s) => s.from < s.to)
          segments = [...kept, { from, to, rec }].sort((a, b) => a.from - b.from)
        }
      })
      return segments
    })
  }

  /** The part of the tape with anything recorded on it */
  get recorded(): { from: number; to: number } | null {
    const all = this.tracks.flat()
    return all.length ? { from: Math.min(...all.map((s) => s.from)), to: Math.max(...all.map((s) => s.to)) } : null
  }

  /** The picture at tape position `t` (frames, with a fraction): the sum of these, over black. `below`: of the recordings before this one */
  picture(t: number, below = Infinity): Layer[] {
    const index = this.top(VIDEO, t, below)
    if (index < 0) return []
    const r = this.recordings[index]
    let [now, next, progress] = [r.pgm, r.pgm, 0]
    for (const take of r.takes) {
      if (take.at > t) break
      if (t >= take.at + take.frames) [now, next, progress] = [take.to, take.to, 0]
      else [next, progress] = [take.to, (t - take.at) / take.frames]
    }
    const frame = r.key ? keyFrame(r.key, t) : null
    const live = frame === null ? null : { media: r.key!.media, frame, speed: 1 }
    const feed = (crosspoint: number, gain: number): Layer[] => {
      if (gain <= 0) return []
      if (crosspoint === LIVE_CROSSPOINT) return live ? [{ ...live, gain, fill: true }] : []
      if (crosspoint === BARS_CROSSPOINT) return [{ ...bars(t), gain }]
      if (crosspoint === SELF) return this.picture(t, index).map((layer) => ({ ...layer, gain: layer.gain * gain }))
      const place = deckAt(r, CROSSPOINT_PORTS[crosspoint], t)
      return place ? [{ ...place, gain }] : []
    }
    const mixed = now === next ? feed(now, 1) : [...feed(now, 1 - progress), ...feed(next, progress)] // wipes are dissolves
    const keyed = (layers: Layer[], gain: number): Layer[] =>
      live && gain > 0 ? [...layers.map((layer) => ({ ...layer, under: [...(layer.under ?? []), { ...live, gain }] })), { ...live, gain, fill: true }] : layers
    // the Key button's key, after everything else, takes the place of the editor's: the two are the same picture
    const own = !!live && keyedAt(r.key!, t)
    const { src, key, level } = keyerAt(r, t)
    const program = (!own && src === LIVE_CROSSPOINT ? keyed(mixed, key) : mixed).map((layer) => ({ ...layer, gain: layer.gain * level })).filter((layer) => layer.gain > 0)
    return own ? keyed(program, 1) : program
  }

  /** What is mixed on audio track `channel` (0-3) at `t` */
  sound(t: number, channel: number, below = Infinity): Send[] {
    const index = this.top(channel + 1, t, below)
    if (index < 0) return []
    const r = this.recordings[index]
    let [from, to, progress]: [AudioBus, AudioBus, number] = [r.audio ?? NO_AUDIO, r.audio ?? NO_AUDIO, 0]
    for (const take of r.audio?.takes ?? []) {
      if (take.at > t) break
      if (sameFeed(take, to, channel)) continue // it changes other channels only: a crossfade here goes on
      if (t >= take.at + take.frames) [from, to, progress] = [take, take, 0]
      else [to, progress] = [take, (t - take.at) / take.frames]
    }
    const levels = last(r.audio?.levels ?? [], t)
    const level = !levels ? 1 : levels.mute[channel] ? 0 : dbToGain(levels.fader[channel])
    if (!level) return []
    const sends: Send[] = []
    for (const crosspoint of new Set([from.src[channel], to.src[channel]])) {
      const port = CROSSPOINT_PORTS[crosspoint]
      const place = crosspoint === BARS_CROSSPOINT ? bars(t) : crosspoint === SELF ? null : deckAt(r, port, t)
      if (!port && !place) continue
      for (let track = 0; track < CHANNELS; track++) {
        const gain = level * trackGain(from, to, progress, crosspoint, levels?.patch[port] ?? STRAIGHT, channel, track)
        if (!gain) continue
        if (crosspoint === SELF) sends.push(...this.sound(t, track, index).map((send) => ({ ...send, gain: send.gain * gain })))
        else if (place) sends.push({ ...place, track, gain })
      }
    }
    return sends
  }

  /** The recording heard or seen at `t` on a track, or -1 */
  private top(track: number, t: number, below: number): number {
    const segments = this.tracks[track]
    let [low, high] = [0, segments.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (segments[middle].to <= t) low = middle + 1
      else high = middle
    }
    const found = segments[low]
    if (!found || found.from > t) return -1
    let index = found.rec
    if (index >= below) for (index = below - 1; index >= 0; index--) if (spans(this.recordings[index], TRACK_BITS[track]).some((s) => s.from <= t && t < s.to)) break
    return index
  }
}

/** When a recording was on a track: split edits start some tracks later than others */
function spans(r: TapedRecording, bit: number): { from: number; to: number }[] {
  const out = r.out ?? r.in
  const steps = [{ at: r.in, tracks: r.tracks }, ...r.track_changes]
  return steps
    .map((step, i) => ({ on: step.tracks & bit, from: step.at, to: Math.min(out, steps[i + 1]?.at ?? out) }))
    .filter((s) => s.on && s.from < s.to)
    .reduce<{ from: number; to: number }[]>((all, { from, to }) => {
      const before = all.at(-1)
      if (before?.to === from) before.to = to
      else all.push({ from, to })
      return all
    }, [])
}

/** The switcher's key and the level of the whole picture */
function keyerAt({ keyer }: TapedRecording, t: number): { src: number; key: number; level: number } {
  if (!keyer) return { src: 0, key: 0, level: 1 }
  const now = { src: keyer.src, key: keyer.key, level: keyer.level }
  for (const move of keyer.moves) {
    if (move.at > t) break
    now[move.what] = t >= move.at + move.frames ? move.to : move.from + ((move.to - move.from) * (t - move.at)) / move.frames
    if (move.what === 'key') now.src = move.src
  }
  return now
}

function last<T extends { at: number }>(list: T[], t: number): T | undefined {
  let found = list[0]
  for (const item of list) {
    if (item.at > t) break
    found = item
  }
  return found
}

/** Runs along with the tape, so the tone has no seams */
const bars = (t: number): Omit<Layer, 'gain'> => ({ media: BARS, frame: t, speed: 1 })

function deckAt(r: TapedRecording, port: string | undefined, t: number): Omit<Layer, 'gain'> | null {
  const media = port && r.media[port]
  if (!media) return null
  const line = last(r.decks.filter((d) => d.port === port), t)
  return line ? { media, frame: line.frame + (t - line.at) * line.speed - media.start, speed: line.speed } : null
}

// from 00:58:00;02, the first frame of that minute, so that an edit at one hour has its pre-roll
export const DEFAULT_BLACK = { start: fromTimecode('00:58:00:00', true)!, frames: fromTimecode('00:30:00:00', true)!, df: true }
export const newTape = (black: Pick<RecordTape, 'start' | 'frames' | 'df' | 'chosen'> = DEFAULT_BLACK): RecordTape => ({ ...black, recordings: [], undone: [] })

/** A tape with nothing on it, blacked again with the other timecode */
export function relabel(tape: RecordTape, df: boolean): RecordTape {
  // a drop-frame minute begins at ;02, which is :00 on the other
  const other = (frame: number): number => fromTimecode(toTimecode(frame, tape.df).replace(/(?<!0):00;02$/, ':00:00'), df)!
  return { ...tape, start: other(tape.start), frames: Math.min(other(tape.frames), dayOf(df) - other(tape.start)), df }
}
