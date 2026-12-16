import { TONE_HZ, TONE_PEAK } from '@shared/bars'
import { BARS_CROSSPOINT, CHANNELS, CROSSPOINT_PORTS, dbToGain, mixerProgress, monitorChannels, stereoSide, STRAIGHT, trackGain } from '@shared/mix'
import type { AudioBus, Mixer, MixerSettings } from '@shared/types'
import { DECKLINK_CHANNELS, DECKLINK_SAMPLE_RATE } from '@shared/decklink'
import tapUrl from './decklinkTap.worklet.ts?worker&url'

const SMOOTH = 0.008 // seconds; changes glide this fast instead of clicking
const TONE = 'AX2'
/** What the mixer's crosspoints have on them */
const INPUTS = { ...CROSSPOINT_PORTS, [BARS_CROSSPOINT]: TONE }
const NOTHING: AudioBus = { src: [0, 0, 0, 0], route: STRAIGHT }

interface Input {
  source: AudioNode
  splitter: ChannelSplitterNode
  /** [channel][track] */
  gains: GainNode[][]
}

/**
 * The audio mixer: deck tracks > patch and crosspoints > faders A1-A4 > loudspeakers, which have the channels that the
 * editor's monitor keys A1-A4 light (A1 and A3 left, A2 and A4 right), or the same tracks of the record tape. The DeckLink output has 8 channels (shared/decklink.ts): the loudspeakers' left and
 * right before their volume, then A1-A4 of the mixer or of the tape, as the loudspeakers have them but without the monitor
 * keys, then 2 silent. It runs at the DeckLink's 48 kHz, so its sound goes as it is.
 */
class Sound {
  private ctx = new AudioContext({ latencyHint: 'interactive', sampleRate: DECKLINK_SAMPLE_RATE })
  private inputs = new Map<string, Input>()
  private faders: GainNode[] = []
  private monitor: GainNode
  private sides: GainNode[]
  /** by channel or tape track: on the loudspeakers, or not (the editor's monitor keys A1-A4) */
  private pairs: { program: GainNode[]; tape: GainNode[] }
  private listening: { program: GainNode[]; tape: GainNode[] }
  /** the DeckLink output's channels, and by channel or tape track what goes on 3-6 */
  private deck: { channels: ChannelMergerNode; program: GainNode[]; tape: GainNode[] }
  private tap: Promise<void> | null = null
  private taps: AnalyserNode[] = [] // A1-A4 after the faders, then left and right
  private tone: GainNode
  private set = new WeakMap<AudioParam, number>()
  /** by player: what holds its sound back (delay) */
  private delays = new WeakMap<HTMLMediaElement, DelayNode>()
  private samples = new Float32Array(2048)

  constructor() {
    const { ctx } = this
    const left = ctx.createGain()
    const right = ctx.createGain()
    const stereo = ctx.createChannelMerger(2)
    left.connect(stereo, 0, 0)
    right.connect(stereo, 0, 1)
    this.monitor = ctx.createGain()
    stereo.connect(this.monitor).connect(ctx.destination)
    this.sides = [left, right]
    const channels = ctx.createChannelMerger(DECKLINK_CHANNELS)
    left.connect(channels, 0, 0)
    right.connect(channels, 0, 1)
    const track = (): GainNode[] => Array.from({ length: CHANNELS }, (_, channel) => {
      const on = ctx.createGain()
      on.connect(channels, 0, 2 + channel)
      return on
    })
    this.deck = { channels, program: track(), tape: track() }
    const choice = (): GainNode[] => this.sides.map((side) => {
      const on = ctx.createGain()
      on.connect(side)
      return on
    })
    this.listening = { program: choice(), tape: choice() }
    this.listen('program')
    const pair = (to: GainNode[]): GainNode[] => Array.from({ length: CHANNELS }, (_, channel) => {
      const on = ctx.createGain()
      on.connect(to[stereoSide(channel)])
      return on
    })
    this.pairs = { program: pair(this.listening.program), tape: pair(this.listening.tape) }
    for (let channel = 0; channel < CHANNELS; channel++) {
      const fader = ctx.createGain()
      fader.connect(this.pairs.program[channel])
      fader.connect(this.deck.program[channel])
      this.faders.push(fader)
    }
    for (const node of [...this.faders, left, right]) {
      const tap = ctx.createAnalyser()
      tap.fftSize = this.samples.length
      node.connect(tap)
      this.taps.push(tap)
    }
    const oscillator = new OscillatorNode(ctx, { frequency: TONE_HZ })
    this.tone = ctx.createGain()
    this.tone.gain.value = TONE_PEAK
    oscillator.connect(this.tone)
    oscillator.start()
    const everyTrack = ctx.createChannelMerger(CHANNELS)
    for (let track = 0; track < CHANNELS; track++) this.tone.connect(everyTrack, 0, track)
    this.input(TONE, everyTrack)
    // browsers hold sound back until the page is used
    document.addEventListener('click', () => void (ctx.state === 'suspended' && ctx.resume()))
  }

