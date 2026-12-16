import { FRAME_HEIGHT, FRAME_WIDTH } from './frame'

// The DeckLink output: the recorder's picture as NTSC 525i59.94, which bve-decklink (src/decklink/bve_decklink.cpp) plays.
// The app sends it packets on stdin: a 16-byte little-endian header (kind, length, width, height, sequence number), then
// the payload. A frame is the app's frame (shared/frame.ts), 720x486 RGBA as a canvas gives it, line for line: the two
// fields stay as they are, lower field first as NTSC plays them. Sound is 48 kHz, 8 channels, signed 32-bit little-endian,
// interleaved: 1-2 the loudspeakers' left and right before their volume, 3-6 A1-A4 of what the recorder's monitor has, 7-8
// silent. It goes in blocks as the app plays it, and bve-decklink puts each block beside the pictures that came with it.
// In its header, the place of the sequence number has a signed number of µs: how long from now until the app's
// loudspeakers play the block's last sample. A command is UTF-8 text.

export const DECKLINK_WIDTH = FRAME_WIDTH
export const DECKLINK_HEIGHT = FRAME_HEIGHT
export const DECKLINK_FRAME_BYTES = DECKLINK_WIDTH * DECKLINK_HEIGHT * 4
export const DECKLINK_HEADER = 16
export const DECKLINK_FRAME = 'BVDF'
export const DECKLINK_COMMAND = 'BVDC'
export const DECKLINK_SOUND = 'BVDA'
export const DECKLINK_SAMPLE_RATE = 48000
export const DECKLINK_CHANNELS = 8
/** Sample frames in a block of sound: 4 render quanta of Web Audio, 10.7 ms */
export const DECKLINK_BLOCK = 512
/** A packet of sound holds 1 s at most */
export const DECKLINK_MAX_SOUND_BYTES = DECKLINK_SAMPLE_RATE * DECKLINK_CHANNELS * 4
/** ms between frames at 30000/1001 a second */
export const DECKLINK_FRAME_MS = 1001 / 30
/** What it says on stdout. Device names go last, because they can have spaces. */
export const DECKLINK_LINE = /^BVE_DECKLINK_(DEVICES|DEVICE|NODRIVER|ON|OFF|ERROR)(?: (.*))?$/

export function decklinkHeader(kind: typeof DECKLINK_FRAME | typeof DECKLINK_COMMAND | typeof DECKLINK_SOUND, length: number, sequence = 0): Uint8Array {
  const header = new Uint8Array(DECKLINK_HEADER)
  const view = new DataView(header.buffer)
  for (let i = 0; i < 4; i++) header[i] = kind.charCodeAt(i)
  view.setUint32(4, length, true)
  if (kind === DECKLINK_FRAME) {
    view.setUint16(8, DECKLINK_WIDTH, true)
    view.setUint16(10, DECKLINK_HEIGHT, true)
  } else if (kind === DECKLINK_SOUND) {
    view.setUint16(8, DECKLINK_CHANNELS, true)
    view.setUint16(10, 32, true) // bits
  }
  if (kind === DECKLINK_SOUND) view.setInt32(12, sequence, true) // µs until it is heard
  else view.setUint32(12, sequence >>> 0, true)
  return header
}
