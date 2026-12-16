// How a source's pictures become the frame's fields. The frame is NTSC 29.97i, lower field first (shared/frame.ts): 59.94
// fields a second, each its own moment. This module decides, from the source's frame rate and scan (ffprobe), how fast the
// file plays and which of its pictures each field shows. The export (main/exporter.ts), the preview copies (main/media.ts)
// and the monitors, the program, the tape and the DeckLink output (renderer) all use it.
//
//   source                 speed      fields
//   29.97p, 29.97i NTSC    1          both fields from one picture; NTSC files line for line, their own fields kept
//   59.94p                 1          lower field from one picture, upper field from the next
//   23.976p, 23.976 PsF    1          2:3 pulldown: AA BB BC CD DD
//   24p, 30p, 60p          1000/1001  0.1 % slow, then as 23.976, 29.97 and 59.94; the sound slows as much
//   25p, 50i, 50p          1          50 fields a second, one in about six shown twice
//   29.97i, 30i (not NTSC) 1          each field made a picture (yadif), then as 59.94p
//   other rates, VFR       1          by time, from the timestamps: the picture shown at each field's moment

import { isNtsc, type Picture } from './frame'
import { FPS } from './timecode'

/** How a source's pictures go into the fields */
export type Cadence =
  /** both fields of a frame from one picture */
  | 'frame'
  /** a picture for each field */
  | 'fields'
  /** 2:3 pulldown of 23.976 pictures */
  | 'pulldown'
  /** 50 fields a second into 59.94: one in about six shown twice */
  | 'pal'
  /** by time: the picture shown at each field's moment */
  | 'nearest'

/** What ffprobe says of a source's timing */
export interface Timing {
  /** r_frame_rate, "30000/1001" */
  rate?: string
  /** avg_frame_rate */
  avg?: string
  /** field_order says it is stored as two fields */
  interlaced?: boolean
  /** an NTSC picture, which goes into the frame line for line (shared/frame.ts isNtsc) */
  native?: boolean
}

export interface RatePlan {
  /** what the source is, for people: '23.976p', '24p', '50i', '29.97i' ... */
  name: string
  cadence: Cadence
  /** seconds of the file in a second of tape: 1, or 1000/1001 for 24, 30 and 60 (played 0.1 % slow) */
  speed: number
  /** the export reads the file as a steady stream of this many pictures a second, by their timestamps ("slots") */
  slots: [number, number]
  /** the source's own pictures a second, after `split`; null when it has no steady rate */
  rate: [number, number] | null
  /** truly interlaced and not NTSC: each field is made a picture of its own first (yadif, a picture for each field) */
  split: boolean
}

/** Of 24, 30 and 60 frames a second: played this much slow, they become 23.976, 29.97 and 59.94 */
export const PULL_DOWN = 1000 / 1001

/** As before there were plans: 29.97 frames, both fields from one picture */
export const FRAME_PLAN: RatePlan = { name: '29.97', cadence: 'frame', speed: 1, slots: [30000, 1001], rate: [30000, 1001], split: false }

/** "30000/1001" or "25" as a number; 0 when it is not a rate */
export function parseRate(text: string | undefined): number {
  const [n, d = 1] = (text ?? '').split('/').map(Number)
  return n > 0 && d > 0 ? n / d : 0
}

/** Within this share of a rate, a source has that rate: 23.976 and 24 are 0.1 % apart */
const SAME_RATE = 0.0003
/** r_frame_rate and avg_frame_rate further apart than this: the frames come at no steady rate */
const VARIABLE = 0.0005

const same = (a: number, b: number): boolean => Math.abs(a / b - 1) < SAME_RATE
const NTSC = (n: number): [number, number] => [n * 1000, 1001]

