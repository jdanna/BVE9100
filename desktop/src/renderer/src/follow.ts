import { composes, FRAME_PLAN, slotLength, slotsAt, slotTime, type RatePlan } from '@shared/rate'
import { FPS } from '@shared/timecode'

const SEEK_OFF = 0.2 // rolling picture further than this from the deck (seconds) is sought, nearer is eased over
const DRIFT = 0.02 // eased back once it is this far off, on average, until it is ON_TIME
const ON_TIME = 0.004
const AVERAGE = 0.1 // share of each screen frame's reading: the decks' positions arrive with some jitter
const SHOW_LEAD = 0.5 // frames a rolling picture takes to reach the screen
/**
 * Frames a file whose fields come from two pictures (shared/rate.ts) runs further ahead: the frame on the monitors needs the
 * picture of its upper field, half a frame after its lower field, and a picture comes to hand up to a screen refresh after
 * its time. Its sound is held back as much (FIELD_DELAY), so that it stays with the picture.
 */
export const FIELD_LEAD = 2
export const FIELD_DELAY = FIELD_LEAD / FPS
const SEEK_LEAD = 0.06 // what a seek costs while rolling
const SEEK_REST = 400 // ms between seeks while rolling, so one can finish before it is judged
const MIN_RATE = 0.25
const MAX_RATE = 4
/** Easing changes the speed by this much at most: with preservesPitch off, more is heard as the pitch going up and down */
const MAX_EASE = 0.03
const MAX_START = 0.2 // s; the most a video is started ahead
/** s from play() to the picture moving, learnt at each start of any video: a video is started that much ahead, so that it
 *  need not catch up, which would be heard as a change of pitch */
let startLag = 0.025 // as measured on Linux (2026-12-15), until the first start says

/** Where a deck is now, worked out from its last reading */
export interface DeckAt {
  frame: number
  speed: number
  at: number
}
export const frameNow = (d: DeckAt): number => d.frame + (d.speed * FPS * (Date.now() - d.at)) / 1000

/**
 * Where a file is, for the frame on the monitors at tape position `t`: the frame there is the one that begins at the nearest
 * whole frame (the pictures run half a frame ahead, SHOW_LEAD), and `mid` is the file's position in its middle, as the export
 * takes it. `frame`: the file's position at `t` (tape frames from its first picture), `speed` its speed against the tape.
 */
export function midFrame(t: number, frame: number, speed: number): number {
  return frame + (Math.floor(t + 0.5) + 0.5 - t) * speed
}

/**
 * Keeps a video element on a tape frame: plays along with a rolling deck, shows single frames for anything else. The file's
 * plan (shared/rate.ts) gives its speed: a 24, 30 or 60 frame file plays 0.1 % slow.
 */
export class Follower {
  /** of the file on the video element */
  plan: RatePlan = FRAME_PLAN
  private lastSeek = 0
  private settle = false // just stopped: the picture on screen need not be the one at currentTime
  private off = 0 // averaged, seconds
  private easing = false
  /** where it was started, until it moves; NaN: not starting */
  private startedAt = NaN
  private startedWhen = 0
  constructor(private video: HTMLVideoElement) {
    // a change of speed then only shifts the pitch by as much, instead of breaking up the sound
    video.preservesPitch = false
  }

  /** `frame`: position in the file, in tape frames. Returns false when the tape has no picture there. */
  follow(frame: number, speed: number): boolean {
    const v = this.video
    if (v.readyState < 1) return false
    const { plan } = this
    const rate = plan.speed // seconds of the file in a second of tape
    const onTape = frame >= 0 && frame < (v.duration * FPS) / rate
    const rolls = onTape && speed >= MIN_RATE && speed <= MAX_RATE
    if (rolls) {
      const target = ((frame + SHOW_LEAD + (composes(plan) ? FIELD_LEAD * speed : 0)) / FPS) * rate
      speed *= rate
      const off = v.currentTime - target
      if (v.paused) {
        this.seek(target + startLag * speed)
        this.startedAt = v.currentTime
        this.startedWhen = performance.now()
        v.playbackRate = speed
        v.play().catch(() => undefined)
      } else if (!Number.isNaN(this.startedAt)) {
        // starting: the first time it moves tells how long a start takes
        if (v.currentTime !== this.startedAt && !v.seeking) {
          if (Math.abs(off) < SEEK_OFF) startLag = Math.max(0, Math.min(MAX_START, startLag - off / speed))
          this.startedAt = NaN
        } else if (performance.now() - this.startedWhen > 1000) this.startedAt = NaN // it does not start: judged as usual
      } else if (Math.abs(off) > SEEK_OFF) {
        if (!v.seeking && performance.now() - this.lastSeek > SEEK_REST) this.seek(target + SEEK_LEAD * speed)
      } else {
        this.off += (off - this.off) * AVERAGE
        this.easing = Math.abs(this.off) > (this.easing ? ON_TIME : DRIFT)
        const rate = this.easing ? speed * (1 - Math.max(-MAX_EASE, Math.min(MAX_EASE, this.off * 1.5))) : speed
        if (Math.abs(v.playbackRate - rate) > (this.easing ? 0.004 : 0)) v.playbackRate = rate
      }
    } else {
      this.startedAt = NaN
      if (!v.paused) {
        v.pause()
        this.settle = true
      }
      // the middle of the frame, so rounding cannot land on its neighbour; one seek at a time, always to the latest position.
      // A file whose fields come from two pictures shows the one both fields of a still have.
      const last = Math.max(0, Math.ceil((v.duration * FPS) / rate) - 1)
      const at = Math.max(0, Math.min(last, frame))
      const target = Math.min(composes(plan) ? slotTime(plan, slotsAt(plan, at, 0)[0]) + slotLength(plan) / 2 : ((Math.floor(at + 0.01) + 0.5) / FPS) * rate, Math.max(0, v.duration - 0.001))
      if (!v.seeking && (this.settle || Math.abs(v.currentTime - target) > (0.25 / FPS) * rate)) {
        this.settle = false
        this.seek(target)
      }
    }
    return onTape
  }

  private seek(time: number): void {
    this.lastSeek = performance.now()
    this.off = 0
    this.easing = false
    this.video.currentTime = time
  }
}
