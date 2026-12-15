import type { Tape } from './types'

// The signal on AX2: SMPTE colour bars, and 1 kHz tone at reference level on every track. It is made here, for the
// monitors, the tape and the export alike.

/** Stands in for a media file where the tape has the bars */
export const BARS: Tape = { key: 'bve:bars', name: 'Bars and tone', start: 0 }
export const TONE_HZ = 1000
/** -20 dB below full scale, the SMPTE's reference level */
export const TONE_PEAK = 0.1

/** Parts of the picture: left, top, right, bottom as shares of it, and R, G, B with 0 = black, 1 = white */
export const BAR_PARTS: [box: [number, number, number, number], rgb: [number, number, number]][] = [
  ...row(0, 2 / 3, [[1, 1, 1], [1, 1, 0], [0, 1, 1], [0, 1, 0], [1, 0, 1], [1, 0, 0], [0, 0, 1]]),
  ...row(2 / 3, 3 / 4, [[0, 0, 1], [0, 0, 0], [1, 0, 1], [0, 0, 0], [0, 1, 1], [0, 0, 0], [1, 1, 1]]),
  // -I, white, +Q and black, each 5/4 of a bar wide; then the three steps of the PLUGE, and black
  [[0, 3 / 4, 5 / 28, 1], [0, 33 / 255, 76 / 255]],
  [[5 / 28, 3 / 4, 10 / 28, 1], [1, 1, 1]],
  [[10 / 28, 3 / 4, 15 / 28, 1], [50 / 255, 0, 106 / 255]],
  [[15 / 28, 3 / 4, 20 / 28, 1], [0, 0, 0]],
  ...[-0.04, 0, 0.04].map((step, i): (typeof BAR_PARTS)[number] => [[(15 + i) / 21, 3 / 4, (16 + i) / 21, 1], [step, step, step]]),
  [[6 / 7, 3 / 4, 1, 1], [0, 0, 0]]
]

/** Seven bars at 75 % */
function row(top: number, bottom: number, colours: [number, number, number][]): typeof BAR_PARTS {
  return colours.map((rgb, i) => [[i / 7, top, (i + 1) / 7, bottom], rgb.map((v) => v * 0.75) as [number, number, number]])
}
