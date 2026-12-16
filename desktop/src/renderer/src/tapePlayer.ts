import { BARS } from '@shared/bars'
import { CHANNELS } from '@shared/mix'
import type { KeyLayer, Layer } from '@shared/tape'
import type { Deck, EmulatorState } from '@shared/types'
import { FRAME_HEIGHT, FRAME_WIDTH } from '@shared/frame'
import { barsPicture } from './barsPicture'
import { composes } from '@shared/rate'
import { FIELD_DELAY, Follower, frameNow, midFrame } from './follow'
import { drawSource, frameCanvas, hasPicture, openMedia, planOf } from './frameCanvas'
import { KeyPicture } from './keyPicture'
import { platform } from './platform'
import { recordTape } from './recordTape'
import { sound } from './sound'

const [WIDTH, HEIGHT] = [FRAME_WIDTH, FRAME_HEIGHT]
const AHEAD = [0.2, 0.5, 1].map((seconds) => seconds * 30) // frames; what comes up is cued and rolling before it is needed
const IDLE = 3000 // ms before a voice that is not needed is given up
const MAX_VOICES = 10
const LATE = 150 // ms the last picture stays up while the next is not there yet

/** One player for a stretch of a media file that is on the tape */
interface Voice {
  video: HTMLVideoElement
  follower: Follower
  sends: GainNode[][] // [tape track][file track]
  key: string
  line: string
  usedAt: number
  onTape: boolean
  /** made when this is a recorded key */
  picture?: KeyPicture
}

const addresses = new Map<string, Promise<string>>()
/** An address the browser can play a file from: the file's own, or a preview copy's */
function playable(key: string, isKey: boolean): Promise<string> {
  let address = addresses.get(key)
  if (!address) {
    address = isKey ? platform.makeKeyPreview(key) : find(key)
    addresses.set(key, address)
    address.catch(() => setTimeout(() => addresses.delete(key), 5000)) // it may come back
  }
  return address
}
async function find(key: string): Promise<string> {
  const media = await openMedia(key)
  if (media.copyFirst) return platform.makePreview(key, () => undefined)
  const probe = document.createElement('video')
  probe.preload = 'metadata'
  probe.src = media.url
  const plays = await new Promise<boolean>((done) => {
    probe.onloadedmetadata = () => done(probe.videoWidth > 0)
    probe.onerror = () => done(false)
  })
  probe.removeAttribute('src')
  probe.load()
  return plays ? media.url : platform.makePreview(key, () => undefined)
}

/**
 * Plays the record tape back: follows the record deck, with picture on `canvas` (the frame, 720x486, drawn when picture()
 * asks for it) and four tracks into the mixer. Each file is drawn with the framing it was recorded with.
 */
class TapePlayer {
  private c = frameCanvas()
  private readonly canvas = this.c.canvas
  /** media that cannot be opened, by name */
  readonly missing = new Map<string, string>()
  private scratch = frameCanvas()
  private voices: Voice[] = []
  private tracks = sound.tapeTracks()
  private tone = sound.toneOnTape(this.tracks)
  private state: EmulatorState | null = null
  private goodAt = 0
  /** what the canvas is to show, until something asks for it (picture()); null: black */
  private toDraw: { picture: Layer[]; t: number } | null = null
  private drawn = false

  constructor() {
    const loop = (): void => {
      requestAnimationFrame(loop)
      this.tick()
    }
    loop()
  }

  update(state: EmulatorState): void {
    this.state = state
  }

  /** The tape's picture now. It is drawn only when asked for, once for each screen frame. */
  picture(): HTMLCanvasElement {
    if (!this.drawn) {
      this.drawn = true
      if (this.toDraw) this.draw(this.toDraw.picture, this.toDraw.t)
      else {
        this.c.fillStyle = '#000'
        this.c.fillRect(0, 0, WIDTH, HEIGHT)
      }
    }
    return this.canvas
  }

