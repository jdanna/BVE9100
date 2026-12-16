// The DeckLink output's sound, on Web Audio's own thread (sound.ts loads it): 8 channels in, blocks of 512 sample frames of
// signed 32-bit samples, interleaved, out on the port, with the context time at the block's end. Nothing goes to its
// output. The blocks come back on the port once they are sent, to be filled again: the audio thread makes no garbage. It
// runs with no imports, as a worklet must.

declare class AudioWorkletProcessor {
  readonly port: MessagePort
  constructor()
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void
declare const currentTime: number
declare const sampleRate: number

const CHANNELS = 8 // DECKLINK_CHANNELS
const BLOCK = 512 // DECKLINK_BLOCK
const FULL = 0x7fffffff

class DecklinkTap extends AudioWorkletProcessor {
  private spare: Int32Array<ArrayBuffer>[] = []
  private block = new Int32Array(BLOCK * CHANNELS)
  private at = 0

  constructor() {
    super()
    this.port.onmessage = ({ data }: MessageEvent<Int32Array<ArrayBuffer>>) => {
      if (data.length === BLOCK * CHANNELS && this.spare.length < 8) this.spare.push(data)
    }
  }

  process(inputs: Float32Array[][]): boolean {
    const input = inputs[0] ?? []
    const length = input[0]?.length ?? 128
    for (let channel = 0; channel < CHANNELS; channel++) {
      const samples = input[channel]
      for (let i = 0; i < length; i++) {
        const x = samples ? samples[i] : 0
        this.block[(this.at + i) * CHANNELS + channel] = x >= 1 ? FULL : x <= -1 ? -FULL : Math.round(x * FULL)
      }
    }
    this.at += length
    if (this.at >= BLOCK) {
      this.port.postMessage({ pcm: this.block, end: currentTime + length / sampleRate }, [this.block.buffer])
      this.block = this.spare.pop() ?? new Int32Array(BLOCK * CHANNELS)
      this.at = 0
    }
    return true
  }
}

registerProcessor('decklink-tap', DecklinkTap)
