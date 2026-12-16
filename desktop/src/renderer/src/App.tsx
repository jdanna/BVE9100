import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { DEFAULT_PANEL_MAP, readMap } from '@shared/speedEditor'
import type { DecklinkState, EmulatorState, FloppyState, KeyboardKind, Mixer, Project, Section, Settings, TapeCommand } from '@shared/types'
import AppMenu from './AppMenu'
import DecklinkOutput, { DecklinkButton } from './DecklinkOutput'
import { decklinkFeed } from './decklinkFeed'
import { MixerLink } from './mixerLink'
import ExportTape from './ExportTape'
import FloppyPanel, { FloppyButton } from './FloppyPanel'
import MixerPanel from './MixerPanel'
import Players from './Players'
import { program } from './program'
import Recorder, { TapeTools } from './Recorder'
import { recordTape } from './recordTape'
import { sound } from './sound'
import SpeedEditorPanel, { SpeedEditorButton } from './SpeedEditorPanel'
import { speedEditor } from './speedEditor'
import SwitcherPanel from './SwitcherPanel'
import { tapePlayer } from './tapePlayer'
import Viewers from './Viewers'
import { platform as api } from './platform'
import styles from './App.module.css'
import ui from './ui.module.css'

const MAX_LOG_LINES = 2000
const UNDERRUN_CHECK_MS = 10000
const KEYBOARDS: KeyboardKind[] = ['full', 'mini', 'bbc']
const KEYBOARD_NAMES: Record<KeyboardKind, string> = { full: 'Full', mini: 'Mini', bbc: 'BBC' }
const DISPLAY_SHAPE = 0.612 // height / width of the editor's display
const KEYBOARD_SHAPE = 0.21 // of the full keyboard, until the page tells
const NO_GPI = [false, false, false, false]
const NO_DECKLINK: DecklinkState = { driver: null, devices: [], active: null, error: null, missing: false }
const SECTIONS: [Section, string][] = [['players', 'Players'], ['recorder', 'Recorder'], ['switcher', 'Switcher'], ['mixer', 'Mixer'], ['display', 'Display'], ['keyboard', 'Keyboard'], ['log', 'Log']]

function statusText(state: EmulatorState): string {
  if (state.phase === 'stopped') return 'Stopped'
  if (state.phase === 'stopping') return 'Saving and stopping…'
  if (state.phase === 'starting' || !state.ready) return state.note || 'Booting…'
  if (state.phase === 'external') return `Connected to the emulator on port ${state.port}`
  return state.note ? `Running, ${state.note}` : 'Running'
}

/** px over and under the viewers' pictures in the column: the bar over them, two rows of monitor controls, the switcher and
 *  the mixer at its smallest */
const besidePictures = (switcher: boolean, mixer: boolean, layout: Layout = 'grid', controls = true): number => {
  const rows = controls ? (layout === 'grid' ? 1 + 85 + 75 : 85) : layout === 'grid' ? 1 + 6 + 6 : 6 // a row's controls, or only its padding
  return 34 + rows + (switcher ? 173 : 0) + (mixer ? 264 : 0)
}
type Layout = 'one' | 'pair' | 'grid'

/** How wide the viewers, switcher and mixer are: what the display and keyboard leave when they fill the window's height.
 *  With no display: as wide as two rows of 4:3 viewers need to fill the height. cqw, cqh: the workspace's size. */
function sideWidth(display: boolean, keyboard: number, viewers: boolean, switcher: boolean, mixer: boolean): string {
  if (!display) return viewers ? `clamp(500px, (100cqh - ${besidePictures(switcher, mixer)}px) * 400 / 297 + 33px, 50cqw)` : '500px'
  return `max(500px, 100cqw - (100cqh - 34px) / ${(DISPLAY_SHAPE + keyboard).toFixed(3)})`
}

const MIN_SIDE = 500 // px: the switcher's width
const MIN_EDITOR = 320 // px left to the editor when the divider is dragged

/** The widest the column is of use, as a CSS length: the monitors as large as the column's height allows them. The divider
 *  goes no further left. cqh: the workspace's height. */
function widestColumn(layout: Layout, switcher: boolean, mixer: boolean, controls: boolean): string {
  const fixed = besidePictures(switcher, mixer, layout, controls)
  const tall = `(100cqh - ${fixed}px) / ${layout === 'grid' ? 2 : 1}` // a picture's height
  return layout === 'one' ? `${tall} * 400 / 297 + 16px` : `${tall} * 800 / 297 + 33px`
}

