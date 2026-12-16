import {
  authResponse, DEFAULT_PANEL_MAP, DIAL_FN, keyChanges, panelKey, panelLamps, WHEEL_DEAD_ZERO, WHEEL_POSITION,
  type EditorLamps, type PanelMap
} from '@shared/speedEditor'
import { platform } from './platform'

// The Speed Editor (shared/speedEditor.ts), in the desktop app: its main process reaches it through hidapi (Platform.panel,
// src/main/panel.ts), and this speaks its protocol. The web version has none: WebHID reads the login report with the
// wrong length (src/main/panel.ts). Its keys press the editor's keys as the map says. Its wheel turns the editor's search
// dial: in SHTL its position from the centre is the speed, in JOG and DMC its movement is counted.

/** The panel's reports, with their ID first */
type Port = NonNullable<typeof platform.panel>

/** dial counts for SHTL at full speed, as the keyboard page has it (SHTL_FULL) */
const SHUTTLE_FULL = 60
/** wheel units from the centre to full speed in SHTL */
const SHUTTLE_RANGE = 4096
/** wheel units in a turn (mode 1), and the dial counts a turn gives in JOG and DMC: a frame a count in JOG */
const UNITS_PER_TURN = 16384
const COUNTS_PER_TURN = 60
/** past this, the wheel's position starts again from 0, before it can reach the end of its range */
const RESTART_AT = 2048

export interface SpeedEditorState {
  /** the panel is open and answers */
  connected: boolean
  error: string
}

export type PanelEvent = { type: 'down' | 'up'; id: string }

class SpeedEditor {
  state: SpeedEditorState = { connected: false, error: '' }
  private port: Port | null = null
  private map: PanelMap = DEFAULT_PANEL_MAP
  private lamps: EditorLamps | null = null
  /** 0 SHTL, 1 JOG, 2 DMC: the editor's, or that of the last SHTL / JOG / DMC key */
  private dialMode = 1
  /** the map panel is open: the keys only show which they are */
  private mapping = false
  private held = new Set<number>()
  private wheel = { last: 0, old: null as number | null, frac: 0, shuttle: 0 }
  private pending = 0
  private sending = false
  private renew: ReturnType<typeof setTimeout> | null = null
  private lit = ''
  private stateListeners = new Set<(state: SpeedEditorState) => void>()
  private keyListeners = new Set<(event: PanelEvent) => void>()
  private lampListeners = new Set<(lamps: { keys: number; wheel: number }) => void>()
  /** the panel's lamps as last set */
  panelLit = { keys: 0, wheel: 0 }
  private started = false
  /** the desktop: logs in again, a while after the panel stopped answering */
  private again: (() => void) | null = null

  /** Uses the panel when the main process has it open: now, and when one is plugged in */
  start(): void {
    if (this.started) return
    this.started = true
    const panel = platform.panel
    if (!panel) return
    panel.onReport((report) => this.report(report))
    const plugged = (state: { present: boolean; error: string }): void => {
      if (state.present && !this.port) void this.begin(panel)
      else if (!state.present) {
        if (this.port) this.lost('')
        if (state.error) this.set({ error: state.error })
      }
    }
    panel.onState(plugged)
    this.again = () => panel.state().then(plugged).catch(() => undefined)
    void this.again()
  }

  onState(listener: (state: SpeedEditorState) => void): () => void {
    this.stateListeners.add(listener)
    listener(this.state)
    return () => void this.stateListeners.delete(listener)
  }

  /** The panel's keys as they go down and up, for the map */
  onKey(listener: (event: PanelEvent) => void): () => void {
    this.keyListeners.add(listener)
    return () => void this.keyListeners.delete(listener)
  }

  /** The panel's lamps as they change, for the map's picture */
  onLamps(listener: (lamps: { keys: number; wheel: number }) => void): () => void {
    this.lampListeners.add(listener)
    listener(this.panelLit)
    return () => void this.lampListeners.delete(listener)
  }

  setMap(map: PanelMap): void {
    this.map = map
    void this.light()
  }

  setMapping(on: boolean): void {
    this.mapping = on
  }

  /** The editor's key lamps, from its keyboard page */
  setLamps(lamps: EditorLamps): void {
    this.lamps = lamps
    if (lamps.dial < 3) this.setDial(lamps.dial)
    void this.light()
  }

  private set(change: Partial<SpeedEditorState>): void {
    this.state = { ...this.state, ...change }
    this.stateListeners.forEach((l) => l(this.state))
  }

  /** Logs in, and sets the wheel and the lamps */
  private async begin(port: Port): Promise<void> {
    this.port = port
    try {
      await this.login()
      this.lit = ''
      await this.setWheel()
      await this.light()
      this.set({ connected: true, error: '' })
    } catch (err) {
      this.lost(`The Speed Editor did not answer: ${(err as Error).message}`)
    }
  }

  private lost(error: string): void {
    if (this.renew) clearTimeout(this.renew)
    this.renew = null
    this.port = null
    if (error && this.again) setTimeout(this.again, 3000)
    this.held.clear()
    this.setMapping(this.mapping)
    this.set({ connected: false, error })
  }

