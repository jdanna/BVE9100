import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import type { DecklinkState, EmulatorState, KeyboardKind, Mixer, Project, Section, Settings } from '@shared/types'
import DecklinkOutput, { DecklinkButton } from './DecklinkOutput'
import { decklinkFeed } from './decklinkFeed'
import { MixerLink } from './mixerLink'
import ExportTape from './ExportTape'
import MixerPanel from './MixerPanel'
import Players from './Players'
import { program } from './program'
import Recorder, { TapeTools } from './Recorder'
import { recordTape } from './recordTape'
import { sound } from './sound'
import SwitcherPanel from './SwitcherPanel'
import { tapePlayer } from './tapePlayer'
import Viewers from './Viewers'
import { platform as api } from './platform'
import styles from './App.module.css'
import ui from './ui.module.css'

const MAX_LOG_LINES = 2000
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
  if (state.phase === 'starting' || !state.ready) return 'Booting…'
  return state.phase === 'external' ? `Connected to the emulator on port ${state.port}` : 'Running'
}

/** px over and under the viewers' pictures in the column: the bar over them, two rows of monitor controls, the switcher and
 *  the mixer at its smallest */
const besidePictures = (switcher: boolean, mixer: boolean): number => 34 + 1 + 85 + 75 + (switcher ? 185 : 0) + (mixer ? 264 : 0)

/** px of the mixer's bar left of the display, over the keyboard */
const MIXER_BAR = 256

/** How wide the viewers and switcher (and the mixer, without the display) are: what the stage leaves. The stage is as wide
 *  as the display and keyboard need to fill the window's height, and the mixer's bar left of the display when it is there:
 *  stage = bar + display, display = (height - stage * keyboard) / DISPLAY_SHAPE. With no display: as wide as two rows of 4:3
 *  viewers need to fill the height. cqw, cqh: the workspace's size. */
function sideWidth(display: boolean, keyboard: number, viewers: boolean, switcher: boolean, mixer: boolean, bar: number): string {
  if (!display) return viewers ? `clamp(500px, (100cqh - ${besidePictures(switcher, mixer)}px) * 400 / 297 + 33px, 50cqw)` : '500px'
  const stage = `(${bar}px + (100cqh - 34px) / ${DISPLAY_SHAPE}) / ${(1 + keyboard / DISPLAY_SHAPE).toFixed(4)}`
  return `max(500px, 100cqw - ${stage})`
}

