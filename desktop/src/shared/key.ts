import { FRAME_ASPECT, FRAME_HEIGHT, FRAME_WIDTH } from './frame'
import type { KeyCapture, RecordedKey, Tape } from './types'

// The live key: the MAXINE!'s raster, with the key as a fourth byte. The fill is already multiplied by the key, so a
// keyed picture is fill + background x (1 - key). Its raster is the app's frame (shared/frame.ts), lower field first, so it
// goes into the program 1:1, line for line.

export const KEY_WIDTH = FRAME_WIDTH
export const KEY_HEIGHT = FRAME_HEIGHT
export const KEY_BYTES = KEY_WIDTH * KEY_HEIGHT * 4
export const KEY_ASPECT = FRAME_ASPECT

/** When the key was put over the program (true) or taken off, by this computer's clock */
export type KeySwitch = [at: number, on: boolean]

/**
 * A captured key in tape frames. The MAXINE!'s clock is not the editor's, so it is placed by when its pictures were
 * made, and placed again where it has gone off by a frame. `tapeAt`: tape position at a moment of the clock.
 */
export function placeKey(capture: KeyCapture, media: Tape, switches: KeySwitch[], tapeAt: (ms: number) => number): RecordedKey {
  const lines: RecordedKey['lines'] = []
  for (const [frame, at] of capture.marks) {
    const place = tapeAt(at)
    const line = lines.at(-1)
    if (!line || Math.abs(line.frame + place - line.at - frame) > 1) lines.push({ at: Math.round(place), frame })
  }
  return { media, lines, on: switches.map(([ms, on]) => ({ at: Math.round(tapeAt(ms)), on })) }
}

/** Is the key over the program at `t`? */
export const keyedAt = (key: RecordedKey, t: number): boolean => !!key.on.findLast((s) => s.at <= t)?.on

/** Frame of the captured file at tape position `t`, or null before it begins */
export function keyFrame(key: RecordedKey, t: number): number | null {
  const line = key.lines.findLast((l) => l.at <= t)
  return line ? line.frame + t - line.at : null
}
