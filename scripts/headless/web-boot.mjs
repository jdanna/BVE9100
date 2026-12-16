#!/usr/bin/env node
// Boots dist-web in headless Chrome and checks what a visitor depends on: the landing page, then the app after "Launch
// in browser". The machine boots and keeps real time, the decks are assigned, the editor's page in the frame draws and
// takes keys, the setup it writes lands in the browser, a video dropped on P1 loads and plays when the deck plays, the
// switcher and the mixer answer, and after Stop a new visit runs from the saved machine without downloading the
// floppies again. Build first with `npm run build:web`. CHROME_PATH picks the browser.

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve } from './web-server.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..', '..')
const PORT = 8092
const DEBUG_PORT = 9335
const BROWSERS = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
const BOOT_MS = 240000 // the fast-forward through the boot takes about 45 s on a desktop
const SAVE_POLLS = 40 // half-second tries, because saves come 10 seconds apart
const MIN_SPEED = 90
const KEY_HOLD_MS = 130
const CLIP = 'clip.mp4' // in media/: 6 s of test pattern, 640x360 at 29.97, with a tone on each of 2 tracks
const FIRST_FRAME = 108000 // 01:00:00:00, where a tape starts on a deck
const FPS = 30000 / 1001

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const browser = process.env.CHROME_PATH ?? BROWSERS.find(existsSync)
if (!browser) throw new Error('No Chrome found. Set CHROME_PATH.')

const requests = []
const server = await serve(PORT, (path) => requests.push(path), { '/test/': join(HERE, 'media') })
// Under the repository rather than /tmp: a snap Chromium can only write inside the home directory
mkdirSync(join(ROOT, 'build-web'), { recursive: true })
const profile = mkdtempSync(join(ROOT, 'build-web', 'chrome-'))
// These flags keep the page visible. Without them a synthetic key can mark it hidden, and that slows its timers.
const chrome = spawn(
  browser,
  [
    '--headless=new', `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${profile}`, '--no-first-run',
    '--window-size=1600,1000', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling', '--autoplay-policy=no-user-gesture-required', 'about:blank'
  ],
  { stdio: 'ignore' }
)

