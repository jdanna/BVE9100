import { planFor } from '@shared/rate'
import type { Media } from '@shared/types'
import { probe, type Probe } from './probe'
import * as store from './store'

// Media files in the browser: files from the computer, chosen with a file dialog or dropped on a player, played from
// object URLs. A file's key is its name, size and date, so that the same file chosen again is the same tape. Where the
// browser has the File System Access API (Chrome, Edge), the file's handle is kept in IndexedDB, and the file opens again
// after a reload once the user allows it. Other browsers ask for the file again. The bar that asks (wanted()) lists the
// files that are waited for, with buttons to allow access or to find them.
//
// There is no ffmpeg here, so there are no preview copies: a file that the browser cannot play is not played, and the
// player says why (makePreview).

const EXTENSIONS = ['.mov', '.mp4', '.m4v', '.mkv', '.webm', '.mpg', '.mpeg', '.ts', '.m2ts', '.avi', '.dv', '.mxf', '.wav', '.mp3', '.m4a', '.aac', '.ogg', '.opus', '.flac', '.aif', '.aiff']
const METADATA_MS = 15000
const MEASURE_MS = 2500
const RATES: [number, string][] = [[24000 / 1001, '24000/1001'], [24, '24/1'], [25, '25/1'], [30000 / 1001, '30000/1001'], [30, '30/1'], [50, '50/1'], [60000 / 1001, '60000/1001'], [60, '60/1']]
/** Codecs by the names that MP4, QuickTime and Matroska give them, for the message about a file that does not play */
const CODECS: [RegExp, string][] = [
  [/^(apc[hnso]|ap4[hx])$/, 'Apple ProRes'], [/^(dvc |dvcp|dvpp|dv5[np]|dvh[1-9pq])$|DV/, 'DV'], [/^(xd[5-9a-e].|mx[345][np]|hdv.|m2v1|mp2v)$|MPEG2/, 'MPEG-2'],
  [/^(hvc1|hev1)$|HEVC/, 'HEVC (H.265)'], [/^(jpeg|mjp[ab2])$|MJPEG/, 'Motion JPEG'], [/^(AVdn|AVdh|AVd1)$/, 'Avid DNxHD'], [/^(r210|v210|2vuy|yuv2)$/, 'uncompressed video'],
  [/^(cvid|SVQ[13]|rle |smc |rpza)$/, 'an old QuickTime codec']
]

interface Saved {
  name: string
  size: number
  modified: number
  handle?: FileSystemFileHandle
}

interface Chosen {
  file: File
  handle?: FileSystemFileHandle
}

interface Waiter {
  key: string
  name: string
  handle?: FileSystemFileHandle
  found(file: File): void
}

/** What the browser's video element made of a file */
interface Element {
  plays: boolean
  width: number
  height: number
}

export const keyOf = (file: File): string => `${file.name}|${file.size}|${file.lastModified}`
/** The name in a key: a web key, or a path from a desktop project */
const nameOf = (key: string): string => (key.includes('|') ? key.slice(0, key.indexOf('|')) : key.split(/[\\/]/).pop() ?? key)
const message = (err: unknown): string => (err instanceof Error ? err.message : String(err))

export class WebMedia {
  /** opened on this visit */
  private files = new Map<string, File>()
  private urls = new Map<string, string>()
  private opened = new Map<string, Promise<Media>>()
  private probes = new Map<string, { probe: Probe; element: Element }>()
  private copies = new Map<string, string>()
  private waiters: Waiter[] = []
  /** handles of the files of a drop, by key; asked for while the drop event lasts, as the browser allows only then */
  private dropped = new Map<string, Promise<FileSystemHandle | null>>()

  constructor(private onWanted: (names: { files: string[]; allow: boolean }) => void) {
    document.addEventListener('drop', (event) => {
      if (!event.dataTransfer) return
      const items = [...event.dataTransfer.items]
      const files = [...event.dataTransfer.files]
      items.filter((item) => item.kind === 'file').forEach((item, i) => {
        if (files[i] && item.getAsFileSystemHandle) this.dropped.set(keyOf(files[i]), item.getAsFileSystemHandle().catch(() => null))
      })
    }, true)
  }

  async pick(): Promise<Media | null> {
    const [chosen] = await choose(false)
    return chosen ? this.add(chosen) : null
  }

