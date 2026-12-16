import type { AudioBus, Mixer, Ramp } from './types'

// How the program is put together from the decks: the same rules for the live mix and for the tape.

export const CHANNELS = 4
export const FADER_OFF = -90
export const FADER_MAX = 12
export const STRAIGHT = '8421'

/** The editor's default crosspoints (INIT > ASSIGN), by the port of the deck. 1 = the recorder itself. */
export const CROSSPOINT_PORTS: Record<number, string> = { 1: 'A', 2: 'B', 3: 'C', 4: 'D' }
/** The live picture from MAXINE! Studio is on AX1 */
export const LIVE_CROSSPOINT = 8
/** Bars and tone (bars.ts) are on AX2 */
export const BARS_CROSSPOINT = 9
export const CROSSPOINT_NAMES: Record<number, string> = { 1: 'R', 2: 'P1', 3: 'P2', 4: 'P3', 8: 'AX1', 9: 'AX2', 10: 'BLK' }

// Routing words are Sony's: one hex digit per channel, A1 first, with the tracks it takes: 8 = track 1 ... 1 = track 4
const bit = (channel: number, track: number): number => (8 >> track) << (12 - 4 * channel)
export const routed = (word: string, channel: number, track: number): boolean => (parseInt(word, 16) & bit(channel, track)) !== 0
/** Does a channel get the same from both buses? Then a take from one to the other leaves it alone. */
export const sameFeed = (a: AudioBus, b: AudioBus, channel: number): boolean =>
  a.src[channel] === b.src[channel] && [0, 1, 2, 3].every((track) => routed(a.route, channel, track) === routed(b.route, channel, track))
export const toggleRoute = (word: string, channel: number, track: number): string => (parseInt(word, 16) ^ bit(channel, track)).toString(16).padStart(4, '0')

/** Does a deck's track reach a mixer channel, through the patch bay and then the editor's routing? */
export function connected(route: string, patch: string, channel: number, track: number): boolean {
  for (let input = 0; input < CHANNELS; input++) if (routed(route, channel, input) && routed(patch, input, track)) return true
  return false
}

export const dbToGain = (db: number): number => (db <= FADER_OFF ? 0 : 10 ** (db / 20))
/** In stereo: A1 and A3 left (0), A2 and A4 right (1) */
export const stereoSide = (channel: number): number => channel % 2
/** Constant power, so two different sounds stay equally loud through a dissolve */
export const fadeGains = (progress: number): [out: number, into: number] => [Math.cos((progress * Math.PI) / 2), Math.sin((progress * Math.PI) / 2)]

/** Gain from track `track` of the deck on crosspoint `source` to a channel, `progress` of the way from bus `from` to bus `to` */
export function trackGain(from: AudioBus, to: AudioBus, progress: number, source: number, patch: string, channel: number, track: number): number {
  const on = (bus: AudioBus): boolean => bus.src[channel] === source && connected(bus.route, patch, channel, track)
  const [a, b] = [on(from), on(to)]
  if (a && b) return 1
  const [out, into] = fadeGains(progress)
  return a ? out : b ? into : 0
}

/** The switcher's key or level now, from a reading taken `age` ms ago */
export function rampNow({ now, to, frames }: Ramp, age: number): number {
  const gone = frames ? (age * 0.03) / 1.001 / frames : Infinity
  return to > now ? Math.min(to, now + gone) : Math.max(to, now - gone)
}

/** A transition's progress now, from a reading taken `age` ms ago */
export const progressNow = (progress: number, frames: number, age: number): number => Math.min(1, progress + (age * 0.03) / 1.001 / Math.max(1, frames))

export const mixerProgress = (mixer: Mixer): number => (mixer.in_transition ? mixer.progress : 0)

/** The editor starts with A1 and A2 on, and sends no lamps for them until a monitor key A1-A4 is pressed */
export const MONITOR_START = 0b0011

/** Which of A1-A4 play on the loudspeakers: the lamps of the editor's monitor keys A1-A4 (bits 0-3; -1: none sent yet) */
export const monitorChannels = (lamps: number): boolean[] =>
  Array.from({ length: CHANNELS }, (_, channel) => (((lamps < 0 ? MONITOR_START : lamps) >> channel) & 1) === 1)
