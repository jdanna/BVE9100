import { BARS_CROSSPOINT, CROSSPOINT_PORTS, LIVE_CROSSPOINT, progressNow, rampNow } from '@shared/mix'
import { AutoMonitor, type MonitorCues, monitorCues, type Monitoring, monitorSources } from '@shared/monitor'
import type { EmulatorState, Switcher } from '@shared/types'
import { barsPicture } from './barsPicture'
import { liveKey } from './liveKey'
import { reels } from './reels'
import { sound } from './sound'
import { tapePlayer } from './tapePlayer'

export const PROGRAM_WIDTH = 1280
export const PROGRAM_HEIGHT = 720
const LATE_MS = 100 // no animation frame for this long (a window minimized, say): a timer draws instead

/** The picture on a crosspoint, over what is there, or black. The recorder's own (R) is the record tape. */
function draw(c: CanvasRenderingContext2D, crosspoint: number, alpha: number): void {
  const [WIDTH, HEIGHT] = [PROGRAM_WIDTH, PROGRAM_HEIGHT]
  const video = reels.get(CROSSPOINT_PORTS[crosspoint])
  c.globalAlpha = alpha
  c.fillStyle = '#000'
  c.fillRect(0, 0, WIDTH, HEIGHT)
  if (crosspoint === LIVE_CROSSPOINT) return liveKey.picture.add(c, alpha, WIDTH, HEIGHT)
  if (crosspoint === BARS_CROSSPOINT) return c.drawImage(barsPicture, 0, 0, WIDTH, HEIGHT)
  if (CROSSPOINT_PORTS[crosspoint] === 'A') return c.drawImage(tapePlayer.canvas, 0, 0, WIDTH, HEIGHT)
  if (!video || video.readyState < 2 || !video.videoWidth || video.style.visibility === 'hidden') return
  const scale = Math.min(WIDTH / video.videoWidth, HEIGHT / video.videoHeight)
  const [w, h] = [video.videoWidth * scale, video.videoHeight * scale]
  c.drawImage(video, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h)
}

/**
 * What the recorder's monitor shows: the switcher's program, which is what the recorder records, or the tape. Wipes are
 * shown as dissolves. It goes from one to the other by itself, by what the editor does (shared/monitor.ts), and by the
 * recorder's PGM and Tape buttons, its transport and its tape strip. The loudspeakers follow it. The recorder draws it, and
 * so does the DeckLink output, which plays it while the recorder is hidden too. It is drawn once for each screen refresh
 * while anything wants it.
 */
class Program {
  readonly canvas = document.createElement('canvas')
  private c: CanvasRenderingContext2D
  private showing: Monitoring = 'program'
  private showingListeners = new Set<(showing: Monitoring) => void>()
  private cues: MonitorCues | null = null
  private auto = new AutoMonitor()
  private switcher: Switcher | undefined
  private at = Date.now()
  private listeners = new Set<(canvas: HTMLCanvasElement) => void>()
  private frame = 0
  private timer: ReturnType<typeof setInterval> | null = null
  private drawn = 0

  constructor() {
    this.canvas.width = PROGRAM_WIDTH
    this.canvas.height = PROGRAM_HEIGHT
    this.c = this.canvas.getContext('2d', { alpha: false })!
  }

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
  onFrame(listener: (canvas: HTMLCanvasElement) => void): () => void {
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
    for (const listener of this.listeners) listener(this.canvas)
  }

  private compose(): void {
    const { c, switcher, at } = this
    const [WIDTH, HEIGHT] = [PROGRAM_WIDTH, PROGRAM_HEIGHT]
    if (monitorSources(this.showing, this.cues?.recording ?? 0).picture === 'tape') return draw(c, 1, 1)
    draw(c, switcher?.pgm ?? 0, 1)
    if (switcher?.in_transition) draw(c, switcher.take.to, progressNow(switcher.progress, switcher.take.frames, Date.now() - at))
    const age = Date.now() - at
    const { keyer } = switcher ?? {}
    const key = keyer?.src === LIVE_CROSSPOINT && !liveKey.snapshot.on ? rampNow(keyer.key, age) : 0
    if (key > 0) {
      liveKey.picture.cut(c, WIDTH, HEIGHT, key)
      liveKey.picture.add(c, key, WIDTH, HEIGHT)
    }
    const level = keyer ? rampNow(keyer.level, age) : 1
    if (level < 1) {
      c.globalAlpha = 1 - level
      c.fillStyle = '#000'
      c.fillRect(0, 0, WIDTH, HEIGHT)
    }
    if (!liveKey.snapshot.on) return
    c.globalAlpha = 1
    liveKey.picture.cut(c, WIDTH, HEIGHT)
    liveKey.picture.add(c, 1, WIDTH, HEIGHT)
  }
}

export const program = new Program()
