#!/usr/bin/env node
// The floppy folder in the desktop app, end to end: a folder in drive B, an EDL saved from the editor lands in it, and a
// CMX 3600 file put in it loads in the editor (npm run test:floppy, about two minutes). Build first: npm run build:desktop
// and npm --prefix desktop run build. Linux needs a display: xvfb-run -a npm run test:floppy.
// BVE_ROOT: where build/, ui/, web/ and work/ are (default: this repository). SHOTS=folder keeps screenshots of the panel.
// BVE_PORT, DEBUG_PORT and BVE_KEY_PORT choose the ports.
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const REPO = join(import.meta.dirname, '../..')
const SOURCE = process.env.BVE_ROOT ?? REPO
const PORT = Number(process.env.BVE_PORT) || 8097, DEBUG = Number(process.env.DEBUG_PORT) || 9597, KEY_PORT = process.env.BVE_KEY_PORT || '49197'
const BASE = `http://127.0.0.1:${PORT}`
const SHOTS = process.env.SHOTS
if (SHOTS) mkdirSync(SHOTS, { recursive: true })
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
let failed = false
const check = (what, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok || !detail ? '' : `: ${detail}`}`) }
async function until(what, seconds, test) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(300)) {
    const value = await Promise.resolve().then(test).catch(() => null)
    if (value) return value
  }
  throw new Error(`timed out: ${what}`)
}

if (!existsSync(join(REPO, 'desktop/out/main/index.js'))) throw new Error('Build the app first: npm --prefix desktop run build')
// a machine of its own: the emulator and its files from SOURCE, a new run folder, a floppy folder and settings
const dir = mkdtempSync(join(tmpdir(), 'bve-floppy-'))
const root = join(dir, 'root'), folder = join(dir, 'My EDLs'), userData = join(dir, 'user')
for (const d of [join(root, 'work'), folder, userData]) mkdirSync(d, { recursive: true })
for (const d of ['build', 'ui', 'web', 'work/raw']) symlinkSync(join(SOURCE, d), join(root, d), 'junction')
for (const f of ['sys1.img', 'sys2.img']) copyFileSync(join(SOURCE, 'work', f), join(root, 'work', f))
writeFileSync(join(userData, 'floppy.json'), JSON.stringify({ folder, inserted: true }))
writeFileSync(join(folder, 'notes.txt'), 'not an EDL, but an 8.3 name: it goes on the floppy and stays as it is\n')

// A CMX 3600 list as an edit system on a computer writes it: a long file name, CR LF, a cut, a cut and a dissolve, a
// comment, a video-only edit
const CMX = ['TITLE: NIGHT NEWS', 'FCM: NON-DROP FRAME', '',
  '001  001      V     C        01:01:00:00 01:01:04:00 01:00:40:00 01:00:44:00',
  '002  001      AA/V  C        01:01:10:00 01:01:10:00 01:00:44:00 01:00:44:00',
  '002  002      AA/V  D    030 01:02:00:00 01:02:05:00 01:00:44:00 01:00:49:00',
  '* FROM CLIP NAME:  INTERVIEW.MOV',
  '003  003      AA/V  C        01:03:10:00 01:03:13:00 01:00:49:00 01:00:52:00', ''].join('\r\n')

const electron = createRequire(join(REPO, 'desktop/package.json'))('electron')
const app = spawn(electron, [join(REPO, 'desktop'), `--remote-debugging-port=${DEBUG}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], {
  env: { ...process.env, BVE_ROOT: root, BVE_PORT: String(PORT), BVE_KEY_PORT: KEY_PORT, BVE_USER_DATA: userData },
  stdio: 'ignore'
})
const wire = new Function(`return {${/const WIRE = \{([\s\S]*?)\n\};/.exec(readFileSync(join(SOURCE, 'ui/index.html'), 'utf8'))[1]}}`)()
const keys = async (...names) => {
  for (const name of names) {
    if (!wire[name]) throw new Error(`no key ${name}`)
    await fetch(`${BASE}/key`, { method: 'POST', body: wire[name] })
    await sleep(300)
  }
}
// letters are their ASCII codes on the editor's keyboard
const type = async (text) => { for (const c of text) { await fetch(`${BASE}/key`, { method: 'POST', body: c.charCodeAt(0).toString(16) }); await sleep(250) } }
const screen = async () => (await (await fetch(`${BASE}/screen`)).json()).rows.map((row) => row.map(([c]) => (c < 32 || c > 126 ? ' ' : String.fromCharCode(c))).join('').trimEnd())
/** the editor's own EDL format is text with even parity in bit 7, and NULs between its parts */
const edl = (name) => readFileSync(join(folder, name), 'latin1').replace(/[\s\S]/g, (c) => String.fromCharCode(c.charCodeAt(0) & 0x7f)).replace(/\0/g, '')
const events = (text) => text.split(/\r?\n/).filter((l) => /^\d{4} \d{4}/.test(l)).map((l) => l.replace(/\s+/g, ' ').trim())