  private tick(): void {
    const { state } = this
    const deck = state?.ready ? state.devices.find((d): d is Deck => d.kind === 'vtr' && d.port === 'A') : undefined
    const { map } = recordTape
    if (!deck || !map.recordings.length) {
      this.voices.forEach((voice) => this.rest(voice))
      this.tone.forEach((gain) => sound.glide(gain.gain, 0))
      this.toDraw = null
      this.drawn = false
      return
    }
    const { speed } = deck
    const t = Math.max(0, frameNow({ frame: deck.frame, speed, at: state!.at }))
    const wanted = new Map<string, { layer: KeyLayer; ahead: number; isKey: boolean }>()
    const want = (layer: Layer, ahead: number): void => {
      for (const [one, isKey] of [[layer, !!layer.fill], ...(layer.under ?? []).map((key) => [key, true])] as [KeyLayer, boolean][]) {
        if (one.media.key === BARS.key) continue // no file
        const line = lineOf(one, t + ahead)
        if (!wanted.has(line)) wanted.set(line, { layer: one, ahead, isKey })
      }
    }
    const picture = map.picture(t)
    const sends = Array.from({ length: CHANNELS }, (_, channel) => map.sound(t, channel))
    picture.forEach((layer) => want(layer, 0))
    sends.flat().forEach((layer) => want(layer, 0))
    if (speed > 0 && speed <= 4) {
      for (const ahead of AHEAD) {
        map.picture(t + ahead * speed).forEach((layer) => want(layer, ahead * speed))
        for (let channel = 0; channel < CHANNELS; channel++) map.sound(t + ahead * speed, channel).forEach((layer) => want(layer, ahead * speed))
      }
    }

    for (const [line, { layer, ahead, isKey }] of wanted) {
      const voice = this.voice(line, layer.media.key, layer.media.name, isKey)
      if (!voice) continue
      voice.follower.plan = planOf(voice.key) // the MAXINE!'s keys are not opened: 29.97 frames
      voice.onTape = voice.follower.follow(layer.frame - ahead * layer.speed, speed * layer.speed)
    }
    for (const voice of this.voices) if (!wanted.has(voice.line)) this.rest(voice)

    for (const voice of this.voices) {
      voice.sends.forEach((files, channel) =>
        files.forEach((gain, track) => {
          const level = sends[channel].filter((s) => s.track === track && lineOf(s, t) === voice.line).reduce((sum, s) => sum + s.gain, 0)
          sound.glide(gain.gain, voice.onTape ? level : 0)
        })
      )
    }
    this.tone.forEach((gain, channel) =>
      sound.glide(gain.gain, speed > 0 && speed <= 4 ? sends[channel].filter((s) => s.media.key === BARS.key).reduce((sum, s) => sum + s.gain, 0) : 0))
    this.toDraw = { picture, t }
    this.drawn = false
  }

