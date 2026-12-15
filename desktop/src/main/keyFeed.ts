import { spawn, type ChildProcess } from 'child_process'
import { mkdirSync, rmSync } from 'fs'
import { get, type ClientRequest, type IncomingMessage } from 'http'
import { join } from 'path'
import { KEY_BYTES, KEY_HEIGHT, KEY_WIDTH } from '@shared/key'
import type { KeyCapture, KeyState } from '@shared/types'
import { findTool } from './ffmpeg'

// The live fill and key of the MAXINE! emulator, from MAXINE! Studio's feed on this computer: GET /status says what it
// is, GET /video is an endless stream of frames, each a 48-byte header and 720x486 pixels of B, G, R, key.
const PORT = Number(process.env['BVE_KEY_PORT']) || 49101 // (tests use others)
const PROTOCOL = 1
const MAGIC = 'MXVF'
const HEADER = 48
const FRAME_NUMBER = 24
const UNIX_US = 40
const RETRY_MS = 2000
const KEPT = 45 // frames held back, for a recording that began a moment before the app knew
const FILL_GAP = 30 // frames; a short gap in the feed is filled with the last picture, so the file keeps time
const MARK_EVERY = 15

interface Frame {
  number: number
  at: number // ms, this computer's clock
  message: Buffer
}

interface Capture {
  path: string
  child: ChildProcess
  ended: Promise<number | null>
  frames: number
  last: Frame | null
  marks: KeyCapture['marks']
}

export class KeyFeed {
  private wanted = false
  private request: ClientRequest | null = null
  private timer: NodeJS.Timeout | null = null
  private kept: Frame[] = []
  private viewers = new Set<ReadableStreamDefaultController<Uint8Array>>()
  private capture: Capture | null = null
  state: KeyState = 'off'

  /** `folder`: where recorded keys go. They are media like any other: the tape refers to them. */
  constructor(private folder: string, private onState: (state: KeyState) => void) {}

  connect(on: boolean): void {
    if (on === this.wanted) return
    this.wanted = on
    if (on) this.open()
    else {
      if (this.timer) clearTimeout(this.timer)
      this.request?.destroy()
      this.request = this.timer = null
      this.kept = []
      this.set('off')
    }
  }

  /** The feed's messages as they come, for the interface */
  stream(): ReadableStream<Uint8Array> {
    let mine: ReadableStreamDefaultController<Uint8Array>
    return new ReadableStream<Uint8Array>({
      start: (controller) => void this.viewers.add((mine = controller)),
      cancel: () => void this.viewers.delete(mine)
    }, { highWaterMark: 2 })
  }

  /** Starts a file with what the feed sends from `since` (ms) on */
  begin(since: number): void {
    if (this.capture || this.state !== 'live') return
    mkdirSync(this.folder, { recursive: true })
    const path = join(this.folder, `Key ${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 23)}.mkv`)
    // lossless, with the key as alpha; flat graphics take little room
    const child = spawn(findTool('ffmpeg'), [
      '-v', 'error', '-nostdin', '-y', '-f', 'rawvideo', '-pix_fmt', 'bgra', '-s', `${KEY_WIDTH}x${KEY_HEIGHT}`, '-r', '30000/1001', '-i', 'pipe:0',
      '-vf', 'setfield=bff,setsar=10/11', '-c:v', 'ffv1', '-level', '3', '-g', '1', '-slices', '4', path
    ], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true })
    child.stdin!.on('error', () => undefined) // told by the exit code
    const ended = new Promise<number | null>((done) => {
      child.once('error', () => done(-1))
      child.once('close', done)
    })
    this.capture = { path, child, ended, frames: 0, last: null, marks: [] }
    for (const frame of this.kept) if (frame.at >= since) this.write(frame)
  }

  /** Ends the file. Null when there is nothing in it, or it is not wanted. */
  async end(keep: boolean): Promise<KeyCapture | null> {
    const capture = this.capture
    if (!capture) return null
    this.capture = null
    capture.child.stdin!.end()
    const code = await capture.ended
    if (keep && code === 0 && capture.frames) return { path: capture.path, marks: capture.marks }
    rmSync(capture.path, { force: true })
    if (keep && code !== 0) throw new Error('The key could not be recorded.')
    return null
  }

  private set(state: KeyState): void {
    if (state === this.state) return
    this.state = state
    this.onState(state)
  }

  private open(): void {
    this.timer = null
    const fail = (state: KeyState = 'waiting'): void => {
      this.request = null
      if (!this.wanted || this.timer) return
      this.set(state)
      this.timer = setTimeout(() => this.open(), RETRY_MS)
    }
    this.request = get({ host: '127.0.0.1', port: PORT, path: '/status', timeout: 3000 }, (reply) => {
      let text = ''
      reply.setEncoding('utf8').on('data', (part: string) => (text += part))
      reply.on('end', () => {
        if (!this.wanted) return
        let known = false
        try {
          const { protocol, video } = JSON.parse(text)
          known = protocol === PROTOCOL && video.width === KEY_WIDTH && video.height === KEY_HEIGHT && video.pixelFormat === 'bgra' && video.headerBytes === HEADER
        } catch {
          // something else is on that port
        }
        if (!known) return fail('unknown')
        this.request = get({ host: '127.0.0.1', port: PORT, path: '/video' }, (video) => {
          this.receive(video)
          video.on('close', () => fail())
        }).on('error', () => fail())
      })
    }).on('timeout', function (this: ClientRequest) { this.destroy() }).on('error', () => fail())
  }

  private receive(video: IncomingMessage): void {
    this.set('waiting') // until a frame comes: the MAXINE may be stopped
    let message = Buffer.allocUnsafe(HEADER + KEY_BYTES)
    let filled = 0
    let quiet: NodeJS.Timeout | undefined
    video.on('data', (chunk: Buffer) => {
      for (let from = 0; from < chunk.length; ) {
        const count = Math.min(chunk.length - from, message.length - filled)
        chunk.copy(message, filled, from, from + count)
        from += count
        filled += count
        if (filled < message.length) return
        if (message.toString('latin1', 0, 4) !== MAGIC) return void video.destroy()
        this.frame({ number: Number(message.readBigUInt64LE(FRAME_NUMBER)), at: Number(message.readBigUInt64LE(UNIX_US)) / 1000, message })
        clearTimeout(quiet)
        quiet = setTimeout(() => this.wanted && this.set('waiting'), 1000)
        message = Buffer.allocUnsafe(HEADER + KEY_BYTES)
        filled = 0
      }
    })
    video.on('error', () => undefined).on('close', () => clearTimeout(quiet))
  }

  private frame(frame: Frame): void {
    if (!this.wanted) return
    this.set('live')
    this.kept.push(frame)
    if (this.kept.length > KEPT) this.kept.shift()
    for (const viewer of this.viewers) if ((viewer.desiredSize ?? 0) > 0) viewer.enqueue(new Uint8Array(frame.message))
    this.write(frame)
  }

  private write(frame: Frame): void {
    const { capture } = this
    if (!capture) return
    const { last } = capture
    const put = (from: Frame): void => {
      capture.child.stdin!.write(from.message.subarray(HEADER))
      capture.frames++
    }
    const missing = last ? frame.number - last.number - 1 : 0
    if (missing > 0 && missing <= FILL_GAP) for (let i = 0; i < missing; i++) put(last!)
    if (capture.frames % MARK_EVERY === 0 || !last || frame.number !== last.number + 1) capture.marks.push([capture.frames, frame.at])
    put(frame)
    capture.last = frame
  }
}
