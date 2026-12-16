import type { EmulatorState, Platform, Section, Settings, TapeCommand, TapeState } from '@shared/types'
import { WebEmulator } from './emulator'
import { WebMedia } from './media'
import { openProject, saveProject } from './projects'
import * as store from './store'

// The Platform of the web version (src/shared/types.ts): what src/preload and src/main do on the desktop, done in the
// page. The emulator runs in a worker (emulator.ts), media files come from the user's computer (media.ts), and the
// settings, the record tape and the machine stay in this browser. What has no browser equivalent is left out: the
// floppy folder, the DeckLink output and the MAXINE!'s live key.

const SETTINGS = 'bve9100-settings'
const KEEP_TAPE_MS = 400
const VIEWERS_CHECK_MS = 500
const MAC = /Mac|iPhone|iPad/.test(navigator.platform)

const DEFAULTS: Settings = {
  sections: { players: true, recorder: true, switcher: true, mixer: true, display: true, keyboard: true, log: false },
  keyboard: 'full',
  tapes: {},
  mixer: { fader: [0, 0, 0, 0], mute: [false, false, false, false], patch: {}, monitor: 0.8 },
  third: 'P3',
  viewers: { out: false, single: false, showing: 'R' },
  decklink: { device: '' },
  autoReels: true,
  centerCut: {},
  sideWidth: null
}
// A phone has room for the editor only, as the web page had before the players came; the top bar turns the rest on
if (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600) {
  DEFAULTS.sections = { players: false, recorder: false, switcher: false, mixer: false, display: true, keyboard: true, log: false }
}

function listeners<T>(): { add(listener: (value: T) => void): () => void; send(value: T): void } {
  const all = new Set<(value: T) => void>()
  return {
    add: (listener) => {
      all.add(listener)
      return () => all.delete(listener)
    },
    send: (value) => all.forEach((listener) => listener(value))
  }
}

const states = listeners<EmulatorState>()
const logs = listeners<string[]>()
const tapeCommands = listeners<TapeCommand>()
const toggles = listeners<Section | 'layout' | 'viewers'>()
const viewersClosed = listeners<void>()

export const emulator = new WebEmulator(states.send, logs.send)
export const media = new WebMedia(({ files, allow }) => showWanted(files, allow))

// ---- the record tape, kept in IndexedDB a moment after each change, and when the page goes away ------------------
let tapeToKeep: TapeState | null = null
let tapeTimer = 0
const keepTapeNow = (): void => {
  clearTimeout(tapeTimer)
  if (tapeToKeep) void store.put('app', 'tape', tapeToKeep).catch((err) => logs.send([`The record tape could not be kept in this browser: ${err}`]))
  tapeToKeep = null
}

addEventListener('pagehide', () => {
  keepTapeNow()
  emulator.save()
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden) emulator.save()
})

// ---- shortcuts: those of the desktop app's menu, also while the editor's page has the keyboard ----------------------
const LETTERS: Record<string, TapeCommand> = { KeyO: 'open', KeyS: 'save', KeyE: 'export', KeyB: 'black' }
const DIGITS: Record<string, Section | 'viewers'> = { Digit1: 'players', Digit2: 'recorder', Digit8: 'switcher', Digit3: 'mixer', Digit4: 'display', Digit5: 'keyboard', Digit6: 'log', Digit7: 'viewers' }
function shortcut(event: KeyboardEvent): boolean {
  if (event.type !== 'keydown' || !(MAC ? event.metaKey : event.ctrlKey) || (MAC && event.ctrlKey)) return false
  let command: TapeCommand | undefined
  if (event.altKey) command = event.code === 'KeyZ' ? (event.shiftKey ? 'redo' : 'undo') : undefined
  else if (event.code === 'KeyS' && event.shiftKey) command = 'saveAs'
  else if (!event.shiftKey) command = LETTERS[event.code]
  if (command === 'export' && !platform.exportTape) command = undefined
  if (command) {
    tapeCommands.send(command)
    return true
  }
  const toggle = event.altKey || event.shiftKey ? undefined : event.code === 'KeyK' ? 'layout' : DIGITS[event.code]
  if (toggle) toggles.send(toggle)
  return !!toggle
}
document.addEventListener('keydown', (event) => {
  if (!shortcut(event)) return
  event.preventDefault()
  event.stopPropagation()
}, true)
window.bveShortcut = shortcut
window.bveRequest = (method, path, body) => emulator.request(method, path, body)