export default function App(): JSX.Element | null {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [state, setState] = useState<EmulatorState | null>(null)
  const [lines, setLines] = useState<string[]>([])
  const [error, setError] = useState('')
  const [keyboardShape, setKeyboardShape] = useState(KEYBOARD_SHAPE)
  // the display's row in the editor's page, where the mixer's bar goes
  const [screenArea, setScreenArea] = useState<{ top: number; height: number } | null>(null)
  const [sourceKeys, setSourceKeys] = useState(false)
  const [palette, setPalette] = useState(false)
  const [gpi, setGpi] = useState(NO_GPI)
  const [blacking, setBlacking] = useState(false)
  const [asking, setAsking] = useState(false) // the export form is open
  const [exporting, setExporting] = useState<number | null>(null)
  const [exported, setExported] = useState('')
  const [decklink, setDecklink] = useState(NO_DECKLINK)
  const [decklinkForm, setDecklinkForm] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)
  const logBody = useRef<HTMLDivElement>(null)

  const attempt = (action: Promise<void>): void => {
    setError('')
    action.catch((err: Error) => setError(err.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '')))
  }

  useEffect(() => {
    api.loadSettings().then(setSettings)
    api.state().then(setState)
    api.decklink?.state().then(setDecklink)
    const off = [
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
    const { display, keyboard, mixer } = settings.sections
    tellPage({ bveView: { screen: display, keyboard: keyboard ? settings.keyboard : 'off', left: display && mixer ? MIXER_BAR : 0 } })
    page.focus() // so typing goes to the editor
  }, [settings, state?.port])

  useEffect(() => {
    if (settings) api.saveSettings(settings)
  }, [settings])
  const { sections: shown, keyboard: layout } = settings ?? {}
  useEffect(() => showView(), [shown, layout, state?.port])

  const link = useRef(new MixerLink((port, command) => api.device(port, command)))
  const mixer = state?.devices.find((d): d is Mixer => d.kind === 'mixer')
  useEffect(() => {
    if (!settings) return
    sound.update(mixer, settings.mixer)
    link.current.sync(state?.ready && mixer ? mixer.port : null, settings.mixer)
  }, [state, settings?.mixer])

  useEffect(() => {
    if (!state || !settings) return
    recordTape.follow(state, settings.tapes)
    tapePlayer.update(state)
    program.update(state)
  }, [state, settings?.tapes])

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
  useEffect(() =>
    api.onTapeCommand((command) => {
      const now = latest.current
      if (!now) return
      const { tape, file } = recordTape.state
      if (command === 'undo') recordTape.undo()
      else if (command === 'redo') recordTape.redo()
      else if (command === 'export') setAsking(true)
      else if (command === 'black') {
        blackTape()
      } else if (command === 'open') {
        attempt(api.openProject().then((opened) => {
          if (!opened) return
          const { project } = opened
          if (recordTape.state.unsaved && !confirm('The tape in the recorder has recordings that are not saved as a project. Replace it?')) return
          recordTape.opened(opened.file, project)
          setSettings((s) => s && { ...s, tapes: project.tapes, mixer: { ...project.mixer, monitor: s.mixer.monitor, pair: s.mixer.pair } })
        }))
      } else {
        const project: Project = { app: 'bve9100', version: 1, tape, tapes: now.tapes, mixer: now.mixer }
        attempt(api.saveProject(project, command === 'save' ? file : null).then((to) => {
          if (to) recordTape.saved(to, tape)
        }))
      }
    }), [])

  // A click outside the emulator's page takes the keyboard from the editor: give it back, unless a field wants it
  useEffect(() => {
    const giveBack = (event: MouseEvent): void => {
      if (!(event.target as HTMLElement).closest('input:not([type=range]), select, dialog')) frame.current?.contentWindow?.focus()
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
      const { bveKeyboardShape, bveScreenArea, bveSourceKeys, bvePalette, bveGpi } = event.data ?? {}
      if (typeof bveKeyboardShape === 'number') setKeyboardShape(bveKeyboardShape)
      if (typeof bveScreenArea?.height === 'number') setScreenArea(bveScreenArea)
      if (typeof bveSourceKeys === 'boolean') setSourceKeys(bveSourceKeys)
      if (typeof bvePalette === 'boolean') setPalette(bvePalette)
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
  // the mixer goes in a bar left of the display, over the keyboard, when the display is there; else under the switcher
  const mixerDocked = sections.mixer && sections.display && live && !!screenArea?.height
  const mixerPanel = (docked: boolean): JSX.Element => (
    <MixerPanel state={state} settings={settings.mixer} tapes={settings.tapes} docked={docked} onChange={(change) => setSettings((s) => s && { ...s, mixer: change(s.mixer) })} />
  )
  const panelsOn = sections.switcher || (sections.mixer && !mixerDocked)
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
          {api.decklink && <DecklinkButton state={decklink} onOpen={() => setDecklinkForm(true)} />}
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
      {asking && <ExportTape onClose={() => setAsking(false)} onExport={(options) => {
        setExported('')
        setExporting(0)
        attempt(api.exportTape(recordTape.state.tape, options, setExporting).then((file) => setExported(file ?? '')).finally(() => setExporting(null)))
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
      <div className={styles.workspace}>
        <main className={styles.stage} hidden={!stageOn}>
          <div className={styles.stageBar}>
            <div className={styles.gpi} role="img" aria-label={`GPI outputs on: ${gpi.flatMap((on, i) => (on ? [i] : [])).join(', ') || 'none'}`} title="GPI outputs 0-3">
              <span>GPI</span>
              {gpi.map((on, i) => <i key={i} className={on ? styles.lit : undefined} />)}
            </div>
            <button className={ui.btnSmall} aria-pressed={palette} disabled={!pageOn} title="Edit the editor's colour palette" onClick={() => tellPage({ bvePalette: true })}>
              Palette
            </button>
          </div>
          {stageOn && (live ? (
            <iframe ref={frame} className={styles.frame} title="Editor display and keyboard" src={api.editorUrl(state)} onLoad={showView} />
          ) : (
            <div className={ui.empty}>{state.phase === 'stopped' ? 'The emulator is stopped.' : statusText(state)}</div>
          ))}
          {mixerDocked && (
            <div className={styles.mixerDock} style={{ top: 34 + screenArea.top, height: screenArea.height, width: MIXER_BAR }}>
              {mixerPanel(true)}
            </div>
          )}
        </main>
        {/* kept while hidden: the recorder takes its picture and sound from the players */}
        <div className={stageOn ? styles.side : styles.sideAlone} hidden={!panelsOn && !viewersHere}
          style={{ ...(stageOn && { flexBasis: sideWidth(sections.display, sections.keyboard ? keyboardShape : 0, viewersHere, sections.switcher, sections.mixer, sections.mixer && sections.display ? MIXER_BAR : 0) }),
            '--pictures': `calc(100cqh - ${besidePictures(sections.switcher, sections.mixer && !mixerDocked)}px)` } as React.CSSProperties}>
          <Viewers sections={sections} fill={!stageOn} third={settings.third} viewers={settings.viewers} onChange={(viewers) => setSettings((s) => s && { ...s, viewers })}
            tools={<>
              {sections.recorder && <TapeTools state={state} onBlack={blackTape} onExport={() => setAsking(true)} />}
            </>}
            onKey={({ type, key, code, shiftKey, ctrlKey, altKey }) => tellPage({ bveKeyboard: { type, key, code, shiftKey, ctrlKey, altKey } })}>
            {sections.recorder && <Recorder state={state} blacking={blacking} onBlacking={setBlacking} send={(port, command) => attempt(api.device(port, command))} />}
            <Players state={state} third={settings.third} centerCut={settings.centerCut} onCenterCut={centerCut} onThird={(third) => setSettings({ ...settings, third })} tapes={settings.tapes} hidden={!sections.players} send={(port, command) => attempt(api.device(port, command))}
              onTapes={(change) => setSettings((s) => s && { ...s, tapes: change(s.tapes) })} />
          </Viewers>
          {sections.switcher && <SwitcherPanel state={state} send={(port, command) => attempt(api.device(port, command))} />}
          {sections.mixer && !mixerDocked && mixerPanel(false)}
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
