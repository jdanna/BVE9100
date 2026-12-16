import type { Device, EditLog, EmulatorPhase, EmulatorState } from '@shared/types'
import { wipeMachine } from './store'

// The emulator in the browser: web/worker.js runs the WebAssembly build and answers the emulator API by messages. This
// side does what src/main/emulator.ts does on the desktop: it starts and stops the worker and reads the decks 30 times a
// second.

const POLL_MS = 33 // the players follow the decks

interface Status {
  realtime: boolean
  source?: number
  audio?: number
  drop_frame?: boolean
}

export interface Reply {
  status: number
  ctype: string
  body: string
}

type Message =
  | { type: 'res'; id: number; status: number; ctype: string; body: string }
  | { type: 'poll'; id: number; status: Status | null; devices: Device[] | null; at: number }
  | { type: 'status' | 'log'; text: string }
  | { type: 'speed'; pct: number | null }
  | { type: 'running' | 'stopped' | 'wiped' }
  | { type: 'failed'; text: string }

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

export class WebEmulator {
  private worker: Worker | null = null
  private phase: EmulatorPhase = 'stopped'
  private ready = false
  private devices: Device[] = []
  private selected = 0
  private monitor = -1
  private dropFrame: boolean | null = null
  private at = 0
  private note = ''
  private sent = ''
  private seq = 0
  private pending = new Map<number, (message: Message) => void>()
  /** what waits for the worker to say it runs, has stopped or has wiped the machine */
  private waiting: { running?: [() => void, (err: Error) => void]; stopped?: () => void; wiped?: () => void } = {}

  constructor(
    private onState: (state: EmulatorState) => void,
    private onLog: (lines: string[]) => void
  ) {}

  get state(): EmulatorState {
    return { phase: this.phase, port: 0, ready: this.ready, selected: this.selected, monitor: this.monitor, dropFrame: this.dropFrame, at: this.at, devices: this.devices, ...(this.note && { note: this.note }) }
  }

  private set(phase: EmulatorPhase): void {
    this.phase = phase
    if (phase === 'stopped') {
      this.ready = false
      this.devices = []
      this.selected = 0
      this.monitor = -1
      this.dropFrame = null
      this.note = ''
    }
    this.publish()
  }

  private publish(): void {
    const text = JSON.stringify(this.state)
    if (text === this.sent) return
    this.sent = text
    this.onState(this.state)
  }

  /** Resolves once the machine runs (it then boots in fast-forward, not ready until that ends) */
  start(): Promise<void> {
    if (this.phase !== 'stopped') return Promise.resolve()
    this.set('starting')
    const worker = new Worker(__WORKER_URL__)
    this.worker = worker
    worker.onmessage = (event: MessageEvent<Message>) => this.heard(worker, event.data)
    worker.onerror = (event) => {
      event.preventDefault()
      this.failed(worker, `The emulator could not start: ${event.message || 'the worker did not load'}`)
    }
    return new Promise((resolve, reject) => (this.waiting.running = [resolve, reject]))
  }

  private heard(worker: Worker, m: Message): void {
    if (worker !== this.worker) return
    switch (m.type) {
      case 'res':
      case 'poll':
        this.pending.get(m.id)?.(m)
        this.pending.delete(m.id)
        break
      case 'status':
        // the boot's progress comes every half second: only the other news goes in the log
        if (m.text && !m.text.startsWith('Starting up')) this.onLog([m.text])
        this.note = m.text
        this.publish()
        break
      case 'log':
        this.onLog([m.text])
        break
      case 'speed':
        this.note = m.pct === null ? '' : `${m.pct}% of real time`
        this.publish()
        break
      case 'running':
        this.set('running')
        this.waiting.running?.[0]()
        this.waiting.running = undefined
        void this.poll(worker)
        break
      case 'failed':
        this.failed(worker, m.text)
        break
      case 'stopped':
      case 'wiped':
        this.end(worker)
        this.waiting[m.type]?.()
        this.waiting[m.type] = undefined
        break
    }
  }