  /** A deck's player; its sound is then heard only through the mixer */
  attach(port: string, element: HTMLMediaElement): () => void {
    return this.input(port, this.source(element))
  }

  /** A player's sound, through a delay (`delay`) */
  private source(element: HTMLMediaElement): AudioNode {
    const delay = this.ctx.createDelay(0.5)
    delay.delayTime.value = 0
    this.ctx.createMediaElementSource(element).connect(delay)
    this.delays.set(element, delay)
    return delay
  }

  /** Holds a player's sound back by this many seconds: its picture runs that much ahead (follow.ts FIELD_LEAD) */
  delay(element: HTMLMediaElement, seconds: number): void {
    const node = this.delays.get(element)
    if (node && node.delayTime.value !== seconds) node.delayTime.value = seconds
  }

  /** What the loudspeakers have: the mixer's output, or the record tape's own four tracks */
  listen(to: 'program' | 'tape'): void {
    for (const side of this.listening.program) this.glide(side.gain, to === 'program' ? 1 : 0)
    for (const side of this.listening.tape) this.glide(side.gain, to === 'tape' ? 1 : 0)
    for (const on of this.deck.program) this.glide(on.gain, to === 'program' ? 1 : 0)
    for (const on of this.deck.tape) this.glide(on.gain, to === 'tape' ? 1 : 0)
  }

  /**
   * Sends the DeckLink output's sound to `send`, in blocks of 512 sample frames, 8 channels of 32-bit samples
   * (decklinkTap.worklet.ts), until the function it returns is called. `lead`: µs from now until the loudspeakers play the
   * block's last sample. A player shows each picture as its sound plays there, so the block goes with the pictures of then.
   */
  async capture(send: (pcm: Int32Array, lead: number) => void): Promise<() => void> {
    const { ctx } = this
    this.tap ??= ctx.audioWorklet.addModule(tapUrl).catch((err) => {
      this.tap = null
      throw err
    })
    await this.tap
    const node = new AudioWorkletNode(ctx, 'decklink-tap', {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
      channelCount: DECKLINK_CHANNELS, channelCountMode: 'explicit', channelInterpretation: 'discrete'
    })
    node.port.onmessage = ({ data }: MessageEvent<{ pcm: Int32Array; end: number }>) => {
      const { contextTime, performanceTime } = ctx.getOutputTimestamp()
      const heard = contextTime && performanceTime ? performanceTime + (data.end - contextTime) * 1000
        : performance.now() + (data.end - ctx.currentTime + ctx.outputLatency) * 1000
      send(data.pcm, Math.round((heard - performance.now()) * 1000))
      node.port.postMessage(data.pcm, [data.pcm.buffer]) // sent (copied): back to be filled again
    }
    this.deck.channels.connect(node)
    node.connect(ctx.destination) // silent: it keeps the node running
    return () => {
      this.deck.channels.disconnect(node)
      node.disconnect()
      node.port.onmessage = null
      node.port.close()
    }
  }

  /** The four tracks of the record tape, on the recorder's input of the mixer */
  tapeTracks(): AudioNode {
    const { ctx } = this
    const tracks = ctx.createChannelMerger(CHANNELS)
    this.input('A', tracks)
    const splitter = ctx.createChannelSplitter(CHANNELS)
    tracks.connect(splitter)
    for (let track = 0; track < CHANNELS; track++) {
      splitter.connect(this.pairs.tape[track], track)
      splitter.connect(this.deck.tape[track], track)
    }
    return tracks
  }

