// The one frame standard of the app: NTSC 525i59.94 as 720x486, 30000/1001 frames a second, interlaced, lower field first.
// The pixels are 10:11, so the picture shows at about 4:3. The monitors, the program, the record tape, the MAXINE!'s key, the
// DeckLink output and the export all use it. `conform` puts a source file into it, the same way everywhere.

export const FRAME_WIDTH = 720
export const FRAME_HEIGHT = 486
/** Width of a pixel over its height */
export const FRAME_PAR = 10 / 11
/** Of the picture on screen: about 4:3 */
export const FRAME_ASPECT = (FRAME_WIDTH * FRAME_PAR) / FRAME_HEIGHT
export const FRAME_RATE = '30000/1001'
/** 720x480 pictures (DV, DVD) go on these lines of the 486: 4 black lines above them and 2 below */
export const NTSC_480_TOP = 4

/** How a source that is not 4:3 fills the frame: all of it with black bars, or its middle without them */
export type Fit = 'letterbox' | 'centercut'

/** The picture of a source file, as ffprobe gives it */
export interface Picture {
  /** stored pixels */
  width: number
  height: number
  /** width of a pixel over its height; 0 = not known */
  sar: number
  /** stored as two fields */
  interlaced?: boolean
  /** r_frame_rate and avg_frame_rate, as "30000/1001" (shared/rate.ts) */
  rate?: string
  avg?: string
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface Conform {
  /** the part of the source used, in its stored pixels */
  crop: Rect
  /** where that part goes in the frame */
  to: Rect
  /** an NTSC picture: its lines go 1:1 into the frame, so its two fields stay as they are */
  native: boolean
}

const even = (v: number): number => Math.max(2, 2 * Math.round(v / 2))
/** Centred, on an even line or column, so that the fields and the colour samples stay in step */
const centre = (room: number): number => 2 * Math.ceil(room / 4)
/** Within this share of 4:3 a source fills the frame, as 4:3 video always does */
const FILLS = 0.02

/** 720x486 or 720x480 at about 4:3: NTSC video. A file that does not say, or says square pixels, at this size is NTSC too. */
export function isNtsc(p: Picture): boolean {
  return p.width === FRAME_WIDTH && (p.height === FRAME_HEIGHT || p.height === FRAME_HEIGHT - 6) && (!p.sar || p.sar === 1 || (p.sar > 0.85 && p.sar < 0.95))
}

/**
 * Where a source goes in the frame. Its shape on screen is kept: a square-pixel picture is shown on the 10:11 raster at its
 * true shape. NTSC pictures map 1:1. 4:3 pictures fill the frame. Wider ones are letterboxed, or cut to their middle 4:3
 * (centre cut); taller ones get bars at the sides, or are cut to their middle top to bottom.
 *
 * 1920x1080, square pixels:  letterbox  crop 0,0 1920x1080  to 0,60 720x368
 *                            centre cut crop 234,0 1454x1080 to 0,0 720x486
 * 720x480, 4:3:              crop 0,0 720x480 to 0,4 720x480 (4 black lines above, 2 below)
 */
export function conform(p: Picture, fit: Fit = 'letterbox'): Conform {
  const [W, H] = [FRAME_WIDTH, FRAME_HEIGHT]
  const all: Rect = { x: 0, y: 0, w: p.width, h: p.height }
  if (isNtsc(p)) return { crop: all, to: { x: 0, y: p.height === H ? 0 : NTSC_480_TOP, w: W, h: p.height }, native: true }
  const sar = p.sar > 0 ? p.sar : 1
  const aspect = (p.width * sar) / p.height
  const frame: Rect = { x: 0, y: 0, w: W, h: H }
  if (Math.abs(aspect / FRAME_ASPECT - 1) < FILLS) return { crop: all, to: frame, native: false }
  const wider = aspect > FRAME_ASPECT
  if (fit === 'letterbox') {
    if (wider) {
      const h = even((W * FRAME_PAR) / aspect)
      return { crop: all, to: { x: 0, y: centre(H - h), w: W, h }, native: false }
    }
    const w = even((H * aspect) / FRAME_PAR)
    return { crop: all, to: { x: centre(W - w), y: 0, w, h: H }, native: false }
  }
  if (wider) {
    const w = even((p.height * FRAME_ASPECT) / sar)
    return { crop: { x: centre(p.width - w), y: 0, w, h: p.height }, to: frame, native: false }
  }
  const h = even((p.width * sar) / FRAME_ASPECT)
  return { crop: { x: 0, y: centre(p.height - h), w: p.width, h }, to: frame, native: false }
}

/**
 * The arguments to a canvas's drawImage for a video element: source x, y, w, h, then frame x, y, w, h. A browser gives a
 * video's size with its pixel shape already applied (videoWidth, videoHeight), and a preview copy has a size of its own, but
 * either shows the same picture as the file, so the crop is scaled to it. Without the file's picture, the video's own size
 * stands for it, with square pixels.
 */
export function drawRect(picture: Picture | undefined, fit: Fit, videoWidth: number, videoHeight: number): [number, number, number, number, number, number, number, number] {
  const p = picture ?? { width: videoWidth, height: videoHeight, sar: 1 }
  const { crop, to } = conform(p, fit)
  const [kx, ky] = [videoWidth / p.width, videoHeight / p.height]
  return [crop.x * kx, crop.y * ky, crop.w * kx, crop.h * ky, to.x, to.y, to.w, to.h]
}

/** A sample aspect ratio as ffprobe writes it ("10:11"); 0 when it is not known */
export function parseSar(text: string | undefined): number {
  const [n, d] = (text ?? '').split(':').map(Number)
  return n > 0 && d > 0 ? n / d : 0
}
