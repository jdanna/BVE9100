import { useEffect, useRef, useState, type RefObject } from 'react'
import { DEFAULT_PANEL_MAP, PANEL_KEYS, PANEL_SIZE, PANEL_WELLS, WHEEL, type EditorKey, type PanelMap } from '@shared/speedEditor'
import app from './App.module.css'
import styles from './SpeedEditorPanel.module.css'
import { speedEditor, type SpeedEditorState } from './speedEditor'
import ui from './ui.module.css'

interface Drag {
  key: EditorKey
  x: number
  y: number
  over: string | null
}
const pct = (v: number, of: number): string => `${(v * 100) / of}%`
const place = (b: { x: number; y: number; w: number; h: number }): React.CSSProperties =>
  ({ left: pct(b.x, PANEL_SIZE.w), top: pct(b.y, PANEL_SIZE.h), width: pct(b.w, PANEL_SIZE.w), height: pct(b.h, PANEL_SIZE.h) })
const LOOK = { black: styles.black, white: styles.white, red: styles.red }

/** In the stage bar, right of Palette, while a Speed Editor is connected: opens its map */
export function SpeedEditorButton({ open, onToggle }: { open: boolean; onToggle(): void }): JSX.Element {
  return (
    <button className={`${ui.btnSmall} ${app.decklink}`} aria-pressed={open} aria-expanded={open} title="Speed Editor: what its keys do on the editor" onClick={onToggle}>
      <i className={app.lampOn} />Speed Editor
    </button>
  )
}

interface Props {
  state: SpeedEditorState
  map: PanelMap
  /** the editor's page: its keys are dragged from there */
  frame: RefObject<HTMLIFrameElement>
  onChange(map: PanelMap): void
  onClose(): void
}

/**
 * The Speed Editor's keys and what each does on the editor. A key of the editor's keyboard, dragged from its page onto a
 * key here, is what that key does when pressed. Or choose a key here (or press it on the panel) and click a key of the
 * keyboard. The editor's page sends the drag (ui/index.html, bveDrag).
 */