  async drop(file: File): Promise<Media> {
    const handle = await this.dropped.get(keyOf(file))
    this.dropped.clear()
    return this.add({ file, handle: handle?.kind === 'file' ? (handle as FileSystemFileHandle) : undefined })
  }

  private async add({ file, handle }: Chosen): Promise<Media> {
    const key = keyOf(file)
    this.files.set(key, file)
    const saved: Saved = { name: file.name, size: file.size, modified: file.lastModified, ...(handle && { handle }) }
    await store.put('media', key, saved).catch(() => store.put('media', key, { ...saved, handle: undefined }).catch(() => undefined))
    this.found([{ file, handle }])
    return this.open(key)
  }

  open(key: string): Promise<Media> {
    let media = this.opened.get(key)
    if (!media) {
      media = this.file(key).then((file) => this.describe(key, file))
      this.opened.set(key, media)
      media.catch(() => this.opened.delete(key))
    }
    return media
  }

  /** For a file whose picture the browser cannot show. A file without a picture gets another address: the player then
   *  knows that it plays as sound only. */
  async makePreview(key: string): Promise<string> {
    const media = await this.open(key)
    const { probe, element } = this.probes.get(key) ?? { probe: {}, element: { plays: false, width: 0, height: 0 } }
    if (media.picture || !element.plays) {
      const codec = probe.video?.codec ?? ''
      const named = CODECS.find(([pattern]) => pattern.test(codec))?.[1]
      throw new Error(`This browser cannot play ${media.picture ? 'the picture of ' : ''}${media.name}${named ? ` (${named})` : ''}. Convert it to H.264 or VP9 video with AAC or Opus sound, in MP4 or WebM, or use the desktop app, which makes a preview copy.`)
    }
    let copy = this.copies.get(key)
    if (!copy) {
      copy = URL.createObjectURL(this.files.get(key)!)
      this.copies.set(key, copy)
    }
    return copy
  }

  private async file(key: string): Promise<File> {
    const known = this.files.get(key)
    if (known) return known
    const saved = await store.get<Saved>('media', key).catch(() => undefined)
    if (saved?.handle) {
      const state = (await saved.handle.queryPermission?.({ mode: 'read' }).catch(() => 'prompt' as const)) ?? 'granted'
      if (state === 'granted') return this.fromHandle(key, saved.handle)
    }
    return new Promise<File>((found) => {
      this.waiters.push({ key, name: saved?.name ?? nameOf(key), handle: saved?.handle, found })
      this.tell()
    })
  }

  private async fromHandle(key: string, handle: FileSystemFileHandle): Promise<File> {
    try {
      const file = await handle.getFile()
      this.files.set(key, file)
      return file
    } catch {
      throw new Error(`${handle.name} is not where it was.`)
    }
  }

  /** The files waited for, for the bar that asks for them */
  private tell(): void {
    const names = [...new Set(this.waiters.map((w) => w.name))]
    this.onWanted({ files: names, allow: this.waiters.some((w) => w.handle?.requestPermission) })
  }

  /** "Allow access": a click lets the page ask for the files kept from before */
  async allow(): Promise<void> {
    for (const waiter of [...this.waiters]) {
      if (!waiter.handle?.requestPermission) continue
      const state = await waiter.handle.requestPermission({ mode: 'read' }).catch(() => 'denied' as const)
      if (state !== 'granted') continue
      try {
        this.found([{ file: await this.fromHandle(waiter.key, waiter.handle), handle: waiter.handle }], waiter.key)
      } catch {
        // gone: it waits for Find files
      }
    }
    this.tell()
  }

  /** "Find files…": the user chooses the files waited for */
  async find(): Promise<void> {
    this.found(await choose(true))
  }

  /** Files chosen: the waiters for them go on. A path from a desktop project matches a file of the same name. */
  private found(chosen: Chosen[], only?: string): void {
    const before = this.waiters.length
    for (const { file, handle } of chosen) {
      const key = keyOf(file)
      for (const waiter of this.waiters.filter((w) => (only ? w.key === only : w.key === key || (!w.key.includes('|') && nameOf(w.key) === file.name)))) {
        this.files.set(waiter.key, file)
        if (handle && waiter.key !== key) void store.put('media', waiter.key, { name: file.name, size: file.size, modified: file.lastModified, handle }).catch(() => undefined)
        this.waiters.splice(this.waiters.indexOf(waiter), 1)
        waiter.found(file)
      }
    }
    if (this.waiters.length !== before) this.tell()
  }

