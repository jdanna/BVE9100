import { FRAME_HEIGHT, FRAME_WIDTH, type Fit } from '@shared/frame'
import { pictureFor, slotsAt, slotTime, type RatePlan } from '@shared/rate'

// A frame of the monitors from two pictures of a file: its lower field (first, the odd lines from 0) from one, its upper
// field (second, the even lines) from another, as the file's plan gives them (shared/rate.ts) and as the export makes them.
// A video element shows one picture at a time, so each picture it shows is kept as it comes (requestVideoFrameCallback,
// with its time in the file), already in the frame where conform() puts it. A frame is then put together from the two kept
// pictures that its fields want: the first drawn whole, the second through a mask of the upper field's lines. Both are
// GPU draws of the frame's size; nothing is read back.

const KEPT = 8 // pictures kept by video element: 133 ms of 59.94p
const STALE = 0.5 // s; a picture further than this from the one wanted is not used

/** A picture of the file as it was shown, in the frame */
interface Shot {
  c: CanvasRenderingContext2D
  /** its time in the file, seconds */
  time: number
  key: string
  fit: Fit
  /** order of capture, to know a frame put together before */
  n: number
}

type Draw = (c: CanvasRenderingContext2D, video: HTMLVideoElement, key: string, fit: Fit) => void

const canvas = (alpha: boolean): CanvasRenderingContext2D => {
  const c = Object.assign(document.createElement('canvas'), { width: FRAME_WIDTH, height: FRAME_HEIGHT }).getContext('2d', { alpha })!
  c.imageSmoothingEnabled = false
  return c
}

let mask: HTMLCanvasElement | null = null
/** Opaque on the upper field's lines (even, from 0), clear on the others */
function upperField(): HTMLCanvasElement {
  if (mask) return mask
  const c = canvas(true)
  c.fillStyle = '#fff'
  for (let y = 0; y < FRAME_HEIGHT; y += 2) c.fillRect(0, y, FRAME_WIDTH, 1)
  return (mask = c.canvas)
}

class Fields {
  private shots: Shot[] = []
  private count = 0
  private key = ''
  private fit: Fit = 'letterbox'
  private made: CanvasRenderingContext2D | null = null
  private madeOf = ''
  private scratch: CanvasRenderingContext2D | null = null
  constructor(private video: HTMLVideoElement, private draw: Draw) {
    const next = (_: number, frame: VideoFrameCallbackMetadata): void => {
      this.keep(frame.mediaTime)
      video.requestVideoFrameCallback(next)
    }
    video.requestVideoFrameCallback(next)
  }

  private keep(time: number): void {
    const { video, key, fit } = this
    if (!key || !video.videoWidth) return
    let shot = this.shots.length < KEPT ? undefined : this.shots.reduce((a, b) => (a.n < b.n ? a : b))
    if (!shot) this.shots.push((shot = { c: canvas(false), time, key, fit, n: 0 }))
    shot.c.fillStyle = '#000'
    shot.c.fillRect(0, 0, FRAME_WIDTH, FRAME_HEIGHT)
    this.draw(shot.c, video, key, fit)
    Object.assign(shot, { time, key, fit, n: ++this.count })
  }

  /** The kept picture a slot shows, or null */
  private pick(plan: RatePlan, slot: number): Shot | null {
    const shots = this.shots.filter((s) => s.key === this.key && s.fit === this.fit)
    const found = shots[pictureFor(plan, slot, shots.map((s) => s.time))]
    return found && slotTime(plan, slot) - found.time < STALE ? found : null
  }

  /** Draws the frame whose middle is at `mid` in the file (tape frames, follow.ts midFrame). False: no picture for it yet. */
  frame(c: CanvasRenderingContext2D, key: string, fit: Fit, plan: RatePlan, mid: number, speed: number): boolean {
    this.key = key
    this.fit = fit
    const [lower, upper] = slotsAt(plan, mid, speed)
    const first = this.pick(plan, lower)
    const second = lower === upper ? first : this.pick(plan, upper)
    if (!first && !second) return false
    if (!first || !second || first === second) {
      c.drawImage((first ?? second)!.c.canvas, 0, 0)
      return true
    }
    const of = `${first.n} ${second.n}`
    if (of !== this.madeOf) {
      const made = (this.made ??= canvas(false))
      const scratch = (this.scratch ??= canvas(true))
      made.drawImage(first.c.canvas, 0, 0)
      scratch.globalCompositeOperation = 'copy'
      scratch.drawImage(second.c.canvas, 0, 0)
      scratch.globalCompositeOperation = 'destination-in'
      scratch.drawImage(upperField(), 0, 0)
      scratch.globalCompositeOperation = 'source-over'
      made.drawImage(scratch.canvas, 0, 0)
      this.madeOf = of
    }
    c.drawImage(this.made!.canvas, 0, 0)
    return true
  }
}

const all = new WeakMap<HTMLVideoElement, Fields>()

/** The frame of a file from two of its pictures, by its plan; false when none is kept yet */
export function drawFields(c: CanvasRenderingContext2D, video: HTMLVideoElement, key: string, fit: Fit, plan: RatePlan, mid: number, speed: number, draw: Draw): boolean {
  let fields = all.get(video)
  if (!fields) all.set(video, (fields = new Fields(video, draw)))
  return fields.frame(c, key, fit, plan, mid, speed)
}
