import { FPS } from '@shared/timecode'

const SEEK_OFF = 0.2 // rolling picture further than this from the deck (seconds) is sought, nearer is eased over
const DRIFT = 0.02 // eased back once it is this far off, on average, until it is ON_TIME
const ON_TIME = 0.004
const AVERAGE = 0.1 // share of each screen frame's reading: the decks' positions arrive with some jitter
const SHOW_LEAD = 0.5 // frames a rolling picture takes to reach the screen
const SEEK_LEAD = 0.06 // what a seek costs while rolling
const SEEK_REST = 400 // ms between seeks while rolling, so one can finish before it is judged
const MIN_RATE = 0.25
const MAX_RATE = 4

/** Where a deck is now, worked out from its last reading */
export interface DeckAt {
  frame: number
  speed: number
  at: number
}
export const frameNow = (d: DeckAt): number => d.frame + (d.speed * FPS * (Date.now() - d.at)) / 1000

/** Keeps a video element on a tape frame: plays along with a rolling deck, shows single frames for anything else. */
export class Follower {
  private lastSeek = 0
  private settle = false // just stopped: the picture on screen need not be the one at currentTime
  private off = 0 // averaged, seconds
  private easing = false
  constructor(private video: HTMLVideoElement) {
    // a change of speed then only shifts the pitch by as much, instead of breaking up the sound
    video.preservesPitch = false
  }

  /** `frame`: position in the file, in tape frames. Returns false when the tape has no picture there. */
  follow(frame: number, speed: number): boolean {
    const v = this.video
    if (v.readyState < 1) return false
    const onTape = frame >= 0 && frame < v.duration * FPS
    const rolls = onTape && speed >= MIN_RATE && speed <= MAX_RATE
    if (rolls) {
      const target = (frame + SHOW_LEAD) / FPS
      const off = v.currentTime - target
      if (v.paused) {
        this.seek(target)
        v.playbackRate = speed
        v.play().catch(() => undefined)
      } else if (Math.abs(off) > SEEK_OFF) {
        if (!v.seeking && performance.now() - this.lastSeek > SEEK_REST) this.seek(target + SEEK_LEAD * speed)
      } else {
        this.off += (off - this.off) * AVERAGE
        this.easing = Math.abs(this.off) > (this.easing ? ON_TIME : DRIFT)
        const rate = this.easing ? speed * (1 - Math.max(-0.1, Math.min(0.1, this.off * 1.5))) : speed
        if (Math.abs(v.playbackRate - rate) > (this.easing ? 0.004 : 0)) v.playbackRate = rate
      }
    } else {
      if (!v.paused) {
        v.pause()
        this.settle = true
      }
      // the middle of the frame, so rounding cannot land on its neighbour; one seek at a time, always to the latest position
      const last = Math.max(0, Math.ceil(v.duration * FPS) - 1)
      const target = Math.min((Math.max(0, Math.min(last, Math.floor(frame + 0.01))) + 0.5) / FPS, Math.max(0, v.duration - 0.001))
      if (!v.seeking && (this.settle || Math.abs(v.currentTime - target) > 0.25 / FPS)) {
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
