import { BARS_CROSSPOINT, CROSSPOINT_PORTS, LIVE_CROSSPOINT, progressNow, rampNow } from '@shared/mix'
import { AutoMonitor, type MonitorCues, monitorCues, type Monitoring, monitorSources } from '@shared/monitor'
import type { EmulatorState, Switcher } from '@shared/types'
import { FRAME_HEIGHT, FRAME_WIDTH } from '@shared/frame'
import { barsPicture } from './barsPicture'
import { drawVideo, frameCanvas } from './frameCanvas'
import { liveKey } from './liveKey'
import { reels } from './reels'
import { sound } from './sound'
import { tapePlayer } from './tapePlayer'

const [WIDTH, HEIGHT] = [FRAME_WIDTH, FRAME_HEIGHT]
const LATE_MS = 100 // no animation frame for this long (a window minimized, say): a timer draws instead

/** The picture on a crosspoint, over what is there, or black. The recorder's own (R) is the record tape. */
function draw(c: CanvasRenderingContext2D, crosspoint: number, alpha: number): void {
  const reel = reels.get(CROSSPOINT_PORTS[crosspoint])
  c.globalAlpha = alpha
  c.fillStyle = '#000'
  c.fillRect(0, 0, WIDTH, HEIGHT)
  if (crosspoint === LIVE_CROSSPOINT) return liveKey.picture.add(c, alpha)
  if (crosspoint === BARS_CROSSPOINT) return c.drawImage(barsPicture, 0, 0)
  if (CROSSPOINT_PORTS[crosspoint] === 'A') return c.drawImage(tapePlayer.canvas, 0, 0)
  if (!reel) return
  const { video, key, fit } = reel
  if (video.readyState < 2 || !video.videoWidth || video.style.visibility === 'hidden') return
  drawVideo(c, video, key, fit)
}

/**
 * What the recorder's monitor shows: the switcher's program, which is what the recorder records, or the tape. Wipes are
 * shown as dissolves. It goes from one to the other by itself, by what the editor does (shared/monitor.ts), and by the
 * recorder's PGM and Tape buttons, its transport and its tape strip. The loudspeakers follow it. The recorder draws it, and
 * so does the DeckLink output, which plays it while the recorder is hidden too. It is drawn once for each screen refresh
 * while anything wants it. Its canvas is the output frame, 720x486, and every row of it is a line of one field.
 */
class Program {
  private c = frameCanvas()
  readonly canvas = this.c.canvas
  private showing: Monitoring = 'program'
  private showingListeners = new Set<(showing: Monitoring) => void>()
  private cues: MonitorCues | null = null
  private auto = new AutoMonitor()
  private switcher: Switcher | undefined
  private at = Date.now()
  private listeners = new Set<(canvas: HTMLCanvasElement, c: CanvasRenderingContext2D) => void>()
  private frame = 0
  private timer: ReturnType<typeof setInterval> | null = null
  private drawn = 0

  update(state: EmulatorState): void {
    this.switcher = state.devices.find((d): d is Switcher => d.kind === 'switcher')
    this.at = state.at
    const cues = monitorCues(state)
    const auto = this.auto.next(cues, Date.now())
    this.cues = cues
    if (auto) this.show(auto)
    else this.listen()
  }

  get monitoring(): Monitoring {
    return this.showing
  }

  show(what: Monitoring): void {
    if (what !== this.showing) {
      this.showing = what
      for (const listener of this.showingListeners) listener(what)
    }
    this.listen()
  }

  /** Calls `listener` when the monitor goes to the program or the tape */
  onShowing(listener: (showing: Monitoring) => void): () => void {
    this.showingListeners.add(listener)
    return () => this.showingListeners.delete(listener)
  }

  private listen(): void {
    sound.listen(monitorSources(this.showing, this.cues?.recording ?? 0).sound)
  }

  /** Calls `listener` with each new picture */
  onFrame(listener: (canvas: HTMLCanvasElement, c: CanvasRenderingContext2D) => void): () => void {
    this.listeners.add(listener)
    if (this.listeners.size === 1) this.start()
    return () => {
      this.listeners.delete(listener)
      if (!this.listeners.size) this.stop()
    }
  }

  private start(): void {
    const loop = (): void => {
      this.frame = requestAnimationFrame(loop)
      this.tick()
    }
    loop()
    this.timer = setInterval(() => Date.now() - this.drawn > LATE_MS && this.tick(), 1001 / 30)
  }

  private stop(): void {
    cancelAnimationFrame(this.frame)
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private tick(): void {
    this.drawn = Date.now()
    this.compose()
    for (const listener of this.listeners) listener(this.canvas, this.c)
  }

  private compose(): void {
    const { c, switcher, at } = this
    if (monitorSources(this.showing, this.cues?.recording ?? 0).picture === 'tape') return draw(c, 1, 1)
    draw(c, switcher?.pgm ?? 0, 1)
    if (switcher?.in_transition) draw(c, switcher.take.to, progressNow(switcher.progress, switcher.take.frames, Date.now() - at))
    const age = Date.now() - at
    const { keyer } = switcher ?? {}
    const key = keyer?.src === LIVE_CROSSPOINT && !liveKey.snapshot.on ? rampNow(keyer.key, age) : 0
    if (key > 0) {
      liveKey.picture.cut(c, key)
      liveKey.picture.add(c, key)
    }
    const level = keyer ? rampNow(keyer.level, age) : 1
    if (level < 1) {
      c.globalAlpha = 1 - level
      c.fillStyle = '#000'
      c.fillRect(0, 0, WIDTH, HEIGHT)
    }
    if (!liveKey.snapshot.on) return
    c.globalAlpha = 1
    liveKey.picture.cut(c)
    liveKey.picture.add(c, 1)
  }
}

export const program = new Program()