/** SAVE EDL to drive B under this name, from the first edit to the last */
async function saveEdl(name) {
  await keys('ALL STOP', 'SAVE EDL', 'F1', 'F2')
  await until('the file name prompt', 15, async () => (await screen()).some((l) => /FILE NAME =/.test(l)))
  await type(name)
  await keys('ENTER')
  await until('the comment prompt', 10, async () => (await screen()).some((l) => /COMMENT =/.test(l)))
  await type('floppytest') // no space: that is ALL STOP
  await keys('ENTER')
  await until('the first edit prompt', 10, async () => (await screen()).some((l) => /START AT EDIT/.test(l)))
  await keys('ENTER', 'ENTER', 'ENTER')
}

try {
  const page = await until('the window', 60, async () => (await (await fetch(`http://127.0.0.1:${DEBUG}/json`)).json()).find((t) => t.type === 'page' && t.url.includes('index.html')))
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((done) => (ws.onopen = done))
  let id = 0
  const waiting = new Map()
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m) }
  const send = (method, params = {}) => new Promise((done) => { const n = ++id; waiting.set(n, done); ws.send(JSON.stringify({ id: n, method, params })) })
  const js = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.result?.value
  const floppy = () => js('window.bve.floppy.state()')
  const click = (label) => js(`(() => { const b = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(label)}); b?.click(); return !!b })()`)
  const shot = async (name) => SHOTS && writeFileSync(join(SHOTS, `${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'))

  await until('the editor', 180, async () => (await (await fetch(`${BASE}/status`)).json()).realtime)
  const state = await until('the folder in drive B', 30, async () => { const s = await floppy(); return s.inDrive && s })
  check('the folder is in drive B after the boot', state.inDrive && state.folder === folder, JSON.stringify(state))
  const disks = await (await fetch(`${BASE}/disks`)).json()
  check('drive A keeps the system disk', /a\.img$/.test(disks[0].path) && disks[0].writes === 0, JSON.stringify(disks[0]))
  check('the Floppy button is right of Palette', await js(`(() => { const b = [...document.querySelectorAll('button')]; const p = b.findIndex((x) => x.textContent === 'Palette'); return p >= 0 && b[p + 1]?.textContent.trim() === 'Floppy' })()`))
  await click('Floppy')
  await sleep(1500)

  // 1. An edit, saved from the editor to the floppy, lands in the folder
  await keys('CUT', 'P1', 'ENTER', 'P1', ...'1010000', 'SET IN', 'R', ...'1003000', 'SET IN', ...'300', 'SET DUR', 'STOR ED')
  await sleep(1500)
  await saveEdl('e2e')
  await until('E2E.EDL in the folder', 20, () => existsSync(join(folder, 'E2E.EDL')))
  const saved = events(edl('E2E.EDL'))
  check('the saved EDL is in the editor\'s own format, with the edit', saved.length === 1 && /^0001 0001 VA1A2 C 01:01:00\.00 01:01:03\.00 01:00:30.00 01:00:33.00$/.test(saved[0]), JSON.stringify(saved))
  check('the panel lists it', (await until('the list', 10, async () => { const s = await floppy(); return s.files.find((f) => f.name === 'E2E.EDL') && s })).files.find((f) => f.name === 'E2E.EDL').kind === 'BVE')
  await shot('floppy-saved')

  // 2. A CMX file put in the folder goes on the floppy with Refresh, and loads in the editor
  writeFileSync(join(folder, 'Night News.edl'), CMX)
  const stale = await until('the panel to see the new file', 10, async () => { const s = await floppy(); return s.stale && s })
  check('the new file is marked until Refresh', stale.files.find((f) => f.name === 'Night News.edl')?.change === 'new' && stale.files.find((f) => f.name === 'Night News.edl')?.dos === 'NIGHTN.EDL')
  await shot('floppy-changed')
  check('Refresh', await click('Refresh'))
  await until('the floppy again', 10, async () => { const s = await floppy(); return s.inDrive && !s.stale && s })
  await keys('ALL STOP', 'LOAD EDL', 'F1', 'F2')
  const listing = await until('the floppy\'s files in the editor', 15, async () => { const rows = await screen(); return rows.some((l) => /NIGHTN/.test(l)) && rows })
  const rows = listing.slice(3).filter((l) => /^\S*\s+\S+\s+EDL\s/.test(l))
  check('the editor lists the files of the folder', ['E2E', 'NIGHTN'].every((n) => rows.some((l) => l.includes(n))) && !rows.some((l) => /NOTES/.test(l)), JSON.stringify(rows))
  for (let i = rows.findIndex((l) => /NIGHTN/.test(l)); i > 0; i--) await keys('CURSOR DOWN')
  await keys('ENTER', 'F2', 'F2', 'ENTER') // REPLACE, CLEAR EDL
  await sleep(4000)
  // the EDL in the editor, saved again in its own format
  await saveEdl('chk')
  await until('CHK.EDL in the folder', 20, () => existsSync(join(folder, 'CHK.EDL')))
  check('the editor has the CMX list: the video-only edit, the cuts and the dissolve', JSON.stringify(events(edl('CHK.EDL'))) === JSON.stringify([
    '0001 0001 V C 01:01:00.00 01:01:04.00 01:00:40.00 01:00:44.00',
    '0002 0001 VA1A2 C 01:01:10.00 01:01:10.00 01:00:44.00 01:00:44.00',
    '0002 0002 VA1A2 D 01:00 01:02:00.00 01:02:05.00 01:00:44.00 01:00:49.00',
    '0003 0003 VA1A2 C 01:03:10.00 01:03:13.00 01:00:49.00 01:00:52.00']), JSON.stringify(events(edl('CHK.EDL'))))
  check('the CMX file is as it was', readFileSync(join(folder, 'Night News.edl'), 'latin1') === CMX)
  await shot('floppy-loaded')

  // 3. Eject: drive B is empty for the editor
  await click('Eject')
  await until('the drive empty', 10, async () => !(await (await fetch(`${BASE}/disks`)).json())[1].present)
  await keys('ALL STOP', 'LOAD EDL', 'F1', 'F2')
  check('the editor finds no disk in drive B', !!(await until('NOT READY', 10, async () => (await screen()).some((l) => /NOT READY/.test(l)))))
  await keys('RET') // out of the drive menu: ALL STOP leaves it open
  await shot('floppy-ejected')
  check('the folder holds what it should', JSON.stringify(readdirSync(folder).sort()) === JSON.stringify(['CHK.EDL', 'E2E.EDL', 'Night News.edl', 'notes.txt']), JSON.stringify(readdirSync(folder)))

  // 4. A save just before the app quits still lands in the folder
  check('Insert', await click('Insert'))
  await until('the floppy in again', 10, async () => (await floppy()).inDrive)
  await saveEdl('last')
  // Quit when the editor stops writing, before the app copies the floppy to the folder (that waits 1.5 s with no writes)
  await until('the editor done writing', 20, async () => { const b = (await (await fetch(`${BASE}/disks`)).json())[1]; return b.writes > 0 && !b.busy && b.idle >= 0.5 })
  check('the app did not copy it yet', !existsSync(join(folder, 'LAST.EDL')))
  await js('window.close()')
  await Promise.race([new Promise((done) => app.once('exit', done)), sleep(30000)])
  check('a save right before quitting is in the folder', existsSync(join(folder, 'LAST.EDL')) && events(edl('LAST.EDL')).length === 4, JSON.stringify(readdirSync(folder)))
} catch (err) {
  failed = true
  console.error(err)
  console.error((await screen().catch(() => [])).join('\n'))
}
await Promise.race([new Promise((done) => app.once('exit', done)), sleep(20000)])
app.kill()
rmSync(dir, { recursive: true, force: true })
process.exit(failed ? 1 : 0)
