import type { EmulatorState } from '@shared/types'
import { platform } from './platform'

/** The editor's source keys (MONITOR SELECT): what their lamps count as, and their wire codes */
const SOURCES = { R: [1, 'f0'], P1: [2, 'f1'], P2: [3, 'f2'], P3: [4, 'f3'], AX1: [8, 'f7'] } as const
export type Source = keyof typeof SOURCES

export const isSelected = (state: EmulatorState, source: Source): boolean => state.ready && state.selected === SOURCES[source][0]

/** Selects a source on the editor, as its key does, so that the transport keys and MARK IN / OUT are for it */
export function select(state: EmulatorState, source: Source): void {
  const busy = state.devices.some((d) => d.kind === 'vtr' && (d.rec.now > 0 || d.edit?.active)) // the key would cut the switcher in the middle of it
  if (state.ready && !busy && !isSelected(state, source)) platform.key(SOURCES[source][1]).catch(() => undefined)
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

/**
 * The reel for a file: the first 6 letters and digits of its name, without the extension, in capitals. The REEL entry
 * takes 6 characters. A capital letter's wire code types the letter there; a small letter's code is a function key (a
 * is P1), and so are most other characters (a space is ALL STOP), so only letters and digits go in.
 */
export const reelFor = (name: string): string => reelText(name.replace(/\.[^.]*$/, ''))
/** What the REEL entry can take of some text: its letters and digits, in capitals, at most 6 */
export const reelText = (text: string): string => text.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)

/**
 * Gives a source a reel (from reelFor or reelText), as REEL ASIGN does on the editor: its source key, REEL, the
 * characters, ENTER, RET, then the source key that was selected before. Not while a deck records or edits.
 */
export async function nameReel(state: EmulatorState, source: Source, reel: string): Promise<void> {
  const busy = state.devices.some((d) => d.kind === 'vtr' && (d.rec.now > 0 || d.edit?.active))
  if (!reel || !state.ready || busy) return
  const before = state.selected
  const codes = [SOURCES[source][1], '80 03', ...[...reel].map((c) => c.charCodeAt(0).toString(16)), '0a', '0d']
  if (before >= 1 && before <= 10 && before !== SOURCES[source][0]) codes.push(`f${(before - 1).toString(16)}`)
  for (const code of codes) {
    await platform.key(code)
    await pause(80) // one key at a time, as a hand types them
  }
}
