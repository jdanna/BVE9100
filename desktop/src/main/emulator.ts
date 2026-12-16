import { app } from 'electron'
import { spawn, type ChildProcessByStdio } from 'child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } from 'fs'
import { createServer } from 'net'
import { join } from 'path'
import type { Readable, Writable } from 'stream'
import type { Device, EditLog, EmulatorPhase, EmulatorState } from '@shared/types'

const FIRST_PORT = Number(process.env['BVE_PORT']) || 8090 // (tests use others) what npm start uses
const LAST_PORT = FIRST_PORT + 9
const POLL_MS = 33 // the players follow the decks
const STOP_MS = 10_000
const KEEP_BACKUPS = 10

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

interface Status {
  cycles: number
  realtime: boolean
  /** missing from older emulators */
  source?: number
  /** the monitor keys A1-A4 that are lit, bits 0-3; -1 none sent yet */
  audio?: number
  drop_frame?: boolean
}

async function getJson<T>(port: number, path: string): Promise<T | null> {
  try {
    const reply = await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(1500) })
    return reply.ok ? ((await reply.json()) as T) : null
  } catch {
    return null
  }
}

const portFree = (port: number): Promise<boolean> =>
  new Promise((done) => {
    const server = createServer()
    server.once('error', () => done(false))
    server.listen(port, '127.0.0.1', () => server.close(() => done(true)))
  })

/** Where the emulator's parts are. The packaged app has its own, and keeps the machine with the user's data. */
export interface Places {
  binary: string
  ui: string
  boot: string
  diskA: string
  diskB: string
  /** memory of a new machine */
  memory: string
  /** the machine in use: its disks and memory */
  run: string
}

/** Runs build/bve9100 the way run_ui.sh does, or shows one that is already running. */
export class Emulator {
  private child: ChildProcessByStdio<Writable, Readable, Readable> | null = null
  private phase: EmulatorPhase = 'stopped'
  private port = FIRST_PORT
  private ready = false
  private devices: Device[] = []
  private selected = 0
  private monitor = -1
  private dropFrame: boolean | null = null
  private at = 0
  private sent = ''

  constructor(
    private places: Places,
    private onState: (state: EmulatorState) => void,
    private onLog: (lines: string[]) => void
  ) {
    this.poll()
  }

  get owned(): boolean {
    return this.child !== null
  }

  get state(): EmulatorState {
    return { phase: this.phase, port: this.port, ready: this.ready, selected: this.selected, monitor: this.monitor, dropFrame: this.dropFrame, at: this.at, devices: this.devices }
  }

  private set(phase: EmulatorPhase): void {
    this.phase = phase
    if (phase === 'stopped') {
      this.ready = false
      this.devices = []
      this.selected = 0
      this.monitor = -1
      this.dropFrame = null
    }
    this.publish()
  }

  private publish(): void {
    const text = JSON.stringify(this.state)
    if (text === this.sent) return
    this.sent = text
    this.onState(this.state)
  }

