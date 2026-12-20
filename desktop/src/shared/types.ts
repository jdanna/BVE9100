import type { PanelMap } from './speedEditor'
import type { Fit, Picture } from './frame'

export type Section = 'players' | 'recorder' | 'switcher' | 'mixer' | 'display' | 'keyboard' | 'log'
export type KeyboardKind = 'full' | 'mini' | 'bbc'

/** The Speed Editor as the computer sees it: plugged in and open, or why it did not open */
export interface PanelState {
  present: boolean
  error: string
}

export interface Settings {
  sections: Record<Section, boolean>
  keyboard: KeyboardKind
  /** what is loaded on each deck, by port */
  tapes: Record<string, Tape>
  mixer: MixerSettings
  /** what the third player's monitor shows: P3, or the MAXINE! on AX1 */
  third: 'P3' | 'AX1'
  /** the viewers, all in a grid or only one; out: in a window of their own */
  /** single: one viewer (showing); pair: 1x2, the editor's source beside the recorder; neither: all of them, 2x2 */
  /** pairSource: the source monitor of the 1x2 layout; 'auto' or none: the source selected on the editor */
  viewers: { out: boolean; single: boolean; pair?: boolean; pairSource?: Viewer | 'auto'; showing: Viewer; controls?: boolean }
  decklink: DecklinkSettings
  /** loading a video names its player's reel on the editor after the file */
  autoReels: boolean
  /** by deck (B, C, D): its files fill the 4:3 frame and lose their sides; otherwise they are letterboxed */
  centerCut: Record<string, boolean>
  /** px of the column beside the editor's display, set with the divider; null: what the display and keyboard leave at
   *  their largest */
  sideWidth: number | null
  /** what the Speed Editor's keys do (shared/speedEditor.ts); none: DEFAULT_PANEL_MAP */
  speedEditor?: PanelMap
}

export interface DecklinkSettings {
  /** the device's name; '' = off */
  device: string
}

/** The DeckLink output, as bve-decklink reports it */
export interface DecklinkState {
  /** Desktop Video is installed; null = not known yet */
  driver: boolean | null
  devices: string[]
  /** the device that plays */
  active: string | null
  error: string | null
  /** bve-decklink is not there */
  missing: boolean
}

/** A file of the floppy folder that is on the emulated floppy */
export interface FloppyEntry {
  /** in the folder */
  name: string
  /** on the floppy, as the editor lists it: "SHOW1.EDL" */
  dos: string
  size: number
  /** ms since 1970 */
  modified: number
  /** 'BVE' (the editor's own format), 'CMX', 'Setup' or '' */
  kind: string
  /** the editor's delete mark: the letter it gave the file, or null */
  deleted: string | null
  /** new or changed in the folder since the floppy went in: on the floppy after Refresh */
  change: 'new' | 'changed' | null
}

/** A folder of the computer as the floppy in the editor's drive B (src/main/floppy.ts) */
export interface FloppyState {
  /** null: none chosen yet */
  folder: string | null
  /** the folder is the floppy in drive B; it goes in again when the emulator has started */
  inserted: boolean
  /** in the emulator's drive now */
  inDrive: boolean
  files: FloppyEntry[]
  /** files of the folder that are not on the floppy, and why */
  left: { name: string; why: string }[]
  /** bytes free on the floppy */
  free: number
  /** the folder has changed on the computer since the floppy went in */
  stale: boolean
  /** what happened last, e.g. what the editor saved */
  note: string
  error: string | null
}

export type Viewer = 'R' | 'P1' | 'P2' | 'P3'

/** The audio mixer's own controls, for its channels A1-A4. Sent to the emulator's mixer, which logs them with each recording. */
export interface Levels {
  /** dB; -90 = off */
  fader: number[]
  mute: boolean[]
  /** by deck port, the deck's tracks on the mixer's inputs A1-A4, as a routing word (src/shared/mix.ts) */
  patch: Record<string, string>
}

export interface MixerSettings extends Levels {
  /** loudspeaker volume, 0-1; not recorded */
  monitor: number
  /** the gang switches of A1/A2 and A3/A4: a ganged pair moves and mutes together. Only the panel uses them. */
  gang?: boolean[]
}

