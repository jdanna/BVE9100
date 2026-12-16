import { execFile, spawn, type ChildProcess } from 'child_process'
import { existsSync } from 'fs'
import { DECKLINK_CHANNELS, DECKLINK_COMMAND, DECKLINK_FRAME, DECKLINK_FRAME_BYTES, DECKLINK_LINE, DECKLINK_MAX_SOUND_BYTES, DECKLINK_SOUND, DECKLINK_UYVY, DECKLINK_UYVY_BYTES, decklinkHeader } from '@shared/decklink'
import type { DecklinkState } from '@shared/types'

const ANSWER_MS = 10000
const STOP_MS = 2000

interface Waiting {
  until: (kind: string) => boolean
  done: () => void
}

/**
 * The DeckLink output: runs bve-decklink (src/decklink/bve_decklink.cpp), tells it what to do and gives it the recorder's
 * picture. It runs from the first time a device is chosen until the app quits, so the card keeps its picture while the
 * emulator stops and starts. While it does not run, the devices are listed by starting it with BVE_DECKLINK_LIST set.
 * After MAXINE! Studio's (src/main/emulator.ts), which has the same in its emulator.
 */
export class DecklinkOut {
  state: DecklinkState = { driver: null, devices: [], active: null, error: null, missing: false }
  private child: ChildProcess | null = null
  private writing = false
  private listing: string[] = []
  private waiting: Waiting[] = []
  private stopping = false

  /** `env`: the environment for the program; tests set BVE_DECKLINK_DUMP in it */
  constructor(private binary: string, private onState: (state: DecklinkState) => void, private onLog: (lines: string[]) => void, private env: NodeJS.ProcessEnv = process.env) {
    this.state.missing = !existsSync(binary)
  }

  /** Lists the devices again */
  async refresh(): Promise<void> {
    if (this.state.missing) return this.set({})
    if (this.child) return this.command('decklink list', (kind) => kind === 'DEVICES' || kind === 'NODRIVER')
    const out = await new Promise<string>((done) =>
      execFile(this.binary, { env: { ...this.programEnv(), BVE_DECKLINK_LIST: '1' }, timeout: ANSWER_MS, windowsHide: true }, (err, stdout) => {
        if (err) this.set({ error: `Could not list the DeckLink devices: ${err.message}` })
        done(stdout ?? '')
      })
    )
    for (const line of out.split('\n')) this.line(line)
  }

  /** Plays on the device of this name; '' = off. Resolves when bve-decklink says it does, or why not. */
  async play(device: string): Promise<void> {
    if (this.state.missing) return this.set({})
    if (device === (this.state.active ?? '')) return
    if (!device && !this.child) return this.set({ active: null, error: null })
    this.start()
    this.set({ error: null })
    await this.command(device ? `decklink ${device}` : 'decklink off', (kind) => kind === 'ON' || kind === 'OFF' || kind === 'ERROR')
  }

  /**
   * A picture: 720x486 UYVY, or RGBA, which bve-decklink converts. `age`: µs since its moment. One is on its way at a time:
   * the others are dropped, as the program would be too far behind.
   */
  frame(picture: ArrayBufferView, age = 0): void {
    const stdin = this.child?.stdin
    const bytes = picture.byteLength
    if (!stdin || !this.state.active || this.writing || (bytes !== DECKLINK_FRAME_BYTES && bytes !== DECKLINK_UYVY_BYTES)) return
    this.writing = true
    stdin.cork()
    stdin.write(decklinkHeader(bytes === DECKLINK_UYVY_BYTES ? DECKLINK_UYVY : DECKLINK_FRAME, bytes, age))
    const flushed = stdin.write(new Uint8Array(picture.buffer, picture.byteOffset, bytes))
    stdin.uncork()
    if (flushed) this.writing = false
    else stdin.once('drain', () => (this.writing = false))
  }

  /**
   * A block of sound, 8 channels of 32-bit samples (shared/decklink.ts), whose last sample the app's loudspeakers play `lead`
   * µs from now. Each one goes at once, also while a frame is on its way: bve-decklink places it by the time it comes in.
   */
  sound(pcm: ArrayBufferView, lead = 0): void {
    const stdin = this.child?.stdin
    const bytes = pcm.byteLength
    if (!stdin || !this.state.active || !bytes || bytes > DECKLINK_MAX_SOUND_BYTES || bytes % (DECKLINK_CHANNELS * 4)) return
    stdin.cork()
    stdin.write(decklinkHeader(DECKLINK_SOUND, bytes, lead))
    stdin.write(new Uint8Array(pcm.buffer, pcm.byteOffset, bytes))
    stdin.uncork()
  }

