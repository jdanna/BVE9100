import { useEffect, useRef } from 'react'
import { toTimecode } from '@shared/timecode'
import type { Deck } from '@shared/types'
import { frameNow } from './follow'
import styles from './Monitor.module.css'

const EVERY = 40 // ms between moves of the deck while dragging

interface Props {
  label: string
  className?: string
  title: string
  deck: Deck | undefined
  at: number
  /** tape frames from one end of the bar to the other */
  from: number
  length: number
  onScrub(frame: number): void
  children?: React.ReactNode
}

/** A bar along a tape, with a line where the deck is. Dragging takes the deck along; not while the editor runs it. */
export default function Scrub({ label, className, title, deck, at, from, length, onScrub, children }: Props): JSX.Element {
  const head = useRef<HTMLElement>(null)
  const latest = useRef({ deck, at, from, length, onScrub })
  latest.current = { deck, at, from, length, onScrub }
  const wanted = useRef<number | null>(null) // where the pointer has the deck, until it has been sent there
  const dragging = useRef(false)
  const timer = useRef(0)
  const held = !deck?.tape || length <= 0 || deck.rec.now > 0 || !!deck.edit?.active

  useEffect(() => {
    let frame = 0
    const loop = (): void => {
      frame = requestAnimationFrame(loop)
      const { deck, at, from, length } = latest.current
      const where = deck && length > 0 ? (frameNow({ frame: deck.frame, speed: deck.speed, at }) - from) / length : -1
      if (!head.current) return
      head.current.style.left = `${where * 100}%`
      head.current.style.visibility = where >= 0 && where <= 1 ? 'visible' : 'hidden'
    }
    loop()
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer.current)
    }
  }, [])

  const go = (): void => {
    if (wanted.current !== null) latest.current.onScrub(wanted.current)
    timer.current = wanted.current === null ? 0 : window.setTimeout(go, EVERY)
    wanted.current = null
  }
  const take = (e: React.PointerEvent): void => {
    const box = e.currentTarget.getBoundingClientRect()
    const share = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width))
    wanted.current = Math.min(from + length - 1, Math.round(from + share * length))
    if (!timer.current) go()
  }
  return (
    <div className={`${className ?? styles.scrub} ${held ? styles.held : ''}`} role="slider" aria-label={label} aria-disabled={held} aria-valuemin={from} aria-valuemax={from + Math.max(0, length - 1)}
      aria-valuenow={Math.floor(deck?.frame ?? from)} aria-valuetext={toTimecode(deck?.frame ?? from, deck?.df)} title={title}
      onPointerDown={(e) => {
        if (held || e.button) return
        e.currentTarget.setPointerCapture(e.pointerId)
        dragging.current = true
        take(e)
      }}
      onPointerMove={(e) => dragging.current && !held && take(e)}
      onPointerUp={() => (dragging.current = false)}
      onPointerCancel={() => (dragging.current = false)}>
      {children}
      <b ref={head} />
    </div>
  )
}