/** A media file used as a deck's tape */
export interface Tape {
  /** finds the file again (Platform.openMedia): its path on the desktop */
  key: string
  name: string
  /** tape frame of the file's first picture */
  start: number
  /** audio tracks in the file, if known */
  tracks?: number
  /** how its picture fills the frame (shared/frame.ts), chosen when it was loaded; letterbox when left out */
  fit?: Fit
}

/** An opened media file */
export interface Media {
  key: string
  name: string
  url: string
  /** audio tracks (channels) in the file, if known */
  tracks?: number
  /** use a preview copy: a browser plays only the first of several audio streams, and may mix more than two channels */
  copyFirst?: boolean
  /** its picture, if it has one and it is known */
  picture?: Picture
}

/** external: an emulator this app did not start (npm start, say), which it shows but does not stop */
export type EmulatorPhase = 'stopped' | 'starting' | 'running' | 'external' | 'stopping'

export interface Deck {
  port: string
  kind: 'vtr'
  label: string
  mode: string
  tc: string
  /** its tape has drop-frame timecode (src/shared/timecode.ts); missing from older emulators */
  df?: boolean
  /** tape position in frames, with the fraction */
  frame: number
  /** 1 = play speed */
  speed: number
  tape: boolean
  /** active: the editor is running an edit or preview with it */
  edit?: { active: boolean }
  /** last recording; now: tracks recording at this moment (V 0x04, A1-A4 0x08-0x40), 0 = none */
  rec: { n: number; from: number; to: number; tracks: number; manual: boolean; now: number }
}

export interface Switcher {
  port: string
  kind: 'switcher'
  label: string
  pgm: number
  pst: number
  transition: 'cut' | 'mix' | 'wipe'
  rate: number
  in_transition: boolean
  progress: number
  take: { n: number; type: 'cut' | 'mix' | 'wipe'; from: number; to: number; frames: number }
  /** the key over the program, with the crosspoint it takes its fill from, and the level of the whole picture (0 = black) */
  keyer?: { src: number; key: Ramp; level: Ramp }
  /** the downstream key, KEY ON on the panel: the live MAXINE! over the program, after the switcher */
  dsk?: boolean
}

/** Going from `now` to `to`; a full change takes `frames`. 0 = there */
export interface Ramp {
  now: number
  to: number
  frames: number
}

/** What the mixer's channels A1-A4 take: a crosspoint each (0 = nothing), and which of its tracks as a routing word */
export interface AudioBus {
  src: number[]
  route: string
}

export interface Mixer extends Levels {
  port: string
  kind: 'mixer'
  label: string
  pgm: AudioBus
  /** where a crossfade goes; as pgm otherwise */
  to: AudioBus
  in_transition: boolean
  progress: number
}

export type Device = Deck | Switcher | Mixer

export interface EmulatorState {
  phase: EmulatorPhase
  port: number
  /** past the fast-forward boot, running in real time */
  ready: boolean
  /** source selected on the editor, by the lamps of its source keys: 1 R, 2-7 P1-P6, 8 AUX1, 9 AUX2, 10 BLACK; 0 none */
  selected: number
  /** the editor's monitor keys A1-A4 that are lit, bits 0-3: the channels on the loudspeakers; -1: none sent yet */
  monitor: number
  /** the editor's FRAME CONTROL MODE (INIT MENU 1); null: not known */
  dropFrame: boolean | null
  /** Date.now() when the devices were read */
  at: number
  devices: Device[]
  /** what the platform says of the emulator beside its phase, e.g. how far the web version's boot is; none on the desktop */
  note?: string
}