// ---- the viewers' own window: a pop-up, watched so that closing it puts the viewers back in the page --------------
const open = window.open.bind(window)
window.open = (url?: string | URL, target?: string, features?: string): Window | null => {
  const opened = open(url, target, features)
  if (opened && target === 'viewers') {
    const timer = setInterval(() => {
      if (!opened.closed) return
      clearInterval(timer)
      viewersClosed.send()
    }, VIEWERS_CHECK_MS)
    addEventListener('pagehide', () => opened.close())
  }
  return opened
}

// ---- the bar that asks for the media files used before ------------------------------------------------------------
let bar: HTMLDivElement | null = null
function showWanted(files: string[], allow: boolean): void {
  if (!files.length) {
    bar?.remove()
    bar = null
    return
  }
  if (!bar) {
    bar = document.createElement('div')
    bar.className = 'webWanted'
    bar.setAttribute('role', 'alert')
    document.body.append(bar)
  }
  bar.replaceChildren()
  const text = document.createElement('span')
  text.textContent = `${files.length === 1 ? 'This file was' : 'These files were'} used before: ${files.join(', ')}. ${allow ? `Allow this page to read ${files.length === 1 ? 'it' : 'them'} again, or find ${files.length === 1 ? 'it' : 'them'}.` : `Find ${files.length === 1 ? 'it' : 'them'} again to play ${files.length === 1 ? 'it' : 'them'}.`}`
  const button = (label: string, primary: boolean, action: () => Promise<void> | void): void => {
    const b = document.createElement('button')
    b.textContent = label
    b.className = primary ? 'primary' : ''
    b.onclick = () => void Promise.resolve(action()).catch((err: Error) => logs.send([err.message]))
    bar!.append(b)
  }
  bar.append(text)
  if (allow) button('Allow access', true, () => media.allow())
  button('Find files…', !allow, () => media.find())
  button('Not now', false, () => media.dismiss())
}

export const platform: Platform = {
  titleInset: 0,
  menuBar: false,
  editorUrl: () => __EDITOR_URL__,
  edits: () => emulator.edits(),
  loadSettings: async () => {
    let saved: Partial<Settings> = {}
    try {
      saved = JSON.parse(localStorage.getItem(SETTINGS) ?? '{}')
    } catch {
      // the defaults
    }
    return { ...DEFAULTS, ...saved, sections: { ...DEFAULTS.sections, ...saved.sections }, mixer: { ...DEFAULTS.mixer, ...saved.mixer }, viewers: { ...DEFAULTS.viewers, ...saved.viewers }, decklink: DEFAULTS.decklink, centerCut: { ...saved.centerCut } }
  },
  saveSettings: (settings) => {
    try {
      localStorage.setItem(SETTINGS, JSON.stringify(settings))
    } catch {
      // the browser keeps nothing (private window, say)
    }
  },
  state: async () => emulator.state,
  start: () => emulator.start(),
  stop: () => emulator.stop(),
  reset: async () => {
    if (!confirm('Reset the editor to its defaults?\n\nThis erases the EDL, the setup and the INIT settings that this browser keeps, then starts the emulator again.')) return false
    await emulator.reset()
    return true
  },
  device: (port, command) => emulator.device(port, command),
  key: (code) => emulator.key(code),
  dial: (counts) => emulator.dial(counts),
  pickMedia: () => media.pick(),
  dropMedia: (file) => media.drop(file),
  openMedia: (key) => media.open(key),
  makePreview: (key) => media.makePreview(key),
  makeKeyPreview: async () => {
    throw new Error('The web version has no MAXINE! key.')
  },
  keyStream: '',
  connectKey: () => undefined,
  onKeyState: () => () => undefined,
  beginKey: () => undefined,
  endKey: async () => null,
  onState: states.add,
  onLog: logs.add,
  loadTape: async () => (await store.get<TapeState>('app', 'tape').catch(() => undefined)) ?? null,
  keepTape: (state) => {
    tapeToKeep = state
    clearTimeout(tapeTimer)
    tapeTimer = window.setTimeout(keepTapeNow, KEEP_TAPE_MS)
  },
  openProject,
  saveProject,
  cancelExport: () => undefined,
  showFile: () => undefined,
  onTapeCommand: tapeCommands.add,
  onToggle: toggles.add,
  onViewersClosed: viewersClosed.add
}