  /** Puts the card back on its own picture and ends the program */
  async stop(): Promise<void> {
    const child = this.child
    if (!child) return
    this.stopping = true
    const ended = new Promise<void>((done) => child.once('exit', () => done()))
    child.stdin?.end()
    const timer = setTimeout(() => child.kill(), STOP_MS)
    await ended
    clearTimeout(timer)
  }

  /** Ends it at once, as the app quits */
  kill(): void {
    this.child?.kill()
  }

  private programEnv(): NodeJS.ProcessEnv {
    // The AppImage's libraries are for the app; the system's DeckLink library takes the system's (scripts/package/launcher.sh)
    if (process.platform !== 'linux' || this.env['BVE_HOST_LIBRARIES'] === undefined) return this.env
    const { LD_LIBRARY_PATH: _, ...env } = this.env
    const host = this.env['BVE_HOST_LIBRARIES']
    return host ? { ...env, LD_LIBRARY_PATH: host } : env
  }

  private start(): void {
    if (this.child) return
    const child = spawn(this.binary, [], { env: this.programEnv(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    this.child = child
    this.stopping = false
    this.writing = false
    let rest = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (text: string) => {
      const lines = (rest + text).split('\n')
      rest = lines.pop() ?? ''
      for (const line of lines) this.line(line)
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (text: string) => this.onLog(text.split('\n').map((l) => l.trimEnd()).filter(Boolean).map((l) => `DeckLink: ${l}`)))
    child.stdin.on('error', () => undefined) // it has gone: said on exit
    child.on('error', (err) => this.set({ error: `Could not start bve-decklink: ${err.message}` }))
    child.on('exit', (code, signal) => {
      if (this.child !== child) return
      this.child = null
      const clean = this.stopping || code === 0
      this.set({ active: null, ...(clean ? {} : { error: `The DeckLink output stopped (${signal ?? `exit ${code}`}).` }) })
      for (const w of this.waiting.splice(0)) w.done()
    })
  }

  private command(text: string, until: (kind: string) => boolean): Promise<void> {
    const stdin = this.child?.stdin
    if (!stdin) return Promise.resolve()
    const body = Buffer.from(text, 'utf8')
    return new Promise<void>((done) => {
      const timer = setTimeout(() => finish(), ANSWER_MS)
      const finish = (): void => {
        clearTimeout(timer)
        this.waiting = this.waiting.filter((w) => w !== entry)
        done()
      }
      const entry: Waiting = { until, done: finish }
      this.waiting.push(entry)
      stdin.write(decklinkHeader(DECKLINK_COMMAND, body.length))
      stdin.write(body)
    })
  }

  private line(raw: string): void {
    const line = raw.trimEnd() // Windows ends lines with \r\n
    if (!line) return
    const match = DECKLINK_LINE.exec(line)
    if (!match) return this.onLog([line])
    const [, kind, value = ''] = match
    if (kind === 'DEVICE') return void this.listing.push(value)
    if (kind === 'DEVICES') {
      this.set({ driver: true, devices: this.listing })
      this.listing = []
    } else if (kind === 'NODRIVER') {
      this.set({ driver: false, devices: [] })
      this.listing = []
    } else if (kind === 'ON') {
      this.set({ active: value, error: null })
      this.onLog([`DeckLink: playing on ${value}, NTSC 525i59.94. It plays what the recorder's monitor shows.`])
    } else if (kind === 'OFF') {
      if (this.state.active) this.onLog(['DeckLink: off'])
      this.set({ active: null })
    } else if (kind === 'ERROR') {
      this.set({ active: null, error: value })
      this.onLog([`DeckLink: ${value}`])
    }
    for (const w of this.waiting.filter((w) => w.until(kind))) w.done()
  }

  private set(change: Partial<DecklinkState>): void {
    this.state = { ...this.state, ...change }
    this.onState(this.state)
  }
}