/** One recording from the emulator's as-run log (GET /edits, src/edit_log.h). Positions are tape frames of the recorder. */
export interface Recording {
  id: number
  port: string
  in: number
  /** null while still recording */
  out: number | null
  /** recording from the in point: V 0x04, A1-A4 0x08-0x40 */
  tracks: number
  /** tracks joining later (split edits) */
  track_changes: { at: number; tracks: number }[]
  manual: boolean
  /** crosspoint on program at the in point, before the takes */
  pgm: number
  takes: { at: number; type: 'cut' | 'mix' | 'wipe'; from: number; to: number; frames: number }[]
  /** the switcher's key and fades, if there were any: at the in point, then each change */
  keyer?: { src: number; key: number; level: number; moves: { at: number; what: 'key' | 'level'; src: number; from: number; to: number; frames: number }[] }
  /** src and route: at the in point, before the takes; levels: first at the in point, then each change */
  audio?: AudioBus & { takes: ({ at: number; frames: number } & AudioBus)[]; levels: ({ at: number } & Levels)[] }
  /** deck `port` is at `frame`, moving at `speed`, when the tape is at `at`; edit: rolled by the editor for this edit */
  decks: { port: string; at: number; frame: number; speed: number; edit: boolean }[]
}

/** A recording with what was loaded on the decks when it was made, so that it does not need the emulator any more */
export interface TapedRecording extends Recording {
  media: Record<string, Tape>
  /** the live key over the program, captured while recording */
  key?: RecordedKey
}

/** off; waiting: no picture from the MAXINE! yet; unknown: what answers is not a version this app knows */
export type KeyState = 'off' | 'waiting' | 'live' | 'unknown'

export interface RecordedKey {
  media: Tape
  /** frame `frame` of the file is at `at` on the tape, and it plays on from there */
  lines: { at: number; frame: number }[]
  /** from `at` on, the key is over the program or not */
  on: { at: number; on: boolean }[]
}

export interface KeyCapture {
  path: string
  /** when some of the file's frames were made, ms by this computer's clock */
  marks: [frame: number, at: number][]
}

/** The record tape: black with timecode from `start`, `frames` long, and the recordings made on it, oldest first */
export interface RecordTape {
  start: number
  frames: number
  /** it was blacked with drop-frame timecode, and positions are frames of that */
  df?: boolean
  /** that was chosen when it was blacked; otherwise an empty tape goes by the editor's setting */
  chosen?: boolean
  recordings: TapedRecording[]
  /** taken off again, latest last; a new recording forgets them */
  undone: TapedRecording[]
}

/** A saved project */
export interface Project {
  app: 'bve9100'
  version: 1
  tape: RecordTape
  /** the decks' tapes and the mixer, as they were */
  tapes: Record<string, Tape>
  mixer: MixerSettings
}

/** The tape in use, kept between runs whether or not it was saved as a project */
export interface TapeState {
  tape: RecordTape
  /** project file it was opened from or saved to */
  file: string | null
  /** changed since */
  unsaved: boolean
  /** last recording taken from the emulator's log */
  seen: { session: string; id: number }
}

export interface ExportOptions {
  /** ProRes 422 HQ with four separate audio tracks, or H.264 with the stereo mix */
  format: 'prores' | 'h264'
  /** the part with recordings on it, or the tape from end to end */
  range: 'recorded' | 'tape'
}

export type TapeCommand = 'export' | 'black' | 'open' | 'save' | 'saveAs' | 'undo' | 'redo'

export interface EditLog {
  /** changes when the emulator restarts, and the ids with it */
  session: string
  recordings: Recording[]
}

/**
 * Everything the interface needs from what it runs on. The desktop app implements it with Electron (src/preload); the
 * web version implements it in the page (src/web/platform.ts). The interface itself uses only this, through
 * src/renderer/src/platform.ts.
 */
