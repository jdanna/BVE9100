import { useSyncExternalStore } from 'react'
import { placeKey, type KeySwitch } from '@shared/key'
import { LIVE_CROSSPOINT } from '@shared/mix'
import { newTape, relabel, TapeMap } from '@shared/tape'
import { FPS } from '@shared/timecode'
import type { Deck, EditLog, EmulatorState, Project, RecordTape, Tape, TapedRecording, TapeState } from '@shared/types'
import { liveKey } from './liveKey'
import { platform } from './platform'

const RECORDER = 'A'
const KEY_EARLY = 300 // ms captured before the in point
const GIVE_UP = 10_000
const TELL_AGAIN = 500 // ms between tries to give the deck the tape's timecode
const LOOK_AGAIN = 1000 // ms between readings of a recording being made, in case the emulator stops before it ends

/** A recording being made, as the MAXINE!'s picture is captured along with it */
interface Along {
  n: number
  from: number
  /** tape position less clock, in frames, by each reading of the deck */
  offsets: number[]
}

/**
 * The tape in the recorder. Only the emulator's as-run log puts anything on it: what the record deck recorded, as it was
 * recorded, with the media that was on the decks at that moment.
 */
class RecordTapeStore {
  state: TapeState = { tape: newTape(), file: null, unsaved: false, seen: { session: '', id: 0 } }
  map = new TapeMap([])
  private listeners = new Set<() => void>()
  private loading: Promise<void>
  private loaded = false
  private open: TapedRecording | null = null // being made now
  private mark = ''
  private reading = false
  private readAt = 0
  private lastFrame = 0
  private along: Along | null = null
  private alongAt = 0
  private toldAt = 0

