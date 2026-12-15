import { KEY_ASPECT } from './key'
import type { DecklinkFraming } from './types'

// The DeckLink output: the recorder's picture as NTSC 525i59.94, which bve-decklink (src/decklink/bve_decklink.cpp) plays.
// The app sends it packets on stdin: a 16-byte little-endian header (kind, length, width, height, sequence number), then
// the payload. A frame is 720x486 RGBA, as a canvas gives it. A command is UTF-8 text.

export const DECKLINK_WIDTH = 720
export const DECKLINK_HEIGHT = 486
export const DECKLINK_FRAME_BYTES = DECKLINK_WIDTH * DECKLINK_HEIGHT * 4
export const DECKLINK_HEADER = 16
export const DECKLINK_FRAME = 'BVDF'
export const DECKLINK_COMMAND = 'BVDC'
/** ms between frames at 30000/1001 a second */
export const DECKLINK_FRAME_MS = 1001 / 30
/** What it says on stdout. Device names go last, because they can have spaces. */
export const DECKLINK_LINE = /^BVE_DECKLINK_(DEVICES|DEVICE|NODRIVER|ON|OFF|ERROR)(?: (.*))?$/

export function decklinkHeader(kind: typeof DECKLINK_FRAME | typeof DECKLINK_COMMAND, length: number, sequence = 0): Uint8Array {
  const header = new Uint8Array(DECKLINK_HEADER)
  const view = new DataView(header.buffer)
  for (let i = 0; i < 4; i++) header[i] = kind.charCodeAt(i)
  view.setUint32(4, length, true)
  if (kind === DECKLINK_FRAME) {
    view.setUint16(8, DECKLINK_WIDTH, true)
    view.setUint16(10, DECKLINK_HEIGHT, true)
  }
  view.setUint32(12, sequence >>> 0, true)
  return header
}

export const FRAMINGS: [DecklinkFraming, string][] = [
  ['cut', '4:3, the middle of the picture'],
  ['letterbox', '4:3, all of it, letterboxed'],
  ['anamorphic', '16:9 anamorphic']
]

/**
 * Where a picture of `width` x `height` (the 16:9 recorder picture) goes in the 720x486 frame, whose pixels are 10:11, as the
 * arguments to drawImage: source x, y, w, h, then frame x, y, w, h.
 *  cut         the middle at 4:3, which the MAXINE! raster and 4:3 sources fill exactly
 *  letterbox   all of it, with black above and below
 *  anamorphic  all of it, squeezed to the full frame, for a 16:9 monitor
 */
export function framingRect(framing: DecklinkFraming, width = 1280, height = 720): [number, number, number, number, number, number, number, number] {
  const W = DECKLINK_WIDTH, H = DECKLINK_HEIGHT
  if (framing === 'anamorphic') return [0, 0, width, height, 0, 0, W, H]
  if (framing === 'letterbox') {
    // the frame shows KEY_ASPECT (4:3); the picture, at its full width, covers that over its own aspect of the height
    const h = (H * KEY_ASPECT * height) / width
    return [0, 0, width, height, 0, (H - h) / 2, W, h]
  }
  const w = height * KEY_ASPECT
  return [(width - w) / 2, 0, w, height, 0, 0, W, H]
}
