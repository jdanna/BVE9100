import { protocol } from 'electron'
import { spawn, type ChildProcess } from 'child_process'
import { createHash, randomUUID } from 'crypto'
import { createReadStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'fs'
import { basename, extname, join } from 'path'
import { Readable } from 'stream'
import { isNtsc } from '@shared/frame'
import { parseRate, planFor } from '@shared/rate'
import type { Media } from '@shared/types'
import { failure, findTool, probe, trackFilter } from './ffmpeg'

export const MEDIA_EXTENSIONS = ['mov', 'mp4', 'm4v', 'mxf', 'mkv', 'webm', 'avi', 'mpg', 'mpeg', 'ts', 'm2ts', 'dv', 'wav', 'mp3', 'm4a', 'aif', 'aiff']
const TYPES: Record<string, string> = { '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' }
const COPY_VERSION = 5 // older copies are not used again
const KEEP_PREVIEWS_MS = 30 * 24 * 3600 * 1000

/** media:// addresses stand for files the user opened; before app ready */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: 'media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } }])
}

const sum = (all: number[]): number => all.reduce((a, b) => a + b, 0)

export class MediaFiles {
  private files = new Map<string, string>() // address -> path; nothing else is served
  private making = new Map<string, Promise<string>>()
  private children = new Set<ChildProcess>()

  constructor(private previews: string, private liveKey: () => ReadableStream<Uint8Array>) {
    protocol.handle('media', (request) => this.serve(request))
    mkdirSync(previews, { recursive: true })
    for (const name of readdirSync(previews)) {
      const path = join(previews, name)
      if (name.endsWith('.part.mp4') || Date.now() - statSync(path).mtimeMs > KEEP_PREVIEWS_MS) rmSync(path, { force: true })
    }
  }

  async open(path: string): Promise<Media> {
    if (!path || !existsSync(path) || !statSync(path).isFile()) throw new Error(`${basename(path) || 'The file'} is not where it was.`)
    const { audio, video } = await probe(path)
    const picture = video?.width ? { width: video.width, height: video.height, sar: video.sar, interlaced: video.interlaced, rate: video.rate, avg: video.avg } : undefined
    // the browser shows an interlaced file as whole frames; the copy has a picture for each field
    const fields = planFor(picture).split
    return { key: path, name: basename(path), url: this.address(path), tracks: audio && sum(audio), copyFirst: fields || (!!audio && (audio.length > 1 || audio[0] > 2)), picture }
  }

  stop(): void {
    for (const child of this.children) child.kill('SIGKILL')
  }

  private address(path: string): string {
    for (const [url, known] of this.files) if (known === path) return url
    const url = `media://file/${randomUUID()}`
    this.files.set(url, path)
    return url
  }

  private serve(request: Request): Response {
    if (request.url === 'media://live/key') return new Response(this.liveKey(), { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'access-control-allow-origin': '*' } })
    const path = this.files.get(request.url)
    if (!path || !existsSync(path)) return new Response('not found', { status: 404 })
    const size = statSync(path).size
    const headers: Record<string, string> = {
      'content-type': TYPES[extname(path).toLowerCase()] ?? 'video/mp4',
      'accept-ranges': 'bytes',
      'access-control-allow-origin': '*'
    }
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') ?? '')
    const from = range ? Number(range[1]) : 0
    const to = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1
    if (range && from > to) return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } })
    headers['content-length'] = String(to - from + 1)
    if (range) headers['content-range'] = `bytes ${from}-${to}/${size}`
    const stream = createReadStream(path, { start: from, end: Math.max(to, 0) })
    return new Response(Readable.toWeb(stream) as ReadableStream, { status: range ? 206 : 200, headers })
  }

  /**
   * H.264 with a key frame every half second, so it winds and jogs smoothly. Kept between runs. NTSC files and the MAXINE!'s
   * keys keep their lines as they are, with both fields: they go into the frame 1:1. A copy keeps the file's own pictures and
   * times, so that the monitors take the fields from it by the file's plan (shared/rate.ts); the fields of other interlaced
   * files are made pictures of their own (yadif, one for each field).
   */
  preview(path: string, progress: (fraction: number) => void, key = false): Promise<string> {
    if (!existsSync(path)) return Promise.reject(new Error(`${basename(path)} is not where it was.`))
    const { size, mtimeMs } = statSync(path)
    const copy = join(this.previews, `${createHash('sha256').update(`${COPY_VERSION}${key ? ' key' : ''}|${path}|${size}|${mtimeMs}`).digest('hex').slice(0, 24)}.mp4`)
    if (existsSync(copy)) return Promise.resolve(this.address(copy))
    const busy = this.making.get(copy)
    if (busy) return busy
    const made = this.convert(path, copy, progress, key).finally(() => this.making.delete(copy))
    this.making.set(copy, made)
    return made
  }

  private async convert(path: string, copy: string, progress: (fraction: number) => void, key: boolean): Promise<string> {
    const ffmpeg = findTool('ffmpeg')
    const { seconds, audio = [], video } = await probe(path)
    const plan = planFor(video)
    // its own steady rate; times as they are for other rates up to 59.94, and 59.94 for faster ones
    const rate = plan.rate ? `fps=${plan.rate.join('/')},` : video?.rate && parseRate(video.rate) > 60 ? 'fps=60000/1001,' : ''
    const picture = video && isNtsc(video)
      ? `${rate}scale=interl=${video.height % 4 || plan.cadence !== 'frame' ? 0 : 1},format=yuv420p`
      : `${plan.split ? 'yadif=mode=send_field:deint=interlaced,' : ''}scale=-2:min(720\\,trunc(ih/2)*2),${rate}format=yuv420p`
    const tracks = trackFilter(audio)
    const sound = tracks ? ['-filter_complex', tracks, '-map', '[a]'] : [] // FLAC keeps the tracks apart
    const part = copy.replace(/\.mp4$/, '.part.mp4')
    const encoder = process.platform === 'darwin' ? ['h264_videotoolbox', '-b:v', '10M'] : ['libx264', '-preset', 'veryfast', '-crf', '20']
    const child = spawn(ffmpeg, [
      '-v', 'error', '-nostdin', '-y', '-i', path,
      ...(key
        ? ['-filter_complex', '[0:v]format=gbrap,split[a][b];[b]alphaextract,format=rgb24[k];[a]format=rgb24[f];[f][k]vstack,setsar=1,scale=interl=1:out_color_matrix=bt709:out_range=tv,format=yuv420p[v]', '-map', '[v]', '-colorspace', 'bt709']
        : ['-map', '0:v:0?', ...sound, '-vf', picture]),
      '-fps_mode', 'passthrough', '-c:v', ...encoder, '-g', '15', '-bf', '0', '-c:a', 'flac', '-ar', '48000', '-sample_fmt', 's16', '-strict', '-2', '-movflags', '+faststart', '-progress', 'pipe:1', part
    ], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    this.children.add(child)
    let errors = ''
    child.stderr.setEncoding('utf8').on('data', (text: string) => (errors = (errors + text).slice(-2000)))
    child.stdout.setEncoding('utf8').on('data', (text: string) => {
      const at = /out_time_us=(\d+)/.exec(text)
      if (at && seconds) progress(Math.min(1, Number(at[1]) / 1e6 / seconds))
    })
    const code = await new Promise<number | null>((done) => {
      child.once('error', () => done(-1))
      child.once('close', done)
    })
    this.children.delete(child)
    if (code !== 0) {
      rmSync(part, { force: true })
      throw failure(path, errors, code)
    }
    renameSync(part, copy)
    return this.address(copy)
  }
}
