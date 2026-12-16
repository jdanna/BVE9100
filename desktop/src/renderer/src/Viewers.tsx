import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Section, Settings, Viewer } from '@shared/types'
import { platform } from './platform'
import styles from './App.module.css'
import ui from './ui.module.css'

const VIEWERS: Viewer[] = ['R', 'P1', 'P2', 'P3']

interface Props {
  viewers: Settings['viewers']
  onChange(viewers: Settings['viewers']): void
  third: Settings['third']
  sections: Record<Section, boolean>
  /** buttons for the bar over the viewers */
  tools: React.ReactNode
  /** no display or keyboard beside the viewers: they fill the window */
  fill: boolean
  /** keys pressed in the viewers' own window, for the editor */
  onKey(event: KeyboardEvent): void
  children: React.ReactNode
}

/** The monitors, in the main window or in a window of their own, all four in a grid or one at a time */
export default function Viewers({ viewers, onChange, third, sections, tools, fill, onKey, children }: Props): JSX.Element | null {
  const { out, single, showing } = viewers
  const [body, setBody] = useState<HTMLElement | null>(null)
  const latest = useRef({ viewers, onChange, onKey })
  latest.current = { viewers, onChange, onKey }

  useEffect(() => platform.onViewersClosed(() => latest.current.onChange({ ...latest.current.viewers, out: false })), [])

  useEffect(() => {
    if (!out) return
    const own = window.open('about:blank', 'viewers')
    if (!own) return latest.current.onChange({ ...latest.current.viewers, out: false })
    const page = own.document
    page.title = 'BVE-9100 viewers'
    page.documentElement.lang = 'en'
    for (const sheet of document.querySelectorAll<HTMLLinkElement | HTMLStyleElement>('link[rel=stylesheet], style')) {
      const copy = page.importNode(sheet, true)
      if ('href' in sheet) (copy as HTMLLinkElement).href = sheet.href
      page.head.append(copy)
    }
    const key = (event: KeyboardEvent): void => {
      if (event.metaKey || (event.target as HTMLElement).closest?.('input, select, dialog')) return
      event.preventDefault()
      latest.current.onKey(event)
    }
    const ignore = (event: DragEvent): void => event.preventDefault()
    page.addEventListener('keydown', key)
    page.addEventListener('keyup', key)
    page.addEventListener('dragover', ignore)
    page.addEventListener('drop', ignore)
    // a clicked button would take the next Space or Enter
    page.addEventListener('click', (event) => (event.target as HTMLElement).closest('button')?.blur())
    setBody(page.body)
    return () => {
      setBody(null)
      own.close()
    }
  }, [out])

  const available = VIEWERS.filter((viewer) => (viewer === 'R' ? sections.recorder : sections.players))
  const one = available.includes(showing) ? showing : available[0]
  const alone = single || available.length === 1
  const contents = (
    <>
      <header>
        <span className={styles.layouts} role="group" aria-label="Layout">
          <button aria-pressed={single} title="One viewer" onClick={() => onChange({ ...viewers, single: true })}>1</button>
          <button aria-pressed={!single} title="All viewers" onClick={() => onChange({ ...viewers, single: false })}>2×2</button>
        </span>
        <span className={styles.layouts} role="group" aria-label="Viewer shown">
          {available.map((viewer) => (
            <button key={viewer} aria-pressed={single && one === viewer} onClick={() => onChange({ ...viewers, single: true, showing: viewer })}>{viewer === 'P3' ? third : viewer}</button>
          ))}
        </span>
        <span className={ui.spacer} />
        {tools}
        {out ? (
          <button className={styles.dock} onClick={() => onChange({ ...viewers, out: false })}>Back to the main window</button>
        ) : (
          <button className={styles.popOut} title="Viewers in their own window" aria-label="Viewers in their own window" onClick={() => onChange({ ...viewers, out: true })}>
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M7 1h4v4M11 1L6 6M5 2H1v9h9V7" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg>
          </button>
        )}
      </header>
      <main className={alone ? styles.one : styles.grid} data-showing={alone ? one : undefined} data-rows={alone ? 1 : 2} data-fill={out || fill || undefined}>{children}</main>
    </>
  )
  if (!out) return <section className={fill ? styles.viewersFill : styles.viewers} hidden={!available.length} aria-label="Viewers">{contents}</section>
  return body && createPortal(<div className={styles.viewersOut}>{contents}</div>, body)
}