  async start(): Promise<void> {
    if (this.phase !== 'stopped') return
    const { binary, ui, boot, diskA, diskB, memory, run } = this.places
    const inRun = (name: string): string => join(run, name)
    for (const [file, fix] of [[binary, 'npm run build:desktop'], [boot, './tools/unpack_ref.sh'], [diskA, './tools/unpack_ref.sh'], [diskB, './tools/unpack_ref.sh']]) {
      if (!existsSync(file)) throw new Error(`${file} is missing. ${app.isPackaged ? 'Install the app again.' : `Run ${fix}.`}`)
    }
    this.set('starting')
    try {
      // Two emulators would overwrite each other's disks and memory, so one already running is used instead
      if (await getJson<Status>(FIRST_PORT, '/status')) {
        this.port = FIRST_PORT
        this.onLog([`An emulator is already running on port ${FIRST_PORT}: connected to it.`])
        this.set('external')
        return
      }
      let port = FIRST_PORT
      while (!(await portFree(port))) if (++port > LAST_PORT) throw new Error(`Ports ${FIRST_PORT}-${LAST_PORT} are all in use.`)
      this.port = port
      if (port !== FIRST_PORT) this.onLog([`Port ${FIRST_PORT} is in use by another program: using ${port}.`])

      mkdirSync(run, { recursive: true })
      if (existsSync(inRun('sram.bin'))) this.backup(inRun('sram.bin'))
      else copyFileSync(memory, inRun('sram.bin'))
      copyFileSync(diskA, inRun('a.img'))
      copyFileSync(diskB, inRun('b.img'))
    } catch (err) {
      this.set('stopped')
      throw err
    }

    const child = spawn(
      binary,
      ['--boot', boot, '--disk-a', inRun('a.img'), '--disk-b', inRun('b.img'),
        '--sram', inRun('sram.bin'), '--eeprom', inRun('eeprom.bin'), '--ui-root', ui, '--http', String(this.port), '--stop-with-stdin'],
      { cwd: run, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }
    )
    this.child = child
    child.stdin.on('error', () => undefined) // it has exited
    for (const stream of [child.stdout, child.stderr]) {
      let rest = ''
      stream.setEncoding('utf8')
      stream.on('data', (text: string) => {
        const lines = (rest + text).split('\n')
        rest = lines.pop() ?? ''
        // the closing screen dump is drawn with terminal colours
        if (lines.length) this.onLog(lines.map((line) => line.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')))
      })
    }
    child.once('error', (err) => {
      this.onLog([`Could not run the emulator: ${err.message}`])
      this.child = null
      this.set('stopped')
    })
    child.once('exit', (code, signal) => {
      if (this.phase !== 'stopping') this.onLog([`The emulator exited by itself (${signal ?? `code ${code}`}).`])
      this.child = null
      this.set('stopped')
    })
  }

  /** The end of its stdin stops the emulator, as Ctrl-C does: it writes its memory (setup, EDL) to sram.bin on the way out. */
  async stop(): Promise<void> {
    const child = this.child
    if (!child) {
      if (this.phase === 'external') this.set('stopped')
      return
    }
    this.set('stopping')
    const exited = new Promise<boolean>((done) => child.once('exit', () => done(true)))
    child.stdin.end()
    if (!(await Promise.race([exited, sleep(STOP_MS).then(() => false)]))) {
      // never killed harder than this: that would lose the edit list
      this.onLog([`The emulator has not stopped after ${STOP_MS / 1000} seconds (process ${child.pid}).`])
      if (this.child) this.set('running')
    }
  }

  /** A new machine: the memory (setup, EDL) and the EEPROM go, so the next start has the defaults. A copy of the memory
   *  goes to backups first. Only while the app's own emulator is stopped. */
  wipe(): void {
    if (this.child || this.phase !== 'stopped') throw new Error('Stop the emulator before you reset it.')
    const inRun = (name: string): string => join(this.places.run, name)
    if (existsSync(inRun('sram.bin'))) {
      this.backup(inRun('sram.bin'))
      unlinkSync(inRun('sram.bin'))
    }
    if (existsSync(inRun('eeprom.bin'))) unlinkSync(inRun('eeprom.bin'))
    this.onLog(['The memory and the EEPROM are wiped: the editor starts with the defaults. The old memory is in backups.'])
  }

  async device(port: string, command: string): Promise<void> {
    if (!/^[A-H]$/.test(port)) throw new Error('No such port')
    const reply = await fetch(`http://127.0.0.1:${this.port}/devices/${port}`, { method: 'POST', body: command })
    if (!reply.ok) throw new Error(await reply.text())
  }

  async key(code: string): Promise<void> {
    if (!/^[0-9a-f]{2}( [0-9a-f]{2})*$/.test(code)) throw new Error('Not a key code')
    const reply = await fetch(`http://127.0.0.1:${this.port}/key`, { method: 'POST', body: code })
    if (!reply.ok) throw new Error(await reply.text())
  }

  async dial(counts: number): Promise<void> {
    if (!Number.isInteger(counts) || Math.abs(counts) > 32767) throw new Error('Not a dial count')
    const reply = await fetch(`http://127.0.0.1:${this.port}/dial`, { method: 'POST', body: (counts > 0 ? '+' : '') + counts })
    if (!reply.ok) throw new Error(await reply.text())
  }

  async edits(): Promise<EditLog> {
    const log = await getJson<EditLog>(this.port, '/edits')
    if (!log) throw new Error('The emulator did not answer')
    return log
  }

  private backup(sram: string): void {
    const folder = join(this.places.run, 'backups')
    mkdirSync(folder, { recursive: true })
    copyFileSync(sram, join(folder, `sram-${new Date().toISOString().replace(/[:.]/g, '-')}.bin`))
    const old = readdirSync(folder).filter((name) => /^sram-.*\.bin$/.test(name)).sort().slice(0, -KEEP_BACKUPS)
    for (const name of old) unlinkSync(join(folder, name))
  }

  private async poll(): Promise<void> {
    for (;;) {
      if (this.phase === 'external' || (this.child && this.phase !== 'stopping')) {
        const port = this.port
        const status = await getJson<Status>(port, '/status')
        const asked = Date.now()
        const devices = status && (await getJson<Device[]>(port, '/devices'))
        const at = (asked + Date.now()) / 2
        if (status && (this.phase === 'starting' || this.phase === 'running' || this.phase === 'external')) {
          this.ready = status.realtime
          this.selected = status.source ?? 0
          this.monitor = status.audio ?? -1
          this.dropFrame = status.drop_frame ?? null
          this.devices = devices || []
          this.at = at
          if (this.phase === 'starting') this.phase = 'running'
          this.publish()
        } else if (!status && this.phase === 'external') {
          this.onLog(['The emulator this app was connected to has stopped.'])
          this.set('stopped')
        }
      }
      await sleep(POLL_MS)
    }
  }
}
