import { app, BrowserWindow, dialog, ipcMain, Menu, screen, shell } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { basename, dirname, join, resolve } from 'path'
import type { ExportOptions, Project, RecordTape, Section, Settings, TapeCommand, TapeState } from '@shared/types'
import { DecklinkOut } from './decklink'
import { Emulator, type Places } from './emulator'
import { Export } from './exporter'
import { FloppyDrive } from './floppy'
import { KeyFeed } from './keyFeed'
import { addToMenu } from './linuxMenu'
import { MEDIA_EXTENSIONS, MediaFiles, registerMediaScheme } from './media'
import { Panel } from './panel'

const APP_NAME = 'BVE-9100'
app.setName(APP_NAME)
registerMediaScheme()
// Tests use a folder of their own
if (process.env['BVE_USER_DATA']) app.setPath('userData', process.env['BVE_USER_DATA'])

const EXE = process.platform === 'win32' ? '.exe' : ''
const root = process.env['BVE_ROOT'] ?? resolve(app.getAppPath(), '..')
const inside = join(process.resourcesPath, 'emulator')
const PLACES: Places = app.isPackaged
  ? {
      binary: join(inside, `bve9100${EXE}`), ui: join(inside, 'ui'), boot: join(inside, 'machine/rms.abs'), diskA: join(inside, 'machine/a.img'), diskB: join(inside, 'machine/b.img'),
      memory: join(inside, 'machine/sram.bin'), run: join(app.getPath('userData'), 'machine')
    }
  : {
      binary: join(root, `build/bve9100${EXE}`), ui: join(root, 'ui'), boot: join(root, 'work/raw/rms.abs'), diskA: join(root, 'work/sys1.img'), diskB: join(root, 'work/sys2.img'),
      memory: join(root, 'web/defaults/sram.bin'), run: join(root, 'work/run')
    }
// The DeckLink output's program, beside the emulator
const DECKLINK = app.isPackaged ? join(inside, `bve-decklink${EXE}`) : join(root, `build/bve-decklink${EXE}`)
const ICON = process.platform === 'linux' && app.isPackaged ? { icon: join(process.resourcesPath, 'icon.png') } : {} // the others have it in the program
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

const file = (name: string): string => join(app.getPath('userData'), name)
function readJson<T>(name: string): Partial<T> {
  try {
    return JSON.parse(readFileSync(file(name), 'utf8'))
  } catch {
    return {}
  }
}
function writeJson(name: string, value: unknown): void {
  mkdirSync(app.getPath('userData'), { recursive: true })
  replaceFile(file(name), JSON.stringify(value, null, 2))
}
/** Never leaves half a file, whatever happens meanwhile */
function replaceFile(path: string, text: string): void {
  const part = `${path}.part`
  writeFileSync(part, text)
  renameSync(part, path)
}

const PROJECT_FILES = [{ name: 'BVE-9100 project', extensions: ['bveproj'] }]
function readProject(path: string): Project {
  let project: Project | null = null
  try {
    project = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    // said below
  }
  if (project?.app !== 'bve9100' || !Array.isArray(project.tape?.recordings)) throw new Error(`${basename(path)} is not a BVE-9100 project.`)
  if (project.version !== 1) throw new Error(`${basename(path)} was saved by a newer version of this app.`)
  return project
}

function windowBounds(name: string, usual: Electron.Size, least: Electron.Size): Partial<Electron.Rectangle> {
  const saved = readJson<Electron.Rectangle>(name)
  const size = { width: Math.max(saved.width || usual.width, least.width), height: Math.max(saved.height || usual.height, least.height) }
  const { x, y } = saved
  if (x === undefined || y === undefined) return size
  // a position on a monitor that has since gone would open off-screen
  const visible = screen.getAllDisplays().some(({ workArea: a }) => x < a.x + a.width - 40 && x + size.width > a.x + 40 && y >= a.y - 20 && y < a.y + a.height - 40)
  return visible ? { ...size, x, y } : size
}

let emulator: Emulator
let floppy: FloppyDrive | null = null
/** What the editor wrote to the floppy goes to its folder before the emulator stops */
const stopEmulator = async (): Promise<void> => {
  await floppy?.sync().catch(() => undefined)
  await emulator.stop()
}
let decklink: DecklinkOut | null = null
let panel: Panel | null = null
let media: MediaFiles
let quitting = false
let exporting: Export | null = null

