import { Fragment, useEffect, useRef, useState } from 'react'
import type { TapeCommand } from '@shared/types'
import { platform } from './platform'
import styles from './AppMenu.module.css'
import top from './App.module.css'

const MAC = /Mac|iPhone|iPad/.test(navigator.platform)
const ITEMS: ([TapeCommand, string, string] | null)[] = [
  ['open', 'Open project…', 'O'], ['save', 'Save project', 'S'], ['saveAs', 'Save project as…', 'Shift+S'], ['export', 'Export tape…', 'E'], null,
  ['black', 'Black tape…', 'B'], ['undo', 'Undo last recording', 'Alt+Z'], ['redo', 'Redo recording', 'Alt+Shift+Z']
]

/** The desktop menu's File and Tape commands, for a platform that has no menu bar (Platform.menuBar) */
export default function AppMenu({ onCommand }: { onCommand(command: TapeCommand): void }): JSX.Element {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (event: Event): void => {
      if (!box.current?.contains(event.target as Node) || (event as KeyboardEvent).key === 'Escape') setOpen(false)
    }
    // a click on the editor's page takes the focus from this window
    const close = (): void => setOpen(false)
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', away)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', away)
      window.removeEventListener('blur', close)
    }
  }, [open])
  return (
    <div ref={box} className={styles.menu}>
      <button className={top.toggle} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>File</button>
      {open && (
        <div className={styles.list} role="menu">
          {ITEMS.map((item, i) => item === null ? <hr key={i} /> : item[0] === 'export' && !platform.exportTape ? <Fragment key={i} /> : (
            <button key={item[0]} role="menuitem" onClick={() => {
              setOpen(false)
              onCommand(item[0])
            }}>
              <span>{item[1]}</span><kbd>{MAC ? '⌘' : 'Ctrl+'}{item[2]}</kbd>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