/** The plan for a source, from its timing. Without a rate (no picture, or not known) it is FRAME_PLAN. */
export function ratePlan({ rate, avg, interlaced = false, native = false }: Timing): RatePlan {
  const r = parseRate(rate)
  const a = parseRate(avg)
  if (!r) return FRAME_PLAN
  const split = interlaced && !native
  const nearest = (name: string): RatePlan => ({ name, cadence: 'nearest', speed: 1, slots: NTSC(60), rate: null, split })
  if (a && Math.abs(a / r - 1) > VARIABLE) return nearest('variable')
  const two = (x: [number, number]): [number, number] => [x[0] * 2, x[1]]
  // 23.976 and 24 frames stored as fields are PsF: both fields are one moment
  if (same(r, 24000 / 1001)) return { name: interlaced ? '23.976 PsF' : '23.976p', cadence: 'pulldown', speed: 1, slots: NTSC(24), rate: NTSC(24), split: false }
  if (same(r, 24)) return { name: interlaced ? '24 PsF' : '24p', cadence: 'pulldown', speed: PULL_DOWN, slots: [24, 1], rate: [24, 1], split: false }
  for (const [frames, speed] of [[NTSC(30), 1], [[30, 1], PULL_DOWN]] as [[number, number], number][]) {
    if (!same(r, frames[0] / frames[1])) continue
    const name = speed === 1 ? '29.97' : '30'
    if (split) return { name: `${name}i`, cadence: 'fields', speed, slots: two(frames), rate: two(frames), split }
    return { name: `${name}${interlaced ? 'i' : 'p'}`, cadence: 'frame', speed, slots: frames, rate: frames, split: false }
  }
  if (same(r, 60000 / 1001)) return { name: '59.94p', cadence: 'fields', speed: 1, slots: NTSC(60), rate: NTSC(60), split: false }
  if (same(r, 60)) return { name: '60p', cadence: 'fields', speed: PULL_DOWN, slots: [60, 1], rate: [60, 1], split: false }
  if (same(r, 25)) return { name: split ? '50i' : interlaced ? '25i' : '25p', cadence: 'pal', speed: 1, slots: [50, 1], rate: split ? [50, 1] : [25, 1], split }
  if (same(r, 50)) return { name: '50p', cadence: 'pal', speed: 1, slots: [50, 1], rate: [50, 1], split: false }
  return nearest(`${Math.round(r * 1000) / 1000}${interlaced ? 'i' : 'p'}`)
}

/** The plan for a file's picture, as ffprobe gives it; FRAME_PLAN without one */
export const planFor = (picture: Picture | undefined): RatePlan => (picture ? ratePlan({ ...picture, native: isNtsc(picture) }) : FRAME_PLAN)

/** Whether the fields of a frame can come from two pictures, which the monitors then put together field by field */
export const composes = (plan: RatePlan): boolean => plan.cadence !== 'frame'

/** The field of the file, counted from its first at 59.94 a second, at position `q` (tape frames from its first picture) */
export const fieldIndex = (q: number): number => Math.floor(2 * q + 0.002)

/** The slot that field `field` of the file (fieldIndex) shows */
export function slotOf(plan: RatePlan, field: number): number {
  switch (plan.cadence) {
    case 'frame':
      return Math.floor(field / 2)
    case 'pulldown':
      return Math.floor((2 * field + 1) / 5) // 2, 3, 2, 3 fields: AA BB BC CD DD
    case 'pal':
      return Math.floor((field * 1001) / 1200) // 50 into 59.94: 1001 of each 1200 fields
    default:
      return field
  }
}

/**
 * The slots of the two fields of one frame: the lower field (first, the frame's odd lines from 0) and the upper (second,
 * even lines). `mid`: the file's position in the middle of the frame (tape frames from its first picture), `speed`: its
 * speed against the tape. The lower field is half a frame before the middle and the upper field at it. Both fields of a
 * still (speed 0) show the same picture.
 */
export function slotsAt(plan: RatePlan, mid: number, speed: number): [number, number] {
  if (plan.cadence === 'frame') {
    const slot = slotOf(plan, fieldIndex(mid))
    return [slot, slot]
  }
  return [slotOf(plan, fieldIndex(mid - speed / 2)), slotOf(plan, fieldIndex(mid))]
}

/** Seconds of the file at which a slot begins */
export const slotTime = (plan: RatePlan, slot: number): number => (slot * plan.slots[1]) / plan.slots[0]
/** Seconds between slots */
export const slotLength = (plan: RatePlan): number => plan.slots[1] / plan.slots[0]

/**
 * The picture a slot shows, among pictures at these times (seconds): the last one that begins before the slot's middle. The
 * export's reader (ffmpeg's fps filter, round=near) picks the same. -1 when none does.
 */
export function pictureFor(plan: RatePlan, slot: number, times: number[]): number {
  const before = slotTime(plan, slot) + slotLength(plan) / 2
  let found = -1
  times.forEach((time, i) => {
    if (time < before && (found < 0 || time > times[found])) found = i
  })
  return found
}

/** Tape frames of a file of this many seconds */
export const tapeFrames = (plan: RatePlan, seconds: number): number => Math.ceil((seconds * FPS) / plan.speed - 1e-6)

/** Seconds into the file at tape position `frame` (tape frames from its first picture) */
export const fileSeconds = (plan: RatePlan, frame: number): number => (frame / FPS) * plan.speed