  /** Forgets the files waited for until they are needed again */
  dismiss(): void {
    this.onWanted({ files: [], allow: false })
  }

  private async describe(key: string, file: File): Promise<Media> {
    let url = this.urls.get(key)
    if (!url) {
      url = URL.createObjectURL(file)
      this.urls.set(key, url)
    }
    const [info, element] = await Promise.all([probe(file), look(url)])
    this.probes.set(key, { probe: info, element })
    let picture = info.video && { width: info.video.width, height: info.video.height, sar: info.video.sar, interlaced: info.video.interlaced, rate: info.video.rate, avg: info.video.avg }
    // a file this page cannot read the headers of: the browser's size for it, with its pixel shape already applied
    if (!picture && element.width) picture = { width: element.width, height: element.height, sar: 1, interlaced: false, rate: undefined, avg: undefined }
    if (picture && !picture.rate && element.plays) {
      const rate = await measure(url)
      if (rate) picture = { ...picture, rate, avg: rate }
    }
    // the desktop makes a picture of each field of an interlaced file that is not NTSC (yadif); here it plays as frames
    if (picture?.interlaced && planFor(picture).split) picture = { ...picture, interlaced: false }
    // the browser plays the first audio stream only, so its channels are the tracks
    const tracks = info.audio?.length ? info.audio[0] : undefined
    return { key, name: file.name, url, tracks, ...(picture && { picture }) }
  }
}

/** The file dialog: the File System Access API's where there is one, which gives a handle to keep */
async function choose(multiple: boolean): Promise<Chosen[]> {
  if (window.showOpenFilePicker) {
    try {
      const handles = await window.showOpenFilePicker({ id: 'media', multiple, types: [{ description: 'Video and audio', accept: { 'video/*': EXTENSIONS } }] })
      return await Promise.all(handles.map(async (handle) => ({ file: await handle.getFile(), handle })))
    } catch (err) {
      if ((err as DOMException).name === 'AbortError') return []
      throw new Error(`The file could not be opened: ${message(err)}`)
    }
  }
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', multiple, accept: ['video/*', 'audio/*', ...EXTENSIONS].join(',') })
    input.addEventListener('change', () => resolve([...(input.files ?? [])].map((file) => ({ file }))))
    input.addEventListener('cancel', () => resolve([]))
    input.click()
  })
}

/** Loads a file's header in a video element */
function look(url: string): Promise<Element> {
  const video = document.createElement('video')
  video.preload = 'metadata'
  video.muted = true
  return new Promise<Element>((resolve) => {
    const timer = setTimeout(() => resolve({ plays: false, width: 0, height: 0 }), METADATA_MS)
    video.onloadedmetadata = () => {
      clearTimeout(timer)
      resolve({ plays: true, width: video.videoWidth, height: video.videoHeight })
    }
    video.onerror = () => {
      clearTimeout(timer)
      resolve({ plays: false, width: 0, height: 0 })
    }
    video.src = url
  }).finally(() => {
    video.removeAttribute('src')
    video.load()
  })
}

/** The frame rate of a file whose headers do not say: the time between the pictures that a short, silent play shows */
function measure(url: string): Promise<string | undefined> {
  const video = document.createElement('video')
  if (!('requestVideoFrameCallback' in video)) return Promise.resolve(undefined)
  video.muted = true
  video.playsInline = true
  video.src = url
  const times: number[] = []
  return new Promise<string | undefined>((resolve) => {
    const done = (): void => {
      clearTimeout(timer)
      const steps = times.slice(1).map((t, i) => t - times[i]).filter((d) => d > 0.001).sort((a, b) => a - b)
      if (steps.length < 3) return resolve(undefined)
      const rate = 1 / steps[Math.floor(steps.length / 2)]
      const known = RATES.find(([r]) => Math.abs(rate / r - 1) < 0.01)
      resolve(known ? known[1] : `${Math.round(rate * 1000)}/1000`)
    }
    const timer = setTimeout(done, MEASURE_MS)
    const frame = (_: number, meta: VideoFrameCallbackMetadata): void => {
      times.push(meta.mediaTime)
      if (times.length >= 12) done()
      else video.requestVideoFrameCallback(frame)
    }
    video.requestVideoFrameCallback(frame)
    video.play().catch(done)
  }).finally(() => {
    video.pause()
    video.removeAttribute('src')
    video.load()
  })
}
