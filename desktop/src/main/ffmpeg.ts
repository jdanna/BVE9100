import { execFile } from 'child_process'
import { existsSync } from 'fs'
import { basename, delimiter, join } from 'path'
import { parseSar, type Picture } from '@shared/frame'
import { planFor, type RatePlan } from '@shared/rate'

const TRACKS = 4

/** The app's own copy if it has one. An app started from the Finder does not have the shell's PATH. */
export function findTool(name: string): string {
  const own = (process as { resourcesPath?: string }).resourcesPath
  const folders = [own && join(own, 'bin'), ...(process.env['PATH'] ?? '').split(delimiter), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']
  const found = folders.filter((folder): folder is string => !!folder).map((folder) => join(folder, process.platform === 'win32' ? `${name}.exe` : name)).find(existsSync)
  if (!found) throw new Error(`This takes ${name}. ${process.platform === 'darwin' ? 'Install it with: brew install ffmpeg' : 'Install ffmpeg.'}`)
  return found
}

export interface Probe {
  /** 0 = not known */
  seconds: number
  /** timestamp the file begins with */
  begins: number
  /** channels of each audio stream; undefined = not known */
  audio?: number[]
  video?: Picture & { matrix: string }
}

export async function probe(path: string): Promise<Probe> {
  try {
    const text = await new Promise<string>((done, fail) =>
      execFile(findTool('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration,start_time:stream=codec_type,channels,width,height,sample_aspect_ratio,field_order,color_space,r_frame_rate,avg_frame_rate:stream_disposition=attached_pic', '-of', 'json', path], (err, out) => (err ? fail(err) : done(out)))
    )
    const { format, streams = [] } = JSON.parse(text) as {
      format?: { duration?: string; start_time?: string }
      streams?: { codec_type: string; channels?: number; width?: number; height?: number; sample_aspect_ratio?: string; field_order?: string; color_space?: string; r_frame_rate?: string; avg_frame_rate?: string; disposition?: { attached_pic?: number } }[]
    }
    const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)
    return {
      seconds: Number(format?.duration) || 0,
      begins: Number(format?.start_time) || 0,
      audio: streams.filter((s) => s.codec_type === 'audio').map((s) => s.channels ?? 1),
      video: video && {
        width: video.width ?? 0,
        height: video.height ?? 0,
        sar: parseSar(video.sample_aspect_ratio),
        interlaced: ['tt', 'bb', 'tb', 'bt'].includes(video.field_order ?? ''),
        rate: video.r_frame_rate,
        avg: video.avg_frame_rate,
        matrix: video.color_space ?? 'unknown'
      }
    }
  } catch {
    return { seconds: 0, begins: 0 }
  }
}

/**
 * A filter graph that makes [a] of the first four channels, whatever streams they are in: tracks 1-4. Each is taken out
 * by number and put back under its own label, because ffmpeg mixes channels where the labels of two layouts differ.
 * `fill`: always four tracks, silent where the file has none. Empty for a file without sound.
 */
export function trackFilter(audio: number[], fill = false): string {
  const channels = audio.flatMap((count, stream) => Array.from({ length: count }, (_, channel) => ({ stream, channel }))).slice(0, TRACKS)
  if (!channels.length) return ''
  const take = channels.map(({ stream, channel }) => `[0:a:${stream}]pan=mono|c0=c${channel}`)
  while (take.length < TRACKS && (fill || take.length === 3)) take.push('[0:a:0]pan=mono|c0=0*c0')
  if (take.length === 1) return `${take[0]}[a]`
  const layout = take.length === 2 ? 'stereo:map=0.0-FL|1.0-FR' : 'quad:map=0.0-FL|1.0-FR|2.0-BL|3.0-BR'
  return `${take.map((text, i) => `${text}[t${i}]`).join(';')};${take.map((_, i) => `[t${i}]`).join('')}join=inputs=${take.length}:channel_layout=${layout}[a]`
}

export const failure = (path: string, errors: string, code: number | null): Error =>
  new Error(`${basename(path)} could not be read: ${errors.trim().split('\n').pop() || `ffmpeg stopped (${code})`}`)

/** How a file's pictures go into the frame's fields (shared/rate.ts) */
export const planOf = (info: Probe): RatePlan => planFor(info.video)
