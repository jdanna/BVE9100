import { KEY_HEIGHT, KEY_WIDTH } from '@shared/key'

const canvas = (height = KEY_HEIGHT): CanvasRenderingContext2D => {
  const element = document.createElement('canvas')
  element.width = KEY_WIDTH
  element.height = height
  const c = element.getContext('2d', { willReadFrequently: true })!
  c.imageSmoothingEnabled = false
  return c
}

/** A fill and its key, ready to be put over a picture. Its raster is the frame's, so it goes over it 1:1, field for field. */
export class KeyPicture {
  private fill = canvas()
  private matte = canvas() // black, as opaque as the key
  private both: CanvasRenderingContext2D | null = null
  private pixels = new ImageData(KEY_WIDTH, KEY_HEIGHT)
  private black = new ImageData(KEY_WIDTH, KEY_HEIGHT)

  constructor() {
    this.clear()
  }

  clear(): void {
    this.fill.fillRect(0, 0, KEY_WIDTH, KEY_HEIGHT)
    this.matte.clearRect(0, 0, KEY_WIDTH, KEY_HEIGHT)
  }

  /** From the live feed: B, G, R, key */
  fromFeed(bgrk: Uint8Array): void {
    const [pixels, black] = [this.pixels.data, this.black.data]
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = bgrk[i + 2]
      pixels[i + 1] = bgrk[i + 1]
      pixels[i + 2] = bgrk[i]
      pixels[i + 3] = 255
      black[i + 3] = bgrk[i + 3]
    }
    this.fill.putImageData(this.pixels, 0, 0)
    this.matte.putImageData(this.black, 0, 0)
  }

  /** From a recorded key's preview copy: the fill above the key */
  fromVideo(video: HTMLVideoElement): void {
    const both = (this.both ??= canvas(KEY_HEIGHT * 2))
    both.drawImage(video, 0, 0, KEY_WIDTH, KEY_HEIGHT * 2) // 1:1: the copy is 720x972
    this.fill.drawImage(both.canvas, 0, 0)
    const key = both.getImageData(0, KEY_HEIGHT, KEY_WIDTH, KEY_HEIGHT).data
    const black = this.black.data
    for (let i = 0; i < black.length; i += 4) black[i + 3] = key[i] < 3 ? 0 : key[i] // the codec's noise in the black
    this.matte.putImageData(this.black, 0, 0)
  }

  /** Lets only 1 - key of what is on `c` (a canvas of the frame) through */
  cut(c: CanvasRenderingContext2D, gain = 1): void {
    this.draw(c, this.matte, 'source-over', gain)
  }
  /** Adds the fill, which is already multiplied by the key */
  add(c: CanvasRenderingContext2D, gain: number): void {
    this.draw(c, this.fill, 'lighter', gain)
  }

  private draw(c: CanvasRenderingContext2D, what: CanvasRenderingContext2D, how: GlobalCompositeOperation, gain: number): void {
    c.globalCompositeOperation = how
    c.globalAlpha = gain
    c.imageSmoothingEnabled = false
    c.drawImage(what.canvas, 0, 0)
    c.globalCompositeOperation = 'source-over'
    c.globalAlpha = 1
  }
}
