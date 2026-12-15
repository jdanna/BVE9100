import { FRAME_HEIGHT, FRAME_WIDTH } from './frame'

// The DeckLink output: the recorder's picture as NTSC 525i59.94, which bve-decklink (src/decklink/bve_decklink.cpp) plays.
// The app sends it packets on stdin: a 16-byte little-endian header (kind, length, width, height, sequence number), then
// the payload. A frame is the app's frame (shared/frame.ts), 720x486 RGBA as a canvas gives it, line for line: the two
// fields stay as they are, lower field first as NTSC plays them. A command is UTF-8 text.

export const DECKLINK_WIDTH = FRAME_WIDTH
export const DECKLINK_HEIGHT = FRAME_HEIGHT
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
