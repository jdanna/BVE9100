import type { EmulatorState } from './types'

/** What the recorder's monitor shows: the switcher's program, or the record tape */
export type Monitoring = 'program' | 'tape'

/** The recorder's tracks: V 0x04, A1-A4 0x08-0x40 (Deck.rec.now) */
export const VIDEO_TRACK = 0x04
export const AUDIO_TRACKS = 0x78

/** What the editor does, as far as the recorder's monitor goes */
export interface MonitorCues {
  /** tracks the recorder records now; 0 = none */
  recording: number
  /** a deck runs an edit or a preview */
  editing: boolean
  /** the editor's selected source (EmulatorState.selected) */
  source: number
  /** the crosspoint on the switcher's program bus */
  pgm: number
}

export function monitorCues(state: EmulatorState): MonitorCues {
  let recording = 0, editing = false, pgm = 0
  for (const device of state.devices) {
    if (device.kind === 'vtr' && device.port === 'A') recording = device.rec.now
    if (device.kind === 'vtr' && device.edit?.active) editing = true
    if (device.kind === 'switcher') pgm = device.pgm
  }
  return { recording, editing, source: state.selected, pgm }
}

/** After an edit or a recording, the editor sets the source and the switcher back by itself, for this long */
export const SETTLE_MS = 1500

/**
 * Where the recorder's monitor goes by itself, as in an edit suite: to the tape while the recorder records, and to PGM for
 * the rest of the work: when the editor starts an edit or a preview, when an edit ends (after its post-roll), when a
 * recording without an edit ends, and when the operator changes the source. Source and switcher changes during an edit, and
 * just after it, are the editor's own.
 */
export class AutoMonitor {
  private was: MonitorCues | null = null
  private settled = 0

  /** The editor's state at `time` (ms). Returns where the monitor goes, or null = where it is */
  next(now: MonitorCues, time: number): Monitoring | null {
    const was = this.was
    this.was = now
    if (!was) return null
    const ended = (was.editing && !now.editing) || (was.recording && !now.recording && !now.editing)
    if (ended) this.settled = time + SETTLE_MS
    if (now.recording) return was.recording ? null : 'tape'
    if (ended) return 'program'
    if (now.editing) return was.editing || was.recording ? null : 'program'
    if (time < this.settled) return null
    return now.source !== was.source || now.pgm !== was.pgm ? 'program' : null
  }
}

/**
 * While the recorder records, the tape shows what goes on it, as a VTR's output does ("E-E"): the program on the tracks it
 * records, and the tape on the others. Returns what to show of the picture and of the sound.
 */
export function monitorSources(showing: Monitoring, recording: number): { picture: Monitoring; sound: Monitoring } {
  if (showing === 'program') return { picture: 'program', sound: 'program' }
  return { picture: recording & VIDEO_TRACK ? 'program' : 'tape', sound: recording & AUDIO_TRACKS ? 'program' : 'tape' }
}