  private draw(picture: Layer[], t: number): void {
    const { c } = this
    const voiceOf = (layer: KeyLayer): Voice | undefined => this.voices.find((v) => v.line === lineOf(layer, t))
    const there = (voice: Voice | undefined): voice is Voice => !!voice && hasPicture(voice.video, voice.key)
    const shown = picture.map((layer) => ({ layer, voice: voiceOf(layer), keys: (layer.under ?? []).map((key) => ({ voice: voiceOf(key), gain: key.gain ?? 1 })) })).filter(({ voice }) => voice?.onTape !== false)
    const ready = shown.every(({ layer, voice, keys }) => this.missing.has(layer.media.key) || ((there(voice) || layer.media.key === BARS.key) && keys.every(({ voice }) => voice?.onTape === false || there(voice))))
    if (!ready && performance.now() - this.goodAt < LATE) return
    if (ready) this.goodAt = performance.now()
    c.globalCompositeOperation = 'source-over'
    c.globalAlpha = 1
    c.fillStyle = '#000'
    c.fillRect(0, 0, WIDTH, HEIGHT)
    const made = new Set<Voice>()
    const keyPicture = (voice: Voice): KeyPicture => {
      voice.picture ??= new KeyPicture()
      if (!made.has(voice)) voice.picture.fromVideo(voice.video)
      made.add(voice)
      return voice.picture
    }
    for (const { layer, voice, keys } of shown) {
      const bars = layer.media.key === BARS.key
      if (!bars && !there(voice)) continue
      const through = keys.filter((key): key is { voice: Voice; gain: number } => there(key.voice))
      // under a key it is put together aside first
      const to = through.length ? this.scratch : c
      const gain = Math.min(1, layer.gain)
      if (to !== c) to.fillRect(0, 0, WIDTH, HEIGHT)
      if (layer.fill && voice) keyPicture(voice).add(to, to === c ? gain : 1)
      else {
        to.globalCompositeOperation = 'lighter'
        to.globalAlpha = to === c ? gain : 1
        if (bars) to.drawImage(barsPicture, 0, 0)
        else drawSource(to, voice!.video, layer.media.key, layer.media.fit ?? 'letterbox', { mid: midFrame(t, layer.frame, layer.speed), speed: layer.speed })
        to.globalCompositeOperation = 'source-over'
        to.globalAlpha = 1
      }
      if (to === c) continue
      for (const key of through) keyPicture(key.voice).cut(to, key.gain)
      c.globalCompositeOperation = 'lighter'
      c.globalAlpha = gain
      c.drawImage(to.canvas, 0, 0)
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 1
    }
  }

  private rest(voice: Voice): void {
    if (!voice.video.paused) voice.video.pause()
    voice.onTape = false
    if (voice.line && performance.now() - voice.usedAt > IDLE) voice.line = ''
    voice.sends.flat().forEach((gain) => sound.glide(gain.gain, 0))
  }

  private voice(line: string, key: string, name: string, isKey: boolean): Voice | undefined {
    const now = performance.now()
    let voice = this.voices.find((v) => v.line === line)
    if (!voice) {
      const free = this.voices.filter((v) => !v.line || now - v.usedAt > 100).sort((a, b) => a.usedAt - b.usedAt)
      voice = free.find((v) => v.key === key) ?? (this.voices.length < MAX_VOICES ? this.create() : free[0])
      if (!voice) return undefined
      voice.line = line
      voice.follower = new Follower(voice.video)
      if (voice.key !== key) this.load(voice, key, name, isKey)
    }
    voice.usedAt = now
    return voice
  }

  private create(): Voice {
    const video = document.createElement('video')
    video.crossOrigin = 'anonymous'
    video.preload = 'auto'
    const sends = sound.voice(video, this.tracks)
    const voice: Voice = { video, follower: new Follower(video), sends, key: '', line: '', usedAt: 0, onTape: false }
    this.voices.push(voice)
    return voice
  }

  private load(voice: Voice, key: string, name: string, isKey: boolean): void {
    voice.key = key
    voice.video.removeAttribute('src')
    playable(key, isKey).then(
      (url) => {
        this.missing.delete(key)
        if (voice.key !== key) return
        voice.video.src = url
        // the sound waits for the picture where the picture runs ahead (follow.ts FIELD_LEAD)
        sound.delay(voice.video, !isKey && composes(planOf(key)) ? FIELD_DELAY : 0)
      },
      () => {
        this.missing.set(key, name)
        if (voice.key === key) voice.key = '' // tried again when it is next needed
      }
    )
  }
}

/** The same for every moment of one uninterrupted stretch of a file */
const lineOf = (layer: KeyLayer, t: number): string => (layer.speed ? `${layer.media.key} ${layer.speed} ${Math.round((layer.frame - layer.speed * t) * 100)}` : `${layer.media.key} at ${Math.floor(layer.frame)}`)

export const tapePlayer = new TapePlayer()
