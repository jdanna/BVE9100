import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Platform } from '@shared/types'

function listen<T>(channel: string, listener: (value: T) => void): () => void {
  const handler = (_: unknown, value: T): void => listener(value)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.off(channel, handler)
}

const api: Platform = {
  titleInset: process.platform === 'darwin' ? 68 : 0,
  menuBar: true,
  editorUrl: (state) => `http://127.0.0.1:${state.port}/?embed`,
  edits: () => ipcRenderer.invoke('emulator:edits'),
  loadSettings: () => ipcRenderer.invoke('settings:load'),
  saveSettings: (settings) => ipcRenderer.send('settings:save', settings),
  state: () => ipcRenderer.invoke('emulator:state'),
  start: () => ipcRenderer.invoke('emulator:start'),
  stop: () => ipcRenderer.invoke('emulator:stop'),
  reset: () => ipcRenderer.invoke('emulator:reset'),
  device: (port, command) => ipcRenderer.invoke('emulator:device', port, command),
  key: (code) => ipcRenderer.invoke('emulator:key', code),
  dial: (counts) => ipcRenderer.invoke('emulator:dial', counts),
  pickMedia: () => ipcRenderer.invoke('media:pick'),
  dropMedia: (file) => ipcRenderer.invoke('media:open', webUtils.getPathForFile(file)),
  openMedia: (key) => ipcRenderer.invoke('media:open', key),
  makePreview: async (key, progress) => {
    const off = listen<{ key: string; fraction: number }>('media:progress', (p) => p.key === key && progress(p.fraction))
    try {
      return await ipcRenderer.invoke('media:preview', key)
    } finally {
      off()
    }
  },
  makeKeyPreview: (key) => ipcRenderer.invoke('media:keyPreview', key),
  keyStream: 'media://live/key',
  connectKey: (on) => ipcRenderer.send('key:connect', on),
  onKeyState: (listener) => listen('key:state', listener),
  beginKey: (since) => ipcRenderer.send('key:begin', since),
  endKey: (keep) => ipcRenderer.invoke('key:end', keep),
  onState: (listener) => listen('state', listener),
  onLog: (listener) => listen('log', listener),
  loadTape: () => ipcRenderer.invoke('tape:load'),
  keepTape: (state) => ipcRenderer.send('tape:keep', state),
  openProject: () => ipcRenderer.invoke('project:open'),
  saveProject: (project, file) => ipcRenderer.invoke('project:save', project, file),
  exportTape: async (tape, options, progress) => {
    const off = listen('export:progress', progress)
    try {
      return await ipcRenderer.invoke('export:run', tape, options)
    } finally {
      off()
    }
  },
  cancelExport: () => ipcRenderer.send('export:cancel'),
  showFile: (file) => ipcRenderer.send('export:show', file),
  onTapeCommand: (listener) => listen('tape', listener),
  onToggle: (listener) => listen('toggle', listener),
  onViewersClosed: (listener) => listen('viewers:closed', listener),
  floppy: {
    state: () => ipcRenderer.invoke('floppy:state'),
    onState: (listener) => listen('floppy:state', listener),
    pick: () => ipcRenderer.invoke('floppy:pick'),
    insert: () => ipcRenderer.invoke('floppy:insert'),
    eject: () => ipcRenderer.invoke('floppy:eject'),
    reveal: () => ipcRenderer.send('floppy:reveal')
  },
  panel: {
    state: () => ipcRenderer.invoke('panel:state'),
    onState: (listener) => listen('panel:state', listener),
    onReport: (listener) => listen('panel:report', listener),
    setFeature: (report) => ipcRenderer.invoke('panel:setFeature', report),
    getFeature: (id, length) => ipcRenderer.invoke('panel:getFeature', id, length),
    write: (report) => ipcRenderer.invoke('panel:write', report)
  },
  decklink: {
    state: () => ipcRenderer.invoke('decklink:state'),
    onState: (listener) => listen('decklink:state', listener),
    refresh: () => ipcRenderer.invoke('decklink:refresh'),
    play: (device) => ipcRenderer.invoke('decklink:play', device),
    frame: (picture, age) => ipcRenderer.send('decklink:frame', picture, age),
    sound: (pcm, lead) => ipcRenderer.send('decklink:sound', pcm, lead)
  }
}
contextBridge.exposeInMainWorld('bve', api)