/** The widest the editor's page is: the display and keyboard filling the window's height. The stage pads the rest, so a
 *  wider stage does not make the keyboard taller and the display smaller. */
function editorWidth(display: boolean, keyboard: number): string | undefined {
  return display ? `calc((100cqh - 34px) / ${(DISPLAY_SHAPE + keyboard).toFixed(3)})` : undefined
}

export default function App(): JSX.Element | null {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [state, setState] = useState<EmulatorState | null>(null)
  const [lines, setLines] = useState<string[]>([])
  const [error, setError] = useState('')
  const [keyboardShape, setKeyboardShape] = useState(KEYBOARD_SHAPE)
  // the divider between the editor and the column: the column's width while it is dragged
  const workspace = useRef<HTMLDivElement>(null)
  const [dragged, setDragged] = useState<number | null>(null)
  const columnAt = (x: number): number => {
    const box = workspace.current?.getBoundingClientRect()
    return box ? Math.round(Math.max(MIN_SIDE, Math.min(box.right - x, box.width - MIN_EDITOR))) : MIN_SIDE
  }
  const [sourceKeys, setSourceKeys] = useState(false)
  const [palette, setPalette] = useState(false)
  const [gpi, setGpi] = useState(NO_GPI)
  const [blacking, setBlacking] = useState(false)
  const [asking, setAsking] = useState(false) // the export form is open
  const [exporting, setExporting] = useState<number | null>(null)
  const [exported, setExported] = useState('')
  const [decklink, setDecklink] = useState(NO_DECKLINK)
  const [decklinkForm, setDecklinkForm] = useState(false)
  const [floppy, setFloppy] = useState<FloppyState | null>(null)
  const [floppyOpen, setFloppyOpen] = useState(false)
  const [panel, setPanel] = useState(speedEditor.state)
  const [panelOpen, setPanelOpen] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)
  const logBody = useRef<HTMLDivElement>(null)

  const attempt = (action: Promise<unknown>): void => {
    setError('')
    action.catch((err: Error) => setError(err.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '')))
  }

  useEffect(() => {
    api.loadSettings().then(setSettings)
    api.state().then(setState)
    api.decklink?.state().then(setDecklink)
    api.floppy?.state().then(setFloppy)
    speedEditor.start()
    const off = [
      speedEditor.onState(setPanel),
      api.floppy?.onState(setFloppy) ?? (() => undefined),
      api.decklink?.onState(setDecklink) ?? (() => undefined),
      api.onState(setState),
      api.onLog((added) => setLines((all) => [...all, ...added].slice(-MAX_LOG_LINES))),
      api.onToggle((what) =>
        setSettings((s) => {
          if (!s) return s
          if (what === 'viewers') return { ...s, viewers: { ...s.viewers, out: !s.viewers.out } }
          if (what === 'layout') return { ...s, sections: { ...s.sections, keyboard: true }, keyboard: KEYBOARDS[(KEYBOARDS.indexOf(s.keyboard) + 1) % KEYBOARDS.length] }
          return { ...s, sections: { ...s.sections, [what]: !s.sections[what] } }
        })
      )
    ]
    return () => off.forEach((stop) => stop())
  }, [])

  // The machine is on as soon as the app is open
  const started = useRef(false)
  useEffect(() => {
    if (!state || started.current) return
    started.current = true
    if (state.phase === 'stopped') attempt(api.start())
  }, [state])

  const tellPage = (message: object): void => {
    if (state) frame.current?.contentWindow?.postMessage(message, new URL(api.editorUrl(state), location.href).origin)
  }
  // The emulator's own page draws the display and keyboard; it is told which of them to show
  const showView = useCallback(() => {
    const page = frame.current?.contentWindow
    if (!page || !settings || !state) return
    const { display, keyboard } = settings.sections
    tellPage({ bveView: { screen: display, keyboard: keyboard ? settings.keyboard : 'off' }, bveMapping: panelOpen })
    page.focus() // so typing goes to the editor
  }, [settings, state?.port, panelOpen])

  useEffect(() => {
    if (settings) api.saveSettings(settings)
  }, [settings])
  const { sections: shown, keyboard: layout } = settings ?? {}
  useEffect(() => showView(), [shown, layout, state?.port, panelOpen])

  // The Speed Editor: its keys as the map says; its map is open only while it is there
  const panelMap = settings?.speedEditor
  useEffect(() => speedEditor.setMap(readMap(panelMap) ?? DEFAULT_PANEL_MAP), [panelMap])
  useEffect(() => {
    if (!panel.connected) setPanelOpen(false)
  }, [panel.connected])
  useEffect(() => {
    if (panel.error) setError(panel.error)
  }, [panel.error])

  const link = useRef(new MixerLink((port, command) => api.device(port, command)))
  const mixer = state?.devices.find((d): d is Mixer => d.kind === 'mixer')
  useEffect(() => {
    if (!settings) return
    sound.update(mixer, settings.mixer, state?.monitor ?? -1)
    link.current.sync(state?.ready && mixer ? mixer.port : null, settings.mixer)
  }, [state, settings?.mixer])

  useEffect(() => {
    if (!state || !settings) return
    recordTape.follow(state, settings.tapes)
    tapePlayer.update(state)
    program.update(state)
  }, [state, settings?.tapes])

  // The log says when the sound card ran out of sound (heard as a gap), as the browser counts it
  useEffect(() => {
    let last = sound.underruns()
    if (!last) return
    const timer = setInterval(() => {
      const now = sound.underruns()
      if (!now || !last || now.events === last.events) return
      const line = `Sound: the sound card ran out of sound ${now.events - last.events} times (${Math.round((now.seconds - last.seconds) * 1000)} ms) in the last ${UNDERRUN_CHECK_MS / 1000} s`
      setLines((all) => [...all, line].slice(-MAX_LOG_LINES))
      last = now
    }, UNDERRUN_CHECK_MS)
    return () => clearInterval(timer)
  }, [])

  // The DeckLink plays the saved device from the start, and the recorder's picture while it plays
  const decklinkDevice = settings?.decklink.device
  useEffect(() => {
    if (decklinkDevice === undefined || !api.decklink) return
    const out = api.decklink
    void out.refresh().then(() => out.play(decklinkDevice))
  }, [decklinkDevice])
  useEffect(() => {
    if (decklink.active) decklinkFeed.start()
    else decklinkFeed.stop()
  }, [decklink.active])

  // The form is the recorder's, so that has to show
  const blackTape = (): void => {
    setSettings((s) => s && { ...s, sections: { ...s.sections, recorder: true }, viewers: { ...s.viewers, showing: 'R' } })
    setBlacking(true)
  }

  const latest = useRef(settings)
  latest.current = settings
  /** from the platform's menu bar, or from the top bar's menu where there is none */
  const tapeCommand = useRef((command: TapeCommand): void => {
    const now = latest.current
    if (!now) return
    const { tape, file } = recordTape.state
    if (command === 'undo') recordTape.undo()
    else if (command === 'redo') recordTape.redo()
    else if (command === 'export') setAsking(!!api.exportTape)
    else if (command === 'black') {
      blackTape()
    } else if (command === 'open') {
      attempt(api.openProject().then((opened) => {
        if (!opened) return
        const { project } = opened
        if (recordTape.state.unsaved && !confirm('The tape in the recorder has recordings that are not saved as a project. Replace it?')) return
        recordTape.opened(opened.file, project)
        setSettings((s) => s && { ...s, tapes: project.tapes, mixer: { ...project.mixer, monitor: s.mixer.monitor } })
      }))
    } else {
      const project: Project = { app: 'bve9100', version: 1, tape, tapes: now.tapes, mixer: now.mixer }
      attempt(api.saveProject(project, command === 'save' ? file : null).then((to) => {
        if (to) recordTape.saved(to, tape)
      }))
    }
  })
  useEffect(() => api.onTapeCommand((command) => tapeCommand.current(command)), [])

  // A click outside the emulator's page takes the keyboard from the editor: give it back, unless a field or the File menu wants it
  useEffect(() => {
    const giveBack = (event: MouseEvent): void => {
      if (!(event.target as HTMLElement).closest('input:not([type=range]), select, dialog, [aria-haspopup=menu]')) frame.current?.contentWindow?.focus()
    }
    const ignore = (event: DragEvent): void => event.preventDefault() // a file dropped beside a player
    document.addEventListener('click', giveBack)
    document.addEventListener('dragover', ignore)
    document.addEventListener('drop', ignore)
    return () => {
      document.removeEventListener('click', giveBack)
      document.removeEventListener('dragover', ignore)
      document.removeEventListener('drop', ignore)
    }
  }, [])

  // The emulator's page knows the state of its controls in the bars
  useEffect(() => {
    const heard = (event: MessageEvent): void => {
      if (!frame.current || event.source !== frame.current.contentWindow) return
      const { bveKeyboardShape, bveSourceKeys, bvePalette, bveGpi, bveLamps } = event.data ?? {}
      if (typeof bveKeyboardShape === 'number') setKeyboardShape(bveKeyboardShape)
      if (typeof bveSourceKeys === 'boolean') setSourceKeys(bveSourceKeys)
      if (typeof bvePalette === 'boolean') setPalette(bvePalette)
      if (bvePalette === true) {
        setFloppyOpen(false) // they take the same corner
        setPanelOpen(false)
      }
      if (bveLamps && typeof bveLamps.src === 'number' && typeof bveLamps.dial === 'number') speedEditor.setLamps(bveLamps)
      if (Array.isArray(bveGpi)) setGpi(bveGpi)
    }
    window.addEventListener('message', heard)
    return () => window.removeEventListener('message', heard)
  }, [])

  const pageOn = !!settings && (settings.sections.display || settings.sections.keyboard) && (state?.phase === 'running' || state?.phase === 'external')
  useEffect(() => {
    if (pageOn) return
    setPalette(false)
    setGpi(NO_GPI)
  }, [pageOn])

  useEffect(() => {
    logBody.current?.scrollTo(0, logBody.current.scrollHeight)
  }, [lines, settings?.sections.log])

  if (!settings || !state) return null
  const { sections } = settings
  const live = state.phase === 'running' || state.phase === 'external'
  const stageOn = sections.display || sections.keyboard
  const monitorsOn = sections.players || sections.recorder
  const viewersHere = monitorsOn && !settings.viewers.out
  const panelsOn = sections.switcher || sections.mixer
  const { single, pair } = settings.viewers
  const viewLayout: Layout = single || !sections.recorder || !sections.players ? (single || !sections.players ? 'one' : 'grid') : pair ? 'pair' : 'grid'
  const toggle = (name: Section): void => setSettings({ ...settings, sections: { ...sections, [name]: !sections[name] } })
  // the files on the decks now take the new framing too; recordings keep the one they were made with
  // a deck's Center cut: for its file now and those loaded later; what is on the tape keeps its own
  const centerCut = (port: string, on: boolean): void =>
    setSettings((s) => s && {
      ...s,
      centerCut: { ...s.centerCut, [port]: on },
      tapes: s.tapes[port] ? { ...s.tapes, [port]: { ...s.tapes[port], fit: on ? 'centercut' : 'letterbox' } } : s.tapes
    })

  return (
    <div className={styles.app}>
      <header className={styles.topbar}>
        <div className={styles.left}>
          <div className={styles.inset} style={{ width: api.titleInset }} />
          {!api.menuBar && <AppMenu onCommand={(command) => tapeCommand.current(command)} />}
          {SECTIONS.map(([name, label]) => (
            <Fragment key={name}>
              <button aria-pressed={sections[name]} className={sections[name] ? styles.toggleOn : styles.toggle} onClick={() => toggle(name)}>
                {label}
              </button>
              {name === 'keyboard' && (
                <div className={styles.layouts} role="group" aria-label="Keyboard layout">
                  {KEYBOARDS.map((kind) => (
                    <button key={kind} aria-pressed={sections.keyboard && settings.keyboard === kind}
                      onClick={() => setSettings({ ...settings, keyboard: kind, sections: { ...sections, keyboard: true } })}>
                      {KEYBOARD_NAMES[kind]}
                    </button>
                  ))}
                </div>
              )}
              {name === 'keyboard' && (
                <button className={styles.fkeys} role="switch" aria-checked={sourceKeys} aria-label="F keys select sources" disabled={!pageOn} onClick={() => tellPage({ bveSourceKeys: !sourceKeys })}
                  title="What your computer's F1-F10 keys do: the editor's F1-F8 keys (F9-F12 = PF1-PF4), or the source keys (Esc = R, F1-F6 = P1-P6, F7/F8 = AUX1/AUX2, F9 = BLACK). Shift+Space switches.">
                  <span>F keys</span><i /><span>Source</span>
                </button>
              )}
            </Fragment>
          ))}
        </div>
        <div className={styles.title}>
          <span className={styles.name}>BVE-9100</span>
          <span className={styles.meta}>{statusText(state)}</span>
        </div>
        <div className={styles.right}>
          <button className={styles.onOff} role="switch" aria-checked={settings.autoReels} onClick={() => setSettings({ ...settings, autoReels: !settings.autoReels })}
            title={`Auto name reels ${settings.autoReels ? 'on' : 'off'}: loading a video on P1, P2 or P3 ${settings.autoReels ? 'gives' : 'does not give'} that player's reel on the editor the first 6 letters and digits of the file name. Click to turn it ${settings.autoReels ? 'off' : 'on'}.`}>
            <span>Auto name reels</span><i />
          </button>
          {api.decklink && <DecklinkButton state={decklink} onOpen={() => setDecklinkForm(true)} />}
          <button className={ui.btn} disabled={state.phase === 'starting' || state.phase === 'stopping' || state.phase === 'external'}
            title="Erase the EDL, the setup and the INIT settings, and start the emulator again with the defaults. Asks first."
            onClick={() => attempt(api.reset())}>Reset to defaults</button>
          {state.phase === 'stopped' || state.phase === 'starting' ? (
            <button className={ui.btnPrimary} disabled={state.phase === 'starting'} onClick={() => attempt(api.start())}>
              Start emulator
            </button>
          ) : (
            <button className={ui.btn} disabled={state.phase === 'stopping'} onClick={() => attempt(api.stop())}>
              {state.phase === 'external' ? 'Disconnect' : 'Stop emulator'}
            </button>
          )}
        </div>
      </header>
      {error && (
        <div className={styles.error} role="alert">
          <span>{error}</span>
          <button className={ui.btnSmall} onClick={() => setError('')}>Dismiss</button>
        </div>
      )}
      {decklinkForm && <DecklinkOutput state={decklink} settings={settings.decklink} onClose={() => setDecklinkForm(false)}
        onChange={(change) => setSettings((s) => s && { ...s, decklink: change })} />}
      {asking && api.exportTape && <ExportTape onClose={() => setAsking(false)} onExport={(options) => {
        setExported('')
        setExporting(0)
        attempt(api.exportTape!(recordTape.state.tape, options, setExporting).then((file) => setExported(file ?? '')).finally(() => setExporting(null)))
      }} />}
      {(exporting !== null || exported) && (
        <div className={styles.status} role="status">
          {exporting !== null ? (
            <>
              <span>Exporting the tape… {Math.floor(exporting * 100)}%</span>
              <progress value={exporting} />
              <button className={ui.btnSmall} onClick={() => api.cancelExport()}>Cancel</button>
            </>
          ) : (
            <>
              <span>Exported to {exported}</span>
              <button className={ui.btnSmall} onClick={() => api.showFile(exported)}>Show</button>
              <button className={ui.btnSmall} onClick={() => setExported('')}>Dismiss</button>
            </>
          )}
        </div>
      )}
      <div ref={workspace} className={styles.workspace} data-dragging={dragged !== null || undefined}>
        <main className={styles.stage} hidden={!stageOn}>
          <div className={styles.stageBar}>
            <div className={styles.gpi} role="img" aria-label={`GPI outputs on: ${gpi.flatMap((on, i) => (on ? [i] : [])).join(', ') || 'none'}`} title="GPI outputs 0-3">
              <span>GPI</span>
              {gpi.map((on, i) => <i key={i} className={on ? styles.lit : undefined} />)}
            </div>
            <button className={ui.btnSmall} aria-pressed={palette} disabled={!pageOn} title="Edit the editor's colour palette" onClick={() => tellPage({ bvePalette: true })}>
              Palette
            </button>
            {api.floppy && <FloppyButton state={floppy} open={floppyOpen} onToggle={() => {
              if (!floppyOpen && palette) tellPage({ bvePalette: true }) // closes it: they take the same corner
              if (!floppyOpen) setPanelOpen(false)
              setFloppyOpen(!floppyOpen)
            }} />}
            {panel.connected && <SpeedEditorButton open={panelOpen} onToggle={() => {
              if (!panelOpen && palette) tellPage({ bvePalette: true })
              if (!panelOpen) setFloppyOpen(false)
              setPanelOpen(!panelOpen)
            }} />}
          </div>
          {floppyOpen && floppy && <FloppyPanel state={floppy} onClose={() => setFloppyOpen(false)} onError={attempt} />}
          {panelOpen && <SpeedEditorPanel state={panel} map={readMap(settings.speedEditor) ?? DEFAULT_PANEL_MAP} frame={frame}
            onChange={(map) => setSettings((s) => s && { ...s, speedEditor: map })} onClose={() => setPanelOpen(false)} />}
          {stageOn && (live ? (
            <iframe ref={frame} className={styles.frame} style={{ maxWidth: editorWidth(sections.display, sections.keyboard ? keyboardShape : 0) }} title="Editor display and keyboard" src={api.editorUrl(state)} onLoad={showView} />
          ) : (
            <div className={ui.empty}>{state.phase === 'stopped' ? 'The emulator is stopped.' : statusText(state)}</div>
          ))}
        </main>
        {stageOn && (panelsOn || viewersHere) && (
          <div className={styles.divider} role="separator" aria-orientation="vertical" aria-label="Size of the editor and the monitors" tabIndex={0}
            title="Drag to share the width between the editor and the monitors. Double-click: the editor at its largest."
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              setDragged(columnAt(e.clientX))
            }}
            onPointerMove={(e) => dragged !== null && setDragged(columnAt(e.clientX))}
            onPointerUp={(e) => {
              if (dragged !== null) setSettings((s) => s && { ...s, sideWidth: columnAt(e.clientX) })
              setDragged(null)
            }}
            onDoubleClick={() => setSettings((s) => s && { ...s, sideWidth: null })}
            onKeyDown={(e) => {
              const step = e.key === 'ArrowLeft' ? 20 : e.key === 'ArrowRight' ? -20 : 0
              const now = workspace.current?.querySelector<HTMLElement>('[data-side]')?.offsetWidth
              if (step && now) setSettings((s) => s && { ...s, sideWidth: Math.max(MIN_SIDE, now + step) })
            }} />
        )}
        {/* kept while hidden: the recorder takes its picture and sound from the players */}
        <div className={stageOn ? styles.side : styles.sideAlone} hidden={!panelsOn && !viewersHere} data-side
          style={{ ...(stageOn && { flexBasis: dragged ?? settings.sideWidth
              ? `clamp(${MIN_SIDE}px, ${dragged ?? settings.sideWidth}px, max(${MIN_SIDE}px, min(100cqw - ${MIN_EDITOR}px, ${viewersHere ? widestColumn(viewLayout, sections.switcher, sections.mixer, settings.viewers.controls !== false) : '100cqw'})))`
              : sideWidth(sections.display, sections.keyboard ? keyboardShape : 0, viewersHere, sections.switcher, sections.mixer) }),
            '--pictures': `calc(100cqh - ${besidePictures(sections.switcher, sections.mixer, viewLayout, settings.viewers.controls !== false)}px)` } as React.CSSProperties}>
          <Viewers sections={sections} fill={!stageOn} selected={state.selected} third={settings.third} viewers={settings.viewers} onChange={(viewers) => setSettings((s) => s && { ...s, viewers })}
            tools={<>
              {sections.recorder && <TapeTools state={state} onBlack={blackTape} onExport={api.exportTape && (() => setAsking(true))} />}
            </>}
            onKey={({ type, key, code, shiftKey, ctrlKey, altKey }) => tellPage({ bveKeyboard: { type, key, code, shiftKey, ctrlKey, altKey } })}>
            {sections.recorder && <Recorder state={state} blacking={blacking} onBlacking={setBlacking} send={(port, command) => attempt(api.device(port, command))} />}
            <Players state={state} third={settings.third} centerCut={settings.centerCut} autoReels={settings.autoReels} onCenterCut={centerCut} onThird={(third) => setSettings({ ...settings, third })} tapes={settings.tapes} hidden={!sections.players} send={(port, command) => attempt(api.device(port, command))}
              onTapes={(change) => setSettings((s) => s && { ...s, tapes: change(s.tapes) })} />
          </Viewers>
          {sections.switcher && <SwitcherPanel state={state} send={(port, command) => attempt(api.device(port, command))} />}
          {sections.mixer && <MixerPanel state={state} settings={settings.mixer} tapes={settings.tapes} onChange={(change) => setSettings((s) => s && { ...s, mixer: change(s.mixer) })} />}
        </div>
        {!SECTIONS.some(([name]) => sections[name]) && <div className={ui.empty}>All sections are hidden. Turn one on in the top bar.</div>}
      </div>
      {sections.log && (
        <section className={stageOn || monitorsOn || panelsOn ? styles.log : styles.logOnly}>
          <div className={ui.sectionHeader}>
            Emulator log
            <span className={ui.spacer} />
            <button className={ui.btnSmall} onClick={() => setLines([])}>Clear</button>
          </div>
          <div ref={logBody} className={styles.logBody}>{lines.join('\n')}</div>
        </section>
      )}
    </div>
  )
}
