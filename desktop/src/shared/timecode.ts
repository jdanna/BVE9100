// Tape positions are frames, played at 29.97 a second as the emulator's decks do. Non-drop timecode counts 30 of them to
// a second. Drop-frame timecode (`drop`) leaves out the numbers 00 and 01 at the start of every minute but each tenth, so
// that it keeps up with the clock: 01:00:00;00 is frame 107892 of a drop-frame tape and 108000 of another.
export const FPS = 30000 / 1001
const TEN_MINUTES = 17982 // frames of drop-frame timecode
const DAY = 24 * 3600 * 30
export const dayOf = (drop: boolean): number => (drop ? 144 * TEN_MINUTES : DAY)

export function toTimecode(frame: number, drop = false): string {
  const day = dayOf(drop)
  let f = ((Math.floor(frame) % day) + day) % day
  if (drop) {
    const rest = f % TEN_MINUTES
    f += 18 * Math.floor(f / TEN_MINUTES) + (rest > 1 ? 2 * Math.floor((rest - 2) / 1798) : 0)
  }
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${two(Math.floor(f / 108000))}:${two(Math.floor(f / 1800) % 60)}:${two(Math.floor(f / 30) % 60)}${drop ? ';' : ':'}${two(f % 30)}`
}

/**
 * "01:00:00:00", or digits filled in from the right as on the editor's keyboard ("100" is one second); null if it is
 * neither. A number that drop-frame timecode leaves out counts as the next one there is, as on the editor.
 */
export function fromTimecode(text: string, drop = false): number | null {
  const t = text.trim()
  const parts = /^\d{1,8}$/.test(t) ? t.padStart(8, '0').match(/../g) : /^\d{1,2}([:;.,]\d{1,2}){3}$/.test(t) ? t.split(/[:;.,]/) : null
  if (!parts) return null
  const [h, m, s, f] = parts.map(Number)
  if (h >= 24 || m >= 60 || s >= 60 || f >= 30) return null
  const minutes = h * 60 + m
  const left = drop && minutes % 10 && s === 0 ? Math.max(2, f) : f
  return (minutes * 60 + s) * 30 + left - (drop ? 2 * (minutes - Math.floor(minutes / 10)) : 0)
}