export interface Platform {
  /** room to leave for window buttons drawn over the top bar, in pixels */
  titleInset: number
  /** the File and Tape commands are in a menu bar of the platform's own (the desktop); false: the top bar has a menu for them */
  menuBar: boolean
  /** address of the emulator's own page (display and keyboard) */
  editorUrl(state: EmulatorState): string
  edits(): Promise<EditLog>
  loadSettings(): Promise<Settings>
  saveSettings(settings: Settings): void
  state(): Promise<EmulatorState>
  start(): Promise<void>
  stop(): Promise<void>
  /** asks first, then wipes the memory and the EEPROM and starts again; false if the user said no */
  reset(): Promise<boolean>
  device(port: string, command: string): Promise<void>
  /** presses a key of the editor, by its wire code (hex) */
  key(code: string): Promise<void>
  /** turns the search dial of the editor's keyboard by `counts` (120 to a turn of the on-screen dial) */
  dial(counts: number): Promise<void>
  /** asks for a media file; null if cancelled */
  pickMedia(): Promise<Media | null>
  /** a file dropped on the page */
  dropMedia(file: File): Promise<Media>
  /** a file used before */
  openMedia(key: string): Promise<Media>
  /** makes a copy the browser can play, for formats it cannot (ProRes, say); returns its address */
  makePreview(key: string, progress: (fraction: number) => void): Promise<string>
  /** a recorded key as a picture the browser can play: the fill above the key */
  makeKeyPreview(key: string): Promise<string>
  /** address of the live key's stream, as MAXINE! Studio sends it; '': the platform has no live key (the web version) */
  keyStream: string
  connectKey(on: boolean): void
  onKeyState(listener: (state: KeyState) => void): () => void
  /** captures the live key from `since` (ms) on, while the recorder records */
  beginKey(since: number): void
  /** null when there was none; `keep` false throws it away */
  endKey(keep: boolean): Promise<KeyCapture | null>
  onState(listener: (state: EmulatorState) => void): () => void
  onLog(listener: (lines: string[]) => void): () => void
  /** the tape in use when the app was last open; null the first time */
  loadTape(): Promise<TapeState | null>
  keepTape(state: TapeState): void
  /** asks for a project file; null if cancelled */
  openProject(): Promise<{ file: string; project: Project } | null>
  /** `file` null: asks where. Returns where it went, null if cancelled */
  saveProject(project: Project, file: string | null): Promise<string | null>
  /** asks where, and makes a file of the tape; null if cancelled. A platform that cannot export leaves it out */
  exportTape?(tape: RecordTape, options: ExportOptions, progress: (fraction: number) => void): Promise<string | null>
  cancelExport(): void
  /** shows a file made by exportTape */
  showFile(file: string): void
  onTapeCommand(listener: (command: TapeCommand) => void): () => void
  onToggle(listener: (what: Section | 'layout' | 'viewers') => void): () => void
  /** the viewers' own window was closed by hand */
  onViewersClosed(listener: () => void): () => void
  /** a folder of the computer as the editor's floppy; a platform without one leaves it out */
  floppy?: {
    state(): Promise<FloppyState>
    onState(listener: (state: FloppyState) => void): () => void
    /** a folder dialog; the folder chosen goes in the drive */
    pick(): Promise<void>
    /** puts the folder in the drive again, with what changed on the computer */
    insert(): Promise<void>
    eject(): Promise<void>
    /** opens the folder in the file manager */
    reveal(): void
  }
  /** The Speed Editor, through the computer's own HID library (src/main/panel.ts). A platform without it leaves it out, and the
   *  interface uses WebHID. Reports have their ID first. */
  panel?: {
    state(): Promise<PanelState>
    onState(listener: (state: PanelState) => void): () => void
    onReport(listener: (report: number[]) => void): () => void
    setFeature(report: number[]): Promise<void>
    getFeature(id: number, length: number): Promise<number[]>
    write(report: number[]): Promise<void>
  }
  /** the DeckLink output; a platform without one leaves it out */
  decklink?: {
    state(): Promise<DecklinkState>
    onState(listener: (state: DecklinkState) => void): () => void
    /** lists the devices again */
    refresh(): Promise<void>
    /** '' = off */
    play(device: string): Promise<void>
    /** a picture: 720x486 RGBA, or UYVY as the card plays it (shared/decklink.ts); `age`: µs since its moment */
    frame(picture: Uint8ClampedArray | Uint8Array, age: number): void
    /** a block of sound: 48 kHz, 8 channels, 32-bit, interleaved (shared/decklink.ts); `lead`: µs until it is heard */
    sound(pcm: Int32Array, lead: number): void
  }
}