  private failed(worker: Worker, text: string): void {
    this.onLog([text])
    this.end(worker)
    this.waiting.running?.[1](new Error(text))
    this.waiting.running = undefined
  }

  private end(worker: Worker): void {
    worker.terminate()
    if (this.worker !== worker) return
    this.worker = null
    for (const answer of this.pending.values()) answer({ type: 'res', id: 0, status: 503, ctype: 'text/plain', body: 'stopped' })
    this.pending.clear()
    this.set('stopped')
  }

  private ask(message: object): Promise<Message> {
    const worker = this.worker
    if (!worker) return Promise.resolve({ type: 'res', id: 0, status: 503, ctype: 'text/plain', body: 'The emulator is not running.' })
    const id = ++this.seq
    return new Promise((resolve) => {
      this.pending.set(id, resolve)
      worker.postMessage({ ...message, id })
    })
  }

  /** An emulator API request, as the native emulator's HTTP server takes it */
  async request(method: string, path: string, body = ''): Promise<Reply> {
    const m = await this.ask({ type: 'req', method, path, body })
    return m.type === 'res' ? { status: m.status, ctype: m.ctype, body: m.body } : { status: 500, ctype: 'text/plain', body: '' }
  }

  private async poll(worker: Worker): Promise<void> {
    while (this.worker === worker && this.phase === 'running') {
      const m = await this.ask({ type: 'poll' })
      if (m.type === 'poll' && m.status && this.phase === 'running') {
        this.ready = m.status.realtime
        this.selected = m.status.source ?? 0
        this.monitor = m.status.audio ?? -1
        this.dropFrame = m.status.drop_frame ?? null
        this.devices = m.devices ?? []
        this.at = m.at
        this.publish()
      }
      await sleep(POLL_MS)
    }
  }

  async stop(): Promise<void> {
    const worker = this.worker
    if (!worker || this.phase === 'stopping') return
    if (this.phase === 'starting') {
      this.end(worker) // nothing to save yet
      this.waiting.running?.[1](new Error('Stopped before it started.'))
      this.waiting.running = undefined
      return
    }
    this.set('stopping')
    const stopped = new Promise<void>((done) => (this.waiting.stopped = done))
    worker.postMessage({ type: 'stop' })
    await stopped
  }

  /** The default machine again: the worker empties the saved one, and a new worker starts from the defaults */
  async reset(): Promise<void> {
    const worker = this.worker
    if (worker && this.phase === 'running') {
      this.set('stopping')
      const wiped = new Promise<void>((done) => (this.waiting.wiped = done))
      worker.postMessage({ type: 'reset' })
      await wiped
    } else {
      if (worker) this.end(worker)
      await wipeMachine()
    }
    this.onLog(['The memory and the EEPROM are wiped: the editor starts with the defaults.'])
    await this.start()
  }

  /** The worker saves every 10 seconds; this saves now, as the page goes away */
  save(): void {
    this.worker?.postMessage({ type: 'save' })
  }

  async device(port: string, command: string): Promise<void> {
    if (!/^[A-H]$/.test(port)) throw new Error('No such port')
    const reply = await this.request('POST', `/devices/${port}`, command)
    if (reply.status < 200 || reply.status > 299) throw new Error(reply.body)
  }

  async key(code: string): Promise<void> {
    if (!/^[0-9a-f]{2}( [0-9a-f]{2})*$/.test(code)) throw new Error('Not a key code')
    const reply = await this.request('POST', '/key', code)
    if (reply.status < 200 || reply.status > 299) throw new Error(reply.body)
  }

  async dial(counts: number): Promise<void> {
    if (!Number.isInteger(counts) || Math.abs(counts) > 32767) throw new Error('Not a dial count')
    const reply = await this.request('POST', '/dial', (counts > 0 ? '+' : '') + counts)
    if (reply.status < 200 || reply.status > 299) throw new Error(reply.body)
  }

  async edits(): Promise<EditLog> {
    const reply = await this.request('GET', '/edits')
    if (reply.status !== 200) throw new Error('The emulator did not answer')
    return JSON.parse(reply.body) as EditLog
  }
}
