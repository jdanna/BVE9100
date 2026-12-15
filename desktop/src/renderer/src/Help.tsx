import { type ReactNode, useId, useRef } from 'react'
import styles from './Help.module.css'
import ui from './ui.module.css'

const GAP = 6

/** A ? button with a note that pops out under or over it, until another click outside or on the button. Clicks on the emulator's
 *  page leave it open, so it can be read while typing there. */
export default function Help({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  const id = useId()
  const note = useRef<HTMLDivElement>(null)
  return (
    <>
      <button className={ui.btnSmall} aria-label={label} title={label} {...{ popovertarget: id }} onClick={(event) => {
        const button = event.currentTarget.getBoundingClientRect()
        const below = button.top < window.innerHeight / 2
        note.current!.style.top = below ? `${button.bottom + GAP}px` : 'auto'
        note.current!.style.bottom = below ? 'auto' : `${window.innerHeight - button.top + GAP}px`
        note.current!.style.right = `${Math.max(GAP, window.innerWidth - button.right - GAP)}px`
      }}>?</button>
      <div ref={note} id={id} className={styles.note} {...{ popover: 'auto' }}>{children}</div>
    </>
  )
}

export function Numbers({ rows }: { rows: [number: number, what: string][] }): JSX.Element {
  return (
    <table className={styles.numbers}>
      <tbody>{rows.map(([n, what]) => <tr key={n}><th>{n}</th><td>{what}</td></tr>)}</tbody>
    </table>
  )
}