  /** The panel's challenge and our answer. It asks again after the time it gives. */
  private async login(): Promise<void> {
    const port = this.port!
    const ask = async (): Promise<number[]> => (await port.getFeature(6, 10)).slice(1)
    const send = (data: number[]): Promise<void> => port.setFeature([6, ...data, ...Array(9 - data.length).fill(0)])
    await send([0])
    const challenge = await ask()
    if (challenge[0] !== 0) throw new Error('no challenge')
    await send([1])
    if ((await ask())[0] !== 2) throw new Error('no answer to our challenge')
    const answer = authResponse(new DataView(new Uint8Array(challenge.slice(1, 9)).buffer).getBigUint64(0, true))
    const out = new DataView(new ArrayBuffer(8))
    out.setBigUint64(0, answer, true)
    await send([3, ...new Uint8Array(out.buffer)])
    const status = await ask()
    if (status[0] !== 4) throw new Error('it did not take our answer')
    const seconds = status[1] | (status[2] << 8)
    if (this.renew) clearTimeout(this.renew)
    this.renew = setTimeout(() => this.login().catch((err) => this.lost(`The Speed Editor stopped answering: ${err.message}`)), Math.max(60, seconds - 30) * 1000)
  }

  /** A report with its ID first */
  private report(report: number[]): void {
    if (!this.port) return
    const data = new DataView(new Uint8Array(report).buffer)
    if (report[0] === 3 && report.length >= 6) this.turned(data.getInt32(2, true))
    else if (report[0] === 4) {
      const codes: number[] = []
      for (let i = 1; i + 1 < report.length; i += 2) codes.push(data.getUint16(i, true))
      const { down, up } = keyChanges(this.held, codes)
      down.forEach((c) => this.down(c))
      up.forEach((c) => this.up(c))
    }
  }

  private tell(type: PanelEvent['type'], code: number): void {
    const key = panelKey(code)
    if (key) this.keyListeners.forEach((l) => l({ type, id: key.id }))
  }

  private down(code: number): void {
    this.held.add(code)
    this.tell('down', code)
    const key = this.map[panelKey(code)?.id ?? '']
    if (!this.mapping && key) this.press(key.code, key.fn)
  }

  private up(code: number): void {
    this.held.delete(code)
    this.tell('up', code)
  }

  private press(code: string, fn: string): void {
    platform.key(code).catch(() => undefined)
    const mode = DIAL_FN.indexOf(fn)
    if (mode >= 0) this.setDial(mode)
  }

  private setDial(mode: number): void {
    if (mode === this.dialMode) return
    this.dialMode = mode
    void this.setWheel()
    void this.light()
  }

  /** The wheel's mode for the dial's: its position from here on */
  private async setWheel(): Promise<void> {
    this.wheel = { last: 0, old: null, frac: 0, shuttle: 0 }
    await this.port?.write([3, this.dialMode === 0 ? WHEEL_DEAD_ZERO : WHEEL_POSITION, 0, 0, 0, 0, 255]).catch(() => undefined)
  }

  private turned(value: number): void {
    if (this.mapping) return
    const w = this.wheel
    if (this.dialMode === 0) {
      const to = Math.max(-SHUTTLE_FULL, Math.min(SHUTTLE_FULL, Math.round((value * SHUTTLE_FULL) / SHUTTLE_RANGE)))
      this.dial(to - w.shuttle)
      w.shuttle = to
      return
    }
    // Reports sent before the wheel started from 0 again still count from where it was
    let moved: number
    if (w.old !== null && Math.abs(value - w.old) < Math.abs(value)) {
      moved = value - w.old
      w.old = value
    } else {
      w.old = null
      moved = value - w.last
      w.last = value
    }
    w.frac += (moved * COUNTS_PER_TURN) / UNITS_PER_TURN
    const counts = Math.trunc(w.frac)
    w.frac -= counts
    this.dial(counts)
    if (Math.abs(w.last) > RESTART_AT && w.old === null) {
      w.old = w.last
      w.last = 0
      void this.port?.write([3, WHEEL_POSITION, 0, 0, 0, 0, 255]).catch(() => undefined)
    }
  }

  /** Counts go to the emulator one request at a time; those that come meanwhile go together in the next */
  private dial(counts: number): void {
    if (!counts) return
    this.pending += counts
    if (this.sending) return
    this.sending = true
    const go = (): void => {
      const n = this.pending
      this.pending = 0
      platform.dial(n).catch(() => undefined).finally(() => {
        if (this.pending) go()
        else this.sending = false
      })
    }
    go()
  }

  /** The panel's lamps: those of the keys whose function is lit on the editor, and the wheel's mode */
  private async light(): Promise<void> {
    if (!this.port) return
    const { keys, wheel } = panelLamps(this.map, { src: this.lamps?.src ?? 0, dial: this.dialMode })
    const now = `${keys}/${wheel}`
    if (now === this.lit) return
    this.lit = now
    this.panelLit = { keys, wheel }
    this.lampListeners.forEach((l) => l(this.panelLit))
    await this.port.write([2, keys & 0xff, (keys >> 8) & 0xff, (keys >> 16) & 0xff, (keys >>> 24) & 0xff]).catch(() => undefined)
    await this.port.write([4, wheel]).catch(() => undefined)
  }
}

export const speedEditor = new SpeedEditor()
