import { useEffect, useRef } from 'react'
import { toTimecode } from '@shared/timecode'
import type { Deck } from '@shared/types'
import { frameNow } from './follow'
import styles from './Monitor.module.css'
import ui from './ui.module.css'

const BUTTONS: [command: string, label: string, path: string][] = [
  ['rew', 'Rewind', 'M8 2v10L2 7zM14 2v10L8 7z'],
  ['play', 'Play', 'M4 2l8 5-8 5z'],
  ['still', 'Still', 'M3 2h3v10H3zM8 2h3v10H8z'],
  ['stop', 'Stop', 'M3 3h8v8H3z'],
  ['ff', 'Fast forward', 'M0 2l6 5-6 5zM6 2l6 5-6 5z']
]
const MODE: Record<string, string> = { play: styles.play, rec: styles.rec }

interface Props {
  role: string
  /** shown in place of the role */
  name?: JSX.Element
  deck: Deck | undefined
  /** when the deck was read */
  at: number
  send(command: string): void
}

/** A deck's state and its buttons, under its picture */
export default function Transport({ role, name, deck, at, send }: Props): JSX.Element {
  const clock = useRef<HTMLSpanElement>(null)
  const now = useRef({ deck, at })
  now.current = { deck, at }
  useEffect(() => {
    let frame = 0
    const loop = (): void => {
      frame = requestAnimationFrame(loop)
      const { deck, at } = now.current
      if (clock.current) clock.current.textContent = deck ? toTimecode(frameNow({ frame: deck.frame, speed: deck.speed, at }), deck.df) : '--:--:--:--'
    }
    loop()
    return () => cancelAnimationFrame(frame)
  }, [])

  return (
    <div className={styles.line}>
      {name ?? <b title={deck && `Port ${deck.port}`}>{role}</b>}
      <span ref={clock} className={ui.mono} />
      <span className={(deck && MODE[deck.mode]) ?? styles.mode}>{deck ? (deck.tape ? deck.mode : 'no tape') : ''}</span>
      <span className={ui.spacer} />
      <span className={styles.transport}>
        {BUTTONS.map(([command, label, path]) => (
          <button key={command} disabled={!deck} title={label} aria-label={`${role} ${label.toLowerCase()}`} onClick={() => send(command)}>
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d={path} fill="currentColor" /></svg>
          </button>
        ))}
      </span>
    </div>
  )
}