  /** The tone where the record tape has it. Returns its gains, by tape track */
  toneOnTape(tracks: AudioNode): GainNode[] {
    return Array.from({ length: CHANNELS }, (_, channel) => {
      const gain = this.ctx.createGain()
      gain.gain.value = 0
      this.tone.connect(gain).connect(tracks, 0, channel)
      return gain
    })
  }

  /** A player of the record tape. Returns its gains: [tape track][track of the file] */
  voice(element: HTMLMediaElement, tracks: AudioNode): GainNode[][] {
    const { ctx } = this
    const splitter = ctx.createChannelSplitter(CHANNELS)
    this.source(element).connect(splitter)
    return Array.from({ length: CHANNELS }, (_, channel) =>
      Array.from({ length: CHANNELS }, (_, track) => {
        const gain = ctx.createGain()
        gain.gain.value = 0
        splitter.connect(gain, track)
        gain.connect(tracks, 0, channel)
        return gain
      })
    )
  }

  private input(port: string, source: AudioNode): () => void {
    const { ctx } = this
    const splitter = ctx.createChannelSplitter(CHANNELS)
    source.connect(splitter)
    const gains = this.faders.map((fader) =>
      Array.from({ length: CHANNELS }, (_, track) => {
        const gain = ctx.createGain()
        gain.gain.value = 0
        splitter.connect(gain, track)
        gain.connect(fader)
        return gain
      })
    )
    const input = { source, splitter, gains }
    this.inputs.set(port, input)
    return () => {
      source.disconnect()
      splitter.disconnect()
      gains.flat().forEach((gain) => gain.disconnect())
      if (this.inputs.get(port) === input) this.inputs.delete(port)
    }
  }

  /** `monitor`: the editor's monitor keys A1-A4 that are lit (EmulatorState.monitor) */
  update(mixer: Mixer | undefined, settings: MixerSettings, monitor: number): void {
    const from = mixer?.pgm ?? NOTHING
    const to = mixer?.to ?? NOTHING
    const progress = mixer ? mixerProgress(mixer) : 0
    for (const [crosspoint, port] of Object.entries(INPUTS)) {
      const patch = settings.patch[port] ?? STRAIGHT
      this.inputs.get(port)?.gains.forEach((tracks, channel) =>
        tracks.forEach((gain, track) => this.glide(gain.gain, trackGain(from, to, progress, Number(crosspoint), patch, channel, track)))
      )
    }
    for (let channel = 0; channel < CHANNELS; channel++) {
      this.glide(this.faders[channel].gain, settings.mute[channel] ? 0 : dbToGain(settings.fader[channel]))
    }
    const heard = monitorChannels(monitor)
    for (const pair of Object.values(this.pairs)) pair.forEach((on, channel) => this.glide(on.gain, heard[channel] ? 1 : 0))
    this.glide(this.monitor.gain, settings.monitor ** 2)
  }

  /** Times the sound card ran out of sound, and how long it was without, in s, since the start; null where the browser does
   *  not tell (AudioContext.playbackStats) */
  underruns(): { events: number; seconds: number } | null {
    const stats = (this.ctx as AudioContext & { playbackStats?: { underrunEvents: number; underrunDuration: number } }).playbackStats
    return stats ? { events: stats.underrunEvents, seconds: stats.underrunDuration } : null
  }

  /** Peaks of A1-A4, left and right over the last 43 ms, 1 = full scale */
  peaks(): number[] {
    return this.taps.map((tap) => {
      tap.getFloatTimeDomainData(this.samples)
      let peak = 0
      for (const sample of this.samples) peak = Math.max(peak, Math.abs(sample))
      return peak
    })
  }

  glide(param: AudioParam, value: number): void {
    if (this.set.get(param) === value) return
    this.set.set(param, value)
    param.setTargetAtTime(value, this.ctx.currentTime, SMOOTH)
  }
}

export const sound = new Sound()
