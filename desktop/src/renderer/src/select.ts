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