let failed = false
function check(ok, what) {
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`)
  if (!ok) failed = true
}

try {
  let targets = []
  for (let i = 0; i < 100 && !targets.some((t) => t.type === 'page'); i++) {
    await sleep(100)
    targets = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`).then((r) => r.json(), () => [])
  }
  const socket = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
  await new Promise((resolve) => (socket.onopen = resolve))

  let nextId = 0
  const pending = new Map()
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data)
    pending.get(message.id)?.(message)
    pending.delete(message.id)
  }
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      pending.set(++nextId, resolve)
      socket.send(JSON.stringify({ id: nextId, method, params }))
    })
  // as a click of the user's, so that the page may start its sound
  const evaluate = async (expression) =>
    (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true })).result?.result?.value
  const press = async (key, code, vk) => {
    const event = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...event })
    await sleep(KEY_HOLD_MS)
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...event })
    await sleep(KEY_HOLD_MS)
  }
  const button = (name, within = 'document') => `[...${within}.querySelectorAll('button')].find((b) => b.textContent.trim() === '${name}')`
  const state = () => evaluate(`window.bve.state()`)
  const api = (path) => evaluate(`window.bveRequest('GET', '${path}', '').then((r) => JSON.parse(r.body))`)
  const start = async () => {
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` })
    await sleep(1500)
    await evaluate(`${button('Launch in browser')}.click()`)
    for (let i = 0; i < 200 && !(await evaluate(`document.getElementById('landing').hidden`)); i++) await sleep(250)
  }
  // Up once the fast-forward is over: the emulator's state says it is ready
  const booted = async () => {
    const t0 = Date.now()
    while (Date.now() - t0 < BOOT_MS && !(await state())?.ready) await sleep(500)
    return (Date.now() - t0) / 1000
  }
  // "Running, 99% of real time" in the top bar
  const speed = async () => {
    await sleep(3000)
    return parseInt(/(\d+)% of real time/.exec((await state())?.note ?? '')?.[1]) || 0
  }
  const screenText = async () => (await api('/screen')).rows.map((row) => row.map((c) => String.fromCharCode(c[0])).join('')).join('\n')
  const stored = (key) =>
    evaluate(`new Promise((resolve) => {
      const open = indexedDB.open('bve9100', 1)
      open.onsuccess = () => {
        const get = open.result.transaction('files').objectStore('files').get('${key}')
        get.onsuccess = () => { open.result.close(); resolve(get.result?.length ?? 0) }
      }
    })`)
  // How much is drawn on a canvas: the sum of its pixels
  const ink = (canvas) => `(() => { const c = ${canvas}; if (!c) return -1; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s })()`
  const p1 = `document.querySelector('[data-viewer=P1]')`
  const video = `document.querySelector('video[data-port=B]')`
  const deck = async (port) => (await state()).devices.find((d) => d.port === port)
  const devices = (kind) => api('/devices').then((all) => all.find((d) => d.kind === kind))

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setFocusEmulationEnabled', { enabled: true })

  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` })
  await sleep(1500)
  check(await evaluate(`!document.getElementById('landing').hidden && !!${button('Launch in browser')} && !!document.querySelector('.changelog-box h3')`),
    'the landing page shows, with Launch in browser and the changelog')

  await start()
  check(await evaluate(`!!${button('Reset to defaults')} && !!document.querySelector('[aria-label=Switcher]')`), 'the app opens after Launch, with the switcher')
  for (let i = 0; i < 120 && (await state()).phase !== 'running'; i++) await sleep(250)
  check(requests.includes('/emulator/a.img.gz') && requests.includes('/emulator/sram.bin.gz'), 'the first visit downloads the floppies and SRAM')
  const secs = await booted()
  check(secs * 1000 < BOOT_MS, `the machine boots (${Math.round(secs)} s)`)
  const first = await speed()
  check(first >= MIN_SPEED, `the machine runs at ${first}% of real time`)

  const decks = (await api('/devices')).filter((x) => x.mode === 'stop').map((x) => x.port).join('')
  check(decks === 'ABCD', `decks A-D are assigned and stopped (${decks || 'none'})`)

  // The editor's page in the frame draws the screen, and a key typed there reaches the software: F1 (SOURCE)
  const frame = `document.querySelector('iframe').contentDocument`
  for (let i = 0; i < 20 && !(await evaluate(`${frame}?.querySelector('canvas#screen')?.width > 0`)); i++) await sleep(250)
  await sleep(1000)
  check((await evaluate(ink(`${frame}.querySelector('canvas#screen')`))) > 0, 'the editor\'s screen draws in the frame')
  await evaluate(`document.querySelector('iframe').contentWindow.focus()`)
  const before = await screenText()
  await press('F1', 'F1', 112)
  await sleep(1500)
  check((await screenText()) !== before, 'a key typed in the frame changes the screen')

  let saved = 0
  for (let i = 0; i < SAVE_POLLS && !saved; i++) {
    await sleep(500)
    saved = await stored('sram.bin')
  }
  check(saved > 0, `the page saved SRAM (${saved} bytes) and floppy A (${await stored('a.img')} bytes)`)

  // A video dropped on P1 loads, shows, and plays when the deck plays
  await evaluate(`(async () => {
    const blob = await fetch('/test/${CLIP}').then((r) => r.blob())
    const dt = new DataTransfer()
    dt.items.add(new File([blob], '${CLIP}', { type: 'video/mp4', lastModified: 1700000000000 }))
    ${p1}.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  })()`)
  let loaded = null
  for (let i = 0; i < 40 && !loaded?.[1]; i++) {
    await sleep(250)
    loaded = await evaluate(`(() => { const v = ${video}; return v && [v.readyState, v.videoWidth, v.duration] })()`)
  }
  check(loaded?.[1] === 640 && Math.abs(loaded[2] - 6) < 0.1, `the video loads on P1 (ready ${loaded?.[0]}, ${loaded?.[1]} wide, ${loaded?.[2]} s)`)
  await sleep(500)
  check((await evaluate(ink(`${p1}.querySelector('canvas')`))) > 1e7, 'P1\'s monitor shows its picture')
  check((await evaluate(`${p1}.innerText`)).includes(CLIP), 'P1 names its tape')
  await evaluate(`document.querySelector('[aria-label="P1 play"]').click()`)
  await sleep(2000)
  const [paused, time] = await evaluate(`(() => { const v = ${video}; return [v.paused, v.currentTime] })()`)
  const b = await deck('B')
  const deckSeconds = (b.frame - FIRST_FRAME) / FPS
  check(b.mode === 'play' && !paused && Math.abs(time - deckSeconds) < 0.25,
    `the video plays with the deck (deck ${b.mode} at ${deckSeconds.toFixed(2)} s, video at ${time.toFixed(2)} s)`)
  const meters = await evaluate(`[...document.querySelectorAll('[data-meter]')].map((m) => m.style.clipPath)`)
  check(meters.some((clip) => clip && !clip.startsWith('inset(100')), 'the mixer\'s meters show the sound')
  await evaluate(`document.querySelector('[aria-label="P1 stop"]').click()`)
  await sleep(500)

  // The switcher and the mixer answer: P2 on preview, CUT, then Mute on A1
  await evaluate(`${button('P2', `document.querySelector('[aria-label=PVW]')`)}.click()`)
  await sleep(500)
  await evaluate(`${button('CUT')}.click()`)
  await sleep(800)
  const switcher = await devices('switcher')
  const lit = await evaluate(`[...document.querySelectorAll('[aria-label="M/E 1"] button[aria-pressed=true]')].map((b) => b.textContent).join()`)
  check(switcher.pgm === 3 && lit === 'P2', `the switcher cuts to P2 (program ${switcher.pgm}, lit ${lit})`)
  const mute = `[...document.querySelectorAll('button')].filter((b) => b.textContent === 'Mute')[0].click()`
  await evaluate(mute)
  await sleep(800)
  const mixer = await devices('mixer')
  check(mixer.mute[0] === true, `the mixer mutes A1 (${mixer.mute})`)
  await evaluate(mute)

  await evaluate(`${button('Stop emulator')}.click()`)
  for (let i = 0; i < 40 && (await state()).phase !== 'stopped'; i++) await sleep(250)
  check(await evaluate(`!!${button('Start emulator')}`), 'Stop emulator saves and stops, and offers to start again')

  // A new visit: it runs from the saved machine, and asks for the file that P1 had (dropped, so no handle to it)
  requests.length = 0
  await start()
  check(requests.some((r) => r.startsWith('/emulator/bve9100.js')) && !requests.includes('/emulator/a.img.gz') && !requests.includes('/emulator/sram.bin.gz'),
    'a second visit runs from the saved machine')
  await booted()
  const again = await speed()
  check(again >= MIN_SPEED, `it runs at ${again}% of real time`)
  check((await evaluate(`document.querySelector('.webWanted')?.innerText ?? ''`)).includes(CLIP), 'it asks for the file that P1 had')
} finally {
  chrome.kill()
  server.close()
  await sleep(500)
  rmSync(profile, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
