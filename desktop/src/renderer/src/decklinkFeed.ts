import { DECKLINK_FRAME_MS, DECKLINK_HEIGHT, DECKLINK_WIDTH } from '@shared/decklink'
import { platform } from './platform'
import { program } from './program'
import { sound } from './sound'
import { UyvyReader } from './uyvyReader'

const POLL_MS = 4 // while a picture is on its way back from the GPU
const RETRY_MS = 3000 // after the GPU lost the reader (its process restarts): try a new one
const TRIES = 5

/**
 * Gives the DeckLink output the recorder's picture (program.ts), 30000/1001 times a second. That is the output frame
 * already, so it goes as it is, line for line, with its two fields. The screen refreshes faster, so most of its frames are
 * skipped. While the deck on the program plays, each of its frames goes once: the screen frame after the deck passes the
 * middle of the frame (program.rollingFrame), where the picture is surely that frame's. Else a clock of 30000/1001 takes
 * the screen frames. The GPU converts the picture to UYVY and it is read back without waiting (uyvyReader.ts); where it
 * cannot, the picture goes as RGBA, from a copy of the canvas in main memory, and bve-decklink converts it.
 * Each picture goes with its moment, as its age when it is sent: bve-decklink keeps the pictures' timing by their moments,
 * not by when they come, which the screen, the GPU and the pipe make a few ms early or late. A player's picture on the
 * canvas is the one for the next screen refresh, so a picture's moment is one refresh later than it is drawn; while the
 * deck plays, one refresh after the middle of its frame, the same on average. The sound (sound.ts) goes as it is played,
 * every 10.7 ms, with the time until the loudspeakers play it, and bve-decklink puts it beside the pictures of that moment.
 */
class DecklinkFeed {
  private off: (() => void) | null = null
  private quiet: (() => void) | null = null
  private session = 0
  private due = 0
  private failed = false
  private drawn = 0
  /** ms between screen refreshes, on average */
  private refresh = 1000 / 60
  private reader: UyvyReader | null = null
  /** when to try a reader (again); Infinity: never, there is no WebGL2 */
  private tryAt = 0
  private tries = 0
  /** the deck's frame that went last, while it plays */
  private sent: number | null = null
  private copy: CanvasRenderingContext2D | null = null
  private timer: ReturnType<typeof setTimeout> | null = null

  start(): void {
    if (this.off || !platform.decklink) return
    const sendSound = platform.decklink.sound
    const session = ++this.session
    sound.capture(sendSound).then(
      (stop) => (session === this.session ? (this.quiet = stop) : stop()),
      (err) => console.error('The DeckLink output has no sound:', err)
    )
    this.due = 0
    this.off = program.onFrame((canvas) => {
      const now = performance.now()
      const gap = now - this.drawn
      this.drawn = now
      if (gap > 3 && gap < 30) this.refresh += (gap - this.refresh) / 32 // not the timer's, while the window is hidden
      this.collect()
      const rolling = program.rollingFrame()
      if (rolling !== null) {
        const frame = Math.floor(rolling)
        if (this.sent !== null && frame <= this.sent && frame > this.sent - 3) return // once; further back is a new roll
        this.sent = frame
        this.due = now + DECKLINK_FRAME_MS // the clock goes on from here once the deck stops
        return this.read(canvas, now - (rolling - frame) * DECKLINK_FRAME_MS + this.refresh)
      }
      this.sent = null
      if (now < this.due - 2) return // 2 ms early is in time: screen frames come at their own pace
      const moment = (now - this.due < DECKLINK_FRAME_MS ? this.due : now) + this.refresh
      this.due = Math.max(this.due + DECKLINK_FRAME_MS, now)
      this.read(canvas, moment)
    })
  }

  stop(): void {
    this.session++
    this.off?.()
    this.off = null
    this.quiet?.()
    this.quiet = null
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private gpu(now: number): UyvyReader | null {
    if (this.reader && !this.reader.ok) {
      console.warn('The DeckLink output lost the GPU: it reads the picture without it for now')
      this.reader = null
      this.tryAt = now + RETRY_MS
    }
    if (!this.reader && now >= this.tryAt && this.tries < TRIES) {
      this.tries++
      try {
        this.reader = new UyvyReader()
      } catch (err) {
        console.warn('The DeckLink output reads the picture without the GPU:', err)
        this.tryAt = Infinity
      }
    }
    return this.reader
  }

  /** Reads the picture on `canvas`, whose moment is `moment` (performance.now()), and sends it */
  private read(canvas: HTMLCanvasElement, moment: number): void {
    const reader = this.gpu(performance.now())
    if (reader) {
      if (reader.read(canvas, moment)) this.poll()
      return // else the GPU is behind: this picture is skipped
    }
    try {
      const copy = (this.copy ??= Object.assign(document.createElement('canvas'), { width: DECKLINK_WIDTH, height: DECKLINK_HEIGHT }).getContext('2d', { alpha: false, willReadFrequently: true })!)
      copy.drawImage(canvas, 0, 0) // the program's canvas itself stays on the GPU
      const rgba = copy.getImageData(0, 0, DECKLINK_WIDTH, DECKLINK_HEIGHT).data
      platform.decklink?.frame(rgba, (performance.now() - moment) * 1000)
    } catch (err) {
      if (!this.failed) console.error('The DeckLink output cannot read the picture:', err)
      this.failed = true
    }
  }

  private poll(): void {
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.collect()
      if (this.off && this.reader?.busy) this.poll()
    }, POLL_MS)
  }

  /** Sends the pictures that the GPU has read back */
  private collect(): void {
    if (!this.reader) return
    const send = platform.decklink?.frame
    this.reader.take((uyvy, moment) => {
      if (this.off && send) send(uyvy, (performance.now() - moment) * 1000)
    })
  }
}

export const decklinkFeed = new DecklinkFeed()
