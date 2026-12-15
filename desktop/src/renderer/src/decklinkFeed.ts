import { DECKLINK_FRAME_MS, DECKLINK_HEIGHT, DECKLINK_WIDTH, framingRect } from '@shared/decklink'
import type { DecklinkFraming } from '@shared/types'
import { platform } from './platform'
import { program } from './program'

/**
 * Gives the DeckLink output the recorder's picture (program.ts), 30000/1001 times a second, as 720x486 RGBA. The screen
 * refreshes faster, so most of its frames are skipped. bve-decklink converts the picture to 4:2:2 and shows the last one
 * again when a new one is late.
 */
class DecklinkFeed {
  private canvas = document.createElement('canvas')
  private c: CanvasRenderingContext2D
  private off: (() => void) | null = null
  private due = 0
  private framing: DecklinkFraming = 'cut'
  private failed = false

  constructor() {
    this.canvas.width = DECKLINK_WIDTH
    this.canvas.height = DECKLINK_HEIGHT
    this.c = this.canvas.getContext('2d', { alpha: false })!
  }

  start(framing: DecklinkFraming): void {
    this.framing = framing
    if (this.off || !platform.decklink) return
    const send = platform.decklink.frame
    this.due = 0
    this.off = program.onFrame((picture) => {
      const now = performance.now()
      if (now < this.due - 2) return // 2 ms early is in time: screen frames come at their own pace
      this.due = Math.max(this.due + DECKLINK_FRAME_MS, now)
      const [sx, sy, sw, sh, x, y, w, h] = framingRect(this.framing, picture.width, picture.height)
      this.c.fillStyle = '#000'
      this.c.fillRect(0, 0, DECKLINK_WIDTH, DECKLINK_HEIGHT)
      this.c.drawImage(picture, sx, sy, sw, sh, x, y, w, h)
      try {
        send(this.c.getImageData(0, 0, DECKLINK_WIDTH, DECKLINK_HEIGHT).data)
      } catch (err) {
        if (!this.failed) console.error('The DeckLink output cannot read the picture:', err)
        this.failed = true
      }
    })
  }

  stop(): void {
    this.off?.()
    this.off = null
  }
}

export const decklinkFeed = new DecklinkFeed()