export default function SpeedEditorPanel({ state, map, frame, onChange, onClose }: Props): JSX.Element {
  const [chosen, setChosen] = useState('FULL_VIEW')
  const [held, setHeld] = useState<Set<string>>(new Set())
  const [drag, setDrag] = useState<Drag | null>(null)
  const dragged = useRef<EditorKey | null>(null)
  const [lamps, setLamps] = useState(speedEditor.panelLit)
  useEffect(() => speedEditor.onLamps(setLamps), [])

  const put = (id: string, key: EditorKey | undefined): void => {
    if (key) onChange({ ...map, [id]: key })
    else {
      const { [id]: _, ...rest } = map
      onChange(rest)
    }
  }

  // The panel's own keys choose the key here, and show which they are
  useEffect(() => {
    speedEditor.setMapping(true)
    const off = speedEditor.onKey(({ type, id }) => {
      setHeld((h) => {
        const now = new Set(h)
        if (type === 'down') now.add(id)
        else now.delete(id)
        return now
      })
      if (type === 'down') setChosen(id)
    })
    return () => {
      off()
      speedEditor.setMapping(false)
    }
  }, [])

  // Keys from the editor's page: a click, or a drag that ends here. The page tells where the pointer is while it is over
  // the page; over this window, this window sees it. It is let go over either.
  useEffect(() => {
    const target = (x: number, y: number): string | null =>
      document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-panel-key]')?.dataset.panelKey ?? null
    const inWindow = (x: number, y: number): { x: number; y: number } => {
      const f = frame.current!
      const box = f.getBoundingClientRect()
      return { x: box.left + f.clientLeft + x, y: box.top + f.clientTop + y }
    }
    const moved = (key: EditorKey, x: number, y: number): void => {
      dragged.current = key
      const at = target(x, y)
      setDrag({ key, x, y, over: at })
    }
    const dropped = (x: number, y: number): void => {
      const key = dragged.current
      dragged.current = null
      setDrag(null)
      const at = key && target(x, y)
      if (!key || !at) return
      put(at, key)
      setChosen(at)
    }
    const heard = (event: MessageEvent): void => {
      if (!frame.current || event.source !== frame.current.contentWindow || !event.data) return
      const { bveMapKey, bveDrag, bveDrop } = event.data as { bveMapKey?: EditorKey; bveDrag?: Drag; bveDrop?: Drag | null }
      if (bveMapKey) put(chosen, bveMapKey)
      if (bveDrag) {
        const at = inWindow(bveDrag.x, bveDrag.y)
        moved(bveDrag.key, at.x, at.y)
      }
      if (bveDrop) {
        const at = inWindow(bveDrop.x, bveDrop.y)
        dropped(at.x, at.y)
      } else if (bveDrop === null) dropped(-1, -1)
    }
    const move = (e: PointerEvent): void => {
      if (dragged.current) moved(dragged.current, e.clientX, e.clientY)
    }
    const up = (e: PointerEvent): void => {
      if (dragged.current) dropped(e.clientX, e.clientY)
    }
    const escape = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && dragged.current) dropped(-1, -1)
    }
    window.addEventListener('message', heard)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('message', heard)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('keydown', escape)
    }
  })

  const current = PANEL_KEYS.find((k) => k.id === chosen)!
  const mapped = map[chosen]
  return (
    <section className={styles.panel} aria-label="Speed Editor">
      <header className={styles.head}>
        <h2>Speed Editor <span className={app.dialogMeta}>{state.connected ? 'connected' : 'not connected'}</span></h2>
        <button className={styles.close} aria-label="Close" title="Close" onClick={onClose}>×</button>
      </header>
      <div className={styles.picture} style={{ aspectRatio: `${PANEL_SIZE.w} / ${PANEL_SIZE.h}` }}>
        <div className={styles.name}>DAVINCI RESOLVE <span>SPEED EDITOR</span></div>
        {PANEL_WELLS.map((w, i) => <div key={i} className={styles.well} style={place(w)} />)}
        {PANEL_KEYS.map((k) => {
          const b = map[k.id]
          const lit = (k.led !== undefined && lamps.keys & (1 << k.led)) || (k.wheelLed !== undefined && lamps.wheel & (1 << k.wheelLed))
          const classes = [styles.key, k.look && LOOK[k.look], k.id === chosen && styles.chosen, held.has(k.id) && styles.down, drag?.over === k.id && styles.over, !b && styles.free]
          return (
            <button key={k.id} data-panel-key={k.id} className={classes.filter(Boolean).join(' ')} aria-pressed={k.id === chosen} style={place(k)}
              title={`${k.label.replace('\n', ' ')}${b ? `: ${b.label}` : ''}`}
              onClick={() => setChosen(k.id)}>
              {(k.led !== undefined || k.wheelLed !== undefined) && <i className={lit ? styles.ledOn : styles.led} />}
              <span className={styles.legend}>{k.label}</span>
              <span className={styles.fn}>{b?.label ?? ''}</span>
              {k.sub && <span className={styles.sub}>{k.sub}</span>}
            </button>
          )
        })}
        <div className={styles.wheel} style={place({ x: WHEEL.x - WHEEL.r, y: WHEEL.y - WHEEL.r, w: 2 * WHEEL.r, h: 2 * WHEEL.r })}>
          <i />
          <span>search dial</span>
        </div>
      </div>
      <div className={styles.detail}>
        <span className={styles.which}>{current.label.replace('\n', ' ')}</span>
        <span className={styles.slot}>{mapped?.label ?? '—'}</span>
        <button className={ui.btnSmall} disabled={!mapped} onClick={() => put(chosen, undefined)}>Clear</button>
        <span className={ui.spacer} />
        <button className={ui.btnSmall} title="The keys as they were at first" onClick={() => onChange(DEFAULT_PANEL_MAP)}>Defaults</button>
      </div>
      <p className={styles.hint}>
        Drag a key of the editor's keyboard onto a key here. Or choose a key here, or press it on the Speed Editor, then click a key of the
        keyboard. Hold SHIFT or CTRL for a key's SHIFT or CTRL function, such as CTRL+REC. The search dial follows SHTL, JOG and DMC.
      </p>
      {drag && <div className={styles.ghost} style={{ left: drag.x, top: drag.y }}>{drag.key.label}</div>}
    </section>
  )
}