  constructor() {
    this.loading = platform.loadTape().then((saved) => {
      if (saved) this.set(saved, false)
      this.loaded = true
    })
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  snapshot = (): TapeState => this.state

  /** Called with every reading of the decks; looks in the log when the recorder has something new */
  follow(state: EmulatorState, tapes: Record<string, Tape>): void {
    const deck = state.devices.find((d): d is Deck => d.kind === 'vtr' && d.port === RECORDER)
    if (!deck || !state.ready || (state.phase !== 'running' && state.phase !== 'external')) {
      this.mark = ''
      // the emulator was stopped in the middle of a recording: that much is on the tape
      if (this.open && state.phase !== 'starting') {
        const cut = { ...this.open, out: Math.max(this.open.in, Math.floor(this.lastFrame)) }
        this.open = null
        this.set({ seen: { ...this.state.seen, id: cut.id } })
        void this.withKey(cut).then((taped) => this.add([taped]))
      }
      return
    }
    if (!deck.rec.now) this.timecode(deck, state.dropFrame)
    if (deck.rec.now) {
      this.lastFrame = deck.frame
      if (this.along?.n !== deck.rec.n) {
        this.along = { n: deck.rec.n, from: Math.round(deck.rec.from), offsets: [] }
        platform.beginKey(state.at - ((deck.frame - deck.rec.from) / FPS) * 1000 - KEY_EARLY)
      }
      this.along.offsets.push(deck.frame - (state.at / 1000) * FPS)
      this.alongAt = Date.now()
    } else if (this.along && !this.reading && Date.now() - this.alongAt > GIVE_UP) {
      this.along = null // it never came into the log
      void platform.endKey(false)
    }
    const mark = `${deck.rec.n} ${deck.rec.to} ${deck.rec.now > 0}`
    if (this.reading || (mark === this.mark && !(deck.rec.now && Date.now() - this.readAt > LOOK_AGAIN))) return
    this.reading = true
    this.readAt = Date.now()
    this.loading
      .then(() => platform.edits())
      .then(async (log) => {
        await this.take(log, tapes)
        this.mark = mark
      })
      .catch(() => undefined) // asked again with the next reading
      .finally(() => (this.reading = false))
  }

  /** The first tape has the timecode the editor is set to. One with recordings, or blacked by hand, keeps its own, and the deck goes by that. */
  private timecode(deck: Deck, editorDrop: boolean | null): void {
    const { tape } = this.state
    if (deck.df === undefined || editorDrop === null || !this.loaded) return
    if (!tape.chosen && !tape.recordings.length && !tape.undone.length && editorDrop !== !!tape.df) this.set({ tape: relabel(tape, editorDrop) })
    const df = !!this.state.tape.df
    if (deck.df === df || deck.edit?.active || Date.now() - this.toldAt < TELL_AGAIN) return
    this.toldAt = Date.now()
    platform.device(RECORDER, `df ${Number(df)}`).catch(() => undefined)
  }

  private async take(log: EditLog, tapes: Record<string, Tape>): Promise<void> {
    let { seen } = this.state
    const latest = Math.max(0, ...log.recordings.filter((r) => r.out !== null).map((r) => r.id))
    // recordings an emulator made before this app was there are not on this tape
    if (seen.session !== log.session) seen = { session: log.session, id: latest }
    const ended: TapedRecording[] = []
    for (const r of log.recordings) {
      if (r.id <= seen.id || r.port !== RECORDER) continue
      const taped = { ...r, media: this.open?.id === r.id ? this.open.media : tapes }
      if (r.out === null) this.open = taped
      else {
        if (this.open?.id === r.id) this.open = null
        ended.push(await this.withKey(taped))
      }
    }
    if (latest > seen.id) seen = { ...seen, id: latest }
    if (seen !== this.state.seen) this.set({ seen })
    this.add(ended)
  }

  /** The recording with the MAXINE!'s picture, if that was on program or keyed over it */
  private async withKey(r: TapedRecording): Promise<TapedRecording> {
    const { along } = this
    if (along?.from !== r.in || r.out === null || !along.offsets.length) return r
    this.along = null
    const offset = along.offsets.reduce((a, b) => a + b, 0) / along.offsets.length
    const tapeAt = (ms: number): number => (ms / 1000) * FPS + offset
    const before = (end: number): KeySwitch[] => liveKey.switches.filter(([ms]) => tapeAt(ms) <= end)
    const switches = [...before(r.in).slice(-1), ...before(r.out).slice(before(r.in).length)]
    const used = switches.some(([, on]) => on) || [r.keyer?.src, ...(r.keyer?.moves ?? []).map((m) => m.src), r.pgm, ...r.takes.flatMap((k) => [k.from, k.to])].includes(LIVE_CROSSPOINT)
    const capture = await platform.endKey(used)
    if (!capture) return r
    const media = { key: capture.path, name: 'MAXINE! key', start: 0 }
    platform.makeKeyPreview(capture.path).catch(() => undefined) // ready for playback
    return { ...r, key: placeKey(capture, media, switches, tapeAt) }
  }

  private add(recordings: TapedRecording[]): void {
    const real = recordings.filter((r) => r.out !== null && r.out > r.in)
    if (real.length) this.change((tape) => ({ ...tape, recordings: [...tape.recordings, ...real], undone: [] }))
  }

  undo(): void {
    this.change((tape) => (tape.recordings.length ? { ...tape, recordings: tape.recordings.slice(0, -1), undone: [...tape.undone, tape.recordings.at(-1)!] } : tape))
  }
  redo(): void {
    this.change((tape) => (tape.undone.length ? { ...tape, recordings: [...tape.recordings, tape.undone.at(-1)!], undone: tape.undone.slice(0, -1) } : tape))
  }
  /** A new tape in the recorder: black and timecode, nothing else */
  black(start: number, frames: number, df: boolean): void {
    this.set({ tape: newTape({ start, frames, df, chosen: true }), file: null, unsaved: false })
  }
  opened(file: string, project: Project): void {
    this.set({ tape: project.tape, file, unsaved: false })
  }
  saved(file: string, tape: RecordTape): void {
    this.set({ file, unsaved: this.state.tape !== tape })
  }

  private change(to: (tape: RecordTape) => RecordTape): void {
    const tape = to(this.state.tape)
    if (tape !== this.state.tape) this.set({ tape, unsaved: true })
  }
  private set(change: Partial<TapeState>, keep = true): void {
    const before = this.state.tape
    this.state = { ...this.state, ...change }
    if (this.state.tape !== before) this.map = new TapeMap(this.state.tape.recordings)
    if (keep) platform.keepTape(this.state)
    this.listeners.forEach((listener) => listener())
  }
}

export const recordTape = new RecordTapeStore()
export const useRecordTape = (): TapeState => useSyncExternalStore(recordTape.subscribe, recordTape.snapshot)
