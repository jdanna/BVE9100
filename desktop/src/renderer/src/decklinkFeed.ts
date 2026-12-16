import { DECKLINK_FRAME_MS, DECKLINK_HEIGHT, DECKLINK_WIDTH } from '@shared/decklink'
import { platform } from './platform'
import { program } from './program'
import { sound } from './sound'

/**
 * Gives the DeckLink output the recorder's picture (program.ts), 30000/1001 times a second, as 720x486 RGBA. That is the
 * output frame already, so it goes as it is, line for line, with its two fields. The screen refreshes faster, so most of
 * its frames are skipped. bve-decklink converts the picture to 4:2:2 and shows the last one again when a new one is late.
 * The sound (sound.ts) goes as it is played, every 10.7 ms, with the time until the loudspeakers play it; bve-decklink puts
 * it beside the pictures of that time. A player's picture on the canvas is the one for the next screen refresh, so a
 * picture belongs to one refresh later than it is drawn, and the sound goes that much earlier.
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

  start(): void {
    if (this.off || !platform.decklink) return
    const send = platform.decklink.frame
    const sendSound = platform.decklink.sound
    const session = ++this.session
    sound.capture((pcm, lead) => sendSound(pcm, lead - this.refresh * 1000)).then(
      (stop) => (session === this.session ? (this.quiet = stop) : stop()),
      (err) => console.error('The DeckLink output has no sound:', err)
    )
    this.due = 0
    this.off = program.onFrame((_, c) => {
      const now = performance.now()
      const gap = now - this.drawn
      this.drawn = now
      if (gap > 3 && gap < 30) this.refresh += (gap - this.refresh) / 32 // not the timer's, while the window is hidden
      if (now < this.due - 2) return // 2 ms early is in time: screen frames come at their own pace
      this.due = Math.max(this.due + DECKLINK_FRAME_MS, now)
      try {
        send(c.getImageData(0, 0, DECKLINK_WIDTH, DECKLINK_HEIGHT).data)
      } catch (err) {
        if (!this.failed) console.error('The DeckLink output cannot read the picture:', err)
        this.failed = true
      }
    })
  }

  stop(): void {
    this.session++
    this.off?.()
    this.off = null
    this.quiet?.()
    this.quiet = null
  }
}

export const decklinkFeed = new DecklinkFeed()
