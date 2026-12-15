#!/usr/bin/env node
// Starts a packaged desktop app with a new machine, waits for the editor to come up, cues a deck with its keys, takes a
// picture and quits it: node scripts/headless/app-smoke.mjs [<the app's program> <picture.png>]
// Without arguments (npm run test:package) it starts what npm run package made for this system, and puts the picture in
// desktop/dist/<mac|windows|linux>.png. Its window is a real one. For a machine nobody is at (.github/workflows/package.yml).
// Twin: scripts/headless/app-smoke.mjs in https://github.com/jdanna/MaxineStudio.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ROOT = join(import.meta.dirname, '../..')
const DIST = join(ROOT, 'desktop/dist')
const BUILT = {
  darwin: () => join(DIST, 'mac-arm64/BVE-9100.app/Contents/MacOS/BVE-9100'),
  win32: () => join(DIST, 'win-unpacked/BVE-9100.exe'),
  linux: () => join(DIST, readdirSync(DIST).find((name) => name.endsWith('.AppImage')) ?? 'no AppImage')
}
const OS = { darwin: 'mac', win32: 'windows', linux: 'linux' }[process.platform]
const [program, picture] = process.argv.length > 2 ? process.argv.slice(2) : [BUILT[process.platform](), join(DIST, `${OS}.png`)]
if (!existsSync(program)) throw new Error(`${program} is missing: npm run package`)
const PORT = 8190, DEBUG = 9557
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const dir = mkdtempSync(join(tmpdir(), 'bve 9100 ü-')) // folders can have any name
const app = spawn(program, [`--remote-debugging-port=${DEBUG}`],
  { env: { ...process.env, BVE_PORT: String(PORT), BVE_KEY_PORT: '49191', BVE_USER_DATA: dir }, stdio: 'inherit' })
let exited = false
app.once('exit', (code) => (exited = true, console.log(`the app exited (${code})`)))

async function until(what, seconds, check) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end && !exited; await sleep(300)) {
    const found = await Promise.resolve().then(check).catch(() => null)
    if (found) return found
  }
  throw new Error(`${what}: not within ${seconds} s`)
}
const json = async (url) => (await fetch(url)).json()
const emulator = (path) => json(`http://127.0.0.1:${PORT}${path}`)
const screen = async () => (await emulator('/screen')).rows.map((row) => row.map(([c]) => (c < 32 || c > 126 ? ' ' : String.fromCharCode(c))).join('').trimEnd()).join('\n')

let failed = null
try {
  const page = await until('the window', 60, async () => (await json(`http://127.0.0.1:${DEBUG}/json`)).find((t) => t.type === 'page'))
  const socket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((done, fail) => ((socket.onopen = done), (socket.onerror = fail)))
  const waiting = new Map()
  socket.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m) }
  const send = (method, params = {}) => new Promise((done) => { const id = waiting.size + 1; waiting.set(id, done); socket.send(JSON.stringify({ id, method, params })) })

  await until('the editor', 150, async () => (await emulator('/status')).realtime)
  const text = await until('the edit page', 20, async () => { const s = await screen(); return /P1 .*STOP/.test(s) && s })
  console.log(text)
  const before = Date.now(), cycles = (await emulator('/status')).cycles
  await sleep(5000)
  const speed = ((await emulator('/status')).cycles - cycles) / 20000 / (Date.now() - before)
  console.log(`speed ${speed.toFixed(3)}`)
  if (Math.abs(speed - 1) > 0.05) throw new Error('The emulator does not run in real time')
  // its keys: P1, PLAY
  const wire = new Function(`return {${/const WIRE = \{([\s\S]*?)\n\};/.exec(readFileSync(join(ROOT, 'ui/index.html'), 'utf8'))[1]}}`)()
  for (const key of ['P1', 'PLAY']) { await fetch(`http://127.0.0.1:${PORT}/key`, { method: 'POST', body: wire[key] }); await sleep(500) }
  await until('P1 playing', 10, async () => (await emulator('/devices')).some((d) => d.port === 'B' && d.mode === 'play'))
  if (process.platform === 'linux') {
    // what the desktop shows for it: the window's name for the menu entry, and its icon
    const id = /(0x[0-9a-f]+) "BVE-9100": \("bve-9100" "bve-9100"\)/.exec(execFileSync('xwininfo', ['-root', '-tree'], { encoding: 'utf8' }))?.[1]
    if (!id) throw new Error('The window does not have the name that its menu entry gives')
    const icon = execFileSync('xprop', ['-len', '100000000', '-id', id, '_NET_WM_ICON'], { encoding: 'utf8', maxBuffer: 1 << 28 })
    const size = /Icon \(512 x 512\)/.exec(icon)?.[0]
    if (!size) throw new Error(`The window does not have its icon: ${icon.slice(0, 200)}`)
    console.log(`window ${id}, ${size}`)
  }
  const shot = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(picture, Buffer.from(shot.result.data, 'base64'))
  void send('Runtime.evaluate', { expression: 'window.close()' })
  for (let i = 0; i < 60 && !exited; i++) await sleep(250)
  if (!exited) throw new Error('The app did not quit')
  if (!existsSync(join(dir, 'machine/sram.bin')) || readFileSync(join(dir, 'machine/sram.bin')).equals(readFileSync(join(ROOT, 'web/defaults/sram.bin')))) throw new Error('The emulator did not save its memory')
  if (await fetch(`http://127.0.0.1:${PORT}/status`).then(() => true, () => false)) throw new Error('The emulator still runs')
  console.log('ok')
} catch (err) {
  failed = err
} finally {
  if (!exited) app.kill()
  await sleep(500)
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
}
if (failed) { console.error(failed); process.exit(1) }
process.exit()