function createWindow(): void {
  const win = new BrowserWindow({
    ...windowBounds('window.json', { width: 1500, height: 1000 }, { width: 1040, height: 640 }),
    minWidth: 1040,
    minHeight: 640,
    backgroundColor: '#1a1a1a',
    title: APP_NAME,
    ...ICON,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    show: false,
    // the players and the mixer go on while other windows cover this one
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false }
  })
  const send = (channel: string, value: unknown): void => {
    if (!win.isDestroyed()) win.webContents.send(channel, value)
  }
  win.on('ready-to-show', () => win.show())
  const keepBounds = (of: BrowserWindow, name: string): void => {
    if (!of.isMinimized() && !of.isFullScreen()) writeJson(name, of.getBounds())
  }
  let viewers: BrowserWindow | null = null
  let closing = false // the viewers' window goes with this one, and is open again next time
  app.on('before-quit', () => (closing = true))
  win.on('close', () => {
    keepBounds(win, 'window.json')
    closing = true
    viewers?.close()
  })
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  // Only the viewers' window, which the page opens and fills itself (Viewers.tsx)
  win.webContents.setWindowOpenHandler(({ url, frameName }) =>
    url === 'about:blank' && frameName === 'viewers'
      ? { action: 'allow', overrideBrowserWindowOptions: { ...ICON, ...windowBounds('viewers.json', { width: 1120, height: 800 }, { width: 480, height: 360 }), minWidth: 480, minHeight: 360, backgroundColor: '#1a1a1a', title: `${APP_NAME} viewers`, titleBarStyle: 'default', show: true } }
      : { action: 'deny' })
  win.webContents.on('did-create-window', (child) => {
    viewers = child
    child.webContents.on('will-navigate', (event) => event.preventDefault())
    child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    child.on('close', () => keepBounds(child, 'viewers.json'))
    child.on('closed', () => {
      if (viewers !== child) return
      viewers = null
      if (!closing) send('viewers:closed', null)
    })
  })

  emulator = new Emulator(PLACES, (state) => send('state', state), (lines) => send('log', lines))
  ipcMain.handle('settings:load', (): Settings => {
    const saved = readJson<Settings>('settings.json')
    return { ...DEFAULTS, ...saved, sections: { ...DEFAULTS.sections, ...saved.sections }, mixer: { ...DEFAULTS.mixer, ...saved.mixer }, decklink: { device: saved.decklink?.device ?? DEFAULTS.decklink.device },
      // one setting for all decks before 1.4
      centerCut: typeof saved.centerCut === 'boolean' ? { B: saved.centerCut, C: saved.centerCut, D: saved.centerCut } : { ...saved.centerCut } }
  })
  ipcMain.on('settings:save', (_, settings: Settings) => writeJson('settings.json', settings))
  ipcMain.handle('emulator:state', () => emulator.state)
  ipcMain.handle('emulator:start', () => emulator.start())
  ipcMain.handle('emulator:stop', () => stopEmulator())
  ipcMain.handle('emulator:reset', async (event): Promise<boolean> => {
    if (emulator.state.phase === 'external') throw new Error('The app is connected to an emulator that it did not start: it cannot reset that one.')
    const win = BrowserWindow.fromWebContents(event.sender)
    const options = {
      type: 'warning' as const, buttons: ['Cancel', 'Reset'], defaultId: 0, cancelId: 0, message: 'Reset the editor to its defaults?',
      detail: 'This erases the EDL, the setup and the INIT settings (the memory and the EEPROM), then starts the emulator again. A copy of the memory goes to backups.'
    }
    const { response } = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
    if (response !== 1) return false
    await stopEmulator()
    emulator.wipe()
    await emulator.start()
    return true
  })
  ipcMain.handle('emulator:edits', () => emulator.edits())
  ipcMain.handle('emulator:key', (_, code: string) => emulator.key(code))
  ipcMain.handle('emulator:dial', (_, counts: number) => emulator.dial(counts))
  ipcMain.handle('emulator:device', (_, port: string, command: string) => emulator.device(port, command))

  const drive = new FloppyDrive(join(PLACES.run, 'floppy-b.img'), {
    port: () => {
      const { phase, ready, port } = emulator.state
      return ready && (phase === 'running' || phase === 'external') ? port : null
    },
    trash: (path) => shell.trashItem(path),
    load: () => readJson<{ folder: string; inserted: boolean }>('floppy.json'),
    save: (value) => writeJson('floppy.json', value)
  }, (state) => send('floppy:state', state))
  floppy = drive
  ipcMain.handle('floppy:state', () => drive.state)
  ipcMain.handle('floppy:pick', async () => {
    const { filePaths } = await dialog.showOpenDialog(win, { title: 'Folder for the floppy in drive B', properties: ['openDirectory', 'createDirectory'], defaultPath: drive.state.folder ?? app.getPath('documents') })
    if (filePaths[0]) await drive.choose(filePaths[0])
  })
  ipcMain.handle('floppy:insert', () => drive.insert())
  ipcMain.handle('floppy:eject', () => drive.eject())
  ipcMain.on('floppy:reveal', () => drive.state.folder && void shell.openPath(drive.state.folder))

  decklink = new DecklinkOut(DECKLINK, (state) => send('decklink:state', state), (lines) => send('log', lines))
  if (decklink.state.missing) send('log', [`bve-decklink is missing, so there is no DeckLink output. ${app.isPackaged ? 'Install the app again.' : 'Run npm run build:desktop.'}`])
  const out = decklink
  ipcMain.handle('decklink:state', () => out.state)
  ipcMain.handle('decklink:refresh', () => out.refresh())
  ipcMain.handle('decklink:play', (_, device: string) => out.play(device))
  ipcMain.on('decklink:frame', (_, picture: Uint8Array, age: number) => out.frame(picture, age))
  ipcMain.on('decklink:sound', (_, pcm: Int32Array, lead: number) => out.sound(pcm, lead))

  const speedEditor = new Panel((state) => send('panel:state', state), (report) => send('panel:report', report), (lines) => send('log', lines))
  panel = speedEditor
  void speedEditor.start()
  ipcMain.handle('panel:state', () => speedEditor.state)
  ipcMain.handle('panel:setFeature', (_, report: number[]) => speedEditor.setFeature(report))
  ipcMain.handle('panel:getFeature', (_, id: number, length: number) => speedEditor.getFeature(id, length))
  ipcMain.handle('panel:write', (_, report: number[]) => speedEditor.write(report))

  const key = new KeyFeed(process.env['BVE_USER_DATA'] ? file('keys') : join(app.getPath('videos'), 'BVE-9100 keys'), (state) => send('key:state', state))
  ipcMain.on('key:connect', (_, on: boolean) => {
    key.connect(on)
    send('key:state', key.state)
  })
  ipcMain.on('key:begin', (_, since: number) => key.begin(since))
  ipcMain.handle('key:end', (_, keep: boolean) => key.end(keep))

  media = new MediaFiles(file('previews'), () => key.stream())
  ipcMain.handle('media:keyPreview', (_, path: string) => media.preview(path, () => undefined, true))
  ipcMain.handle('media:pick', async () => {
    const { filePaths } = await dialog.showOpenDialog(win, {
      title: 'Load tape',
      properties: ['openFile'],
      filters: [{ name: 'Video and audio', extensions: MEDIA_EXTENSIONS }, { name: 'All files', extensions: ['*'] }]
    })
    return filePaths[0] ? media.open(filePaths[0]) : null
  })
  ipcMain.handle('media:open', (_, path: string) => media.open(path))
  ipcMain.handle('media:preview', (_, key: string) => media.preview(key, (fraction) => send('media:progress', { key, fraction })))

  ipcMain.handle('tape:load', (): TapeState | null => {
    if (!existsSync(file('tape.json'))) return null
    const saved = readJson<TapeState>('tape.json')
    if (saved.tape) return saved as TapeState
    // not readable: put aside, not overwritten
    renameSync(file('tape.json'), file(`tape-unreadable-${Date.now()}.json`))
    return null
  })
  ipcMain.on('tape:keep', (_, state: TapeState) => writeJson('tape.json', state))
  ipcMain.handle('project:open', async () => {
    const { filePaths } = await dialog.showOpenDialog(win, { title: 'Open project', properties: ['openFile'], filters: PROJECT_FILES })
    return filePaths[0] ? { file: filePaths[0], project: readProject(filePaths[0]) } : null
  })
  ipcMain.handle('project:save', async (_, project: Project, path: string | null) => {
    const to = path && existsSync(dirname(path)) ? path : (await dialog.showSaveDialog(win, { title: 'Save project', defaultPath: path ? basename(path) : 'Record tape.bveproj', filters: PROJECT_FILES })).filePath
    if (!to) return null
    replaceFile(to, JSON.stringify(project, null, 1))
    return to
  })

  let exported = ''
  ipcMain.handle('export:run', async (_, tape: RecordTape, options: ExportOptions) => {
    if (exporting) throw new Error('An export is already running.')
    const extension = options.format === 'prores' ? 'mov' : 'mp4'
    const { filePath } = await dialog.showSaveDialog(win, { title: 'Export tape', defaultPath: `Record tape.${extension}`, filters: [{ name: extension === 'mov' ? 'QuickTime' : 'MPEG-4', extensions: [extension] }] })
    if (!filePath) return null
    if (tape.recordings.some((r) => Object.values(r.media).some((m) => m.key === filePath))) throw new Error('That file is on the tape itself. Choose another name.')
    exporting = new Export(tape, options, filePath, (fraction) => send('export:progress', fraction))
    try {
      if (!(await exporting.run())) return null
      exported = filePath
      return filePath
    } finally {
      exporting = null
    }
  })
  ipcMain.on('export:cancel', () => exporting?.cancel())
  ipcMain.on('export:show', (_, path: string) => path === exported && shell.showItemInFolder(path))

  // In the menu, not the page, so they also work while the emulator's frame has the keyboard
  const toggle = (label: string, what: Section | 'layout' | 'viewers', key: string): Electron.MenuItemConstructorOptions => ({
    label,
    accelerator: `CmdOrCtrl+${key}`,
    click: () => send('toggle', what)
  })
  const tape = (label: string, command: TapeCommand, key: string): Electron.MenuItemConstructorOptions => ({ label, accelerator: key, click: () => send('tape', command) })
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' } as const] : []),
      {
        label: 'File',
        submenu: [
          tape('Open Project…', 'open', 'CmdOrCtrl+O'),
          tape('Save Project', 'save', 'CmdOrCtrl+S'),
          tape('Save Project As…', 'saveAs', 'CmdOrCtrl+Shift+S'),
          { type: 'separator' },
          tape('Export Tape…', 'export', 'CmdOrCtrl+E'),
          { type: 'separator' },
          { role: 'close' }
        ]
      },
      { role: 'editMenu' },
      {
        label: 'Tape',
        submenu: [
          tape('Black Tape…', 'black', 'CmdOrCtrl+B'),
          { type: 'separator' },
          tape('Undo Last Recording', 'undo', 'CmdOrCtrl+Alt+Z'),
          tape('Redo Recording', 'redo', 'CmdOrCtrl+Alt+Shift+Z')
        ]
      },
      {
        label: 'View',
        submenu: [
          toggle('Players', 'players', '1'),
          toggle('Recorder', 'recorder', '2'),
          toggle('Switcher', 'switcher', '8'),
          toggle('Mixer', 'mixer', '3'),
          toggle('Display', 'display', '4'),
          toggle('Keyboard', 'keyboard', '5'),
          toggle('Log', 'log', '6'),
          { type: 'separator' },
          toggle('Viewers in Their Own Window', 'viewers', '7'),
          toggle('Next Keyboard Layout', 'layout', 'K'),
          { type: 'separator' },
          { role: 'togglefullscreen' },
          { role: 'toggleDevTools' }
        ]
      },
      { role: 'windowMenu' },
      { role: 'help', submenu: [{ label: 'Emulator Files', click: () => void shell.openPath(PLACES.run) }] }
    ])
  )

  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  else win.loadFile(join(__dirname, '../renderer/index.html'))
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win?.isMinimized()) win.restore()
    win?.focus()
  })
  if (ICON.icon) addToMenu(ICON.icon)
  app.whenReady().then(createWindow)
}
app.on('will-quit', () => {
  decklink?.kill()
  panel?.stop()
  media?.stop()
  exporting?.cancel()
})
app.on('window-all-closed', () => app.quit())
// The emulator saves its memory as it exits, and the DeckLink goes back to its own picture, so quitting waits for those
app.on('before-quit', (event) => {
  if (quitting || (!emulator?.owned && !decklink?.state.active)) return
  event.preventDefault()
  quitting = true
  Promise.allSettled([emulator?.owned ? stopEmulator() : Promise.resolve(), decklink?.stop()]).finally(() => app.quit())
})
