// The DeckLink output without a DeckLink: bve-decklink's list, its dump device and its errors, through the app's own class.
// npm test. BVE_DECKLINK names the program, from desktop/. Without it, ../build/bve-decklink is tried, and the test is
// skipped if that is missing.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DecklinkOut } from '../src/main/decklink'
import { DECKLINK_FRAME_BYTES, DECKLINK_HEIGHT, DECKLINK_WIDTH, framingRect } from '../src/shared/decklink'
import { KEY_ASPECT } from '../src/shared/key'
import type { DecklinkState } from '../src/shared/types'

const UYVY_BYTES = DECKLINK_WIDTH * DECKLINK_HEIGHT * 2
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))
const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) < 0.01)

// where the 16:9 picture goes in the 10:11 frame
const cutWidth = 720 * KEY_ASPECT
assert.ok(near(framingRect('cut'), [(1280 - cutWidth) / 2, 0, cutWidth, 720, 0, 0, 720, 486]))
const boxHeight = (486 * KEY_ASPECT * 720) / 1280
assert.ok(near(framingRect('letterbox'), [0, 0, 1280, 720, 0, (486 - boxHeight) / 2, 720, boxHeight]))
assert.deepEqual(framingRect('anamorphic'), [0, 0, 1280, 720, 0, 0, 720, 486])
console.log('decklink, framing: ok')

const given = process.env['BVE_DECKLINK']
const binary = given ? resolve(given + (process.platform === 'win32' && !given.endsWith('.exe') ? '.exe' : '')) : resolve('../build/bve-decklink')
if (given && !existsSync(binary)) throw new Error(`${binary} is missing`)
if (!existsSync(binary)) console.log('decklink, bve-decklink: skipped (no BVE_DECKLINK and no ../build/bve-decklink)')
else {
  // the list, without a device: either no driver, or a driver with what it has
  const started = Date.now()
  const list = execFileSync(binary, { env: { ...process.env, BVE_DECKLINK_LIST: '1', BVE_DECKLINK_DUMP: '' }, encoding: 'utf8' }).replace(/\r/g, '')
  assert.ok(Date.now() - started < 2000, 'the list takes too long')
  assert.match(list, /^(BVE_DECKLINK_NODRIVER\n|(BVE_DECKLINK_DEVICE .+\n)*BVE_DECKLINK_DEVICES \d+\n)$/)
  const driver = !list.includes('NODRIVER')

  const dir = mkdtempSync(join(tmpdir(), 'bve-decklink-'))
  try {
    const dump = join(dir, 'dump.uyvy')
    const logs: string[] = []
    let state: DecklinkState | null = null
    const out = new DecklinkOut(binary, (s) => (state = s), (lines) => logs.push(...lines), { ...process.env, BVE_DECKLINK_DUMP: dump })
    await out.refresh()
    assert.ok(state!.devices.includes('dump'), `no dump device: ${JSON.stringify(state)}`)

    // a card that is not there
    await out.play('No Such Card')
    assert.equal(state!.active, null)
    assert.equal(state!.error, driver ? 'No DeckLink called No Such Card' : 'No DeckLink driver')

    // white, then black, then red, as the device would show them
    await out.play('dump')
    assert.equal(state!.active, 'dump')
    const picture = (r: number, g: number, b: number) => {
      const rgba = new Uint8ClampedArray(DECKLINK_FRAME_BYTES)
      for (let i = 0; i < rgba.length; i += 4) rgba.set([r, g, b, 255], i)
      return rgba
    }
    for (const rgb of [[255, 255, 255], [0, 0, 0], [255, 0, 0]] as const) {
      out.frame(picture(...rgb))
      await sleep(200)
    }
    await sleep(200)
    await out.play('')
    assert.equal(state!.active, null)
    await out.stop()
    assert.ok(logs.some((l) => /^DeckLink: closed, \d+ frames repeated, \d+ frames dropped$/.test(l)), logs.join('\n'))

    const bytes = readFileSync(dump)
    assert.ok(bytes.length >= UYVY_BYTES * 10 && bytes.length % UYVY_BYTES === 0, `dump of ${bytes.length} bytes`)
    const frames = Array.from({ length: bytes.length / UYVY_BYTES }, (_, i) => [...bytes.subarray(i * UYVY_BYTES, i * UYVY_BYTES + 4)].join(','))
    // Rec. 601, studio range, by MAXINE!'s integer formula; each frame is one colour all over. Black may come first.
    const runs = frames.filter((f, i) => f !== frames[i - 1])
    assert.deepEqual(runs[0] === '128,16,128,16' ? runs.slice(1) : runs, ['128,235,128,235', '128,16,128,16', '90,82,240,82'])
    const last = bytes.subarray(bytes.length - UYVY_BYTES)
    for (let i = 0; i < last.length; i += 4) if (last[i] !== 90 || last[i + 1] !== 82 || last[i + 2] !== 240 || last[i + 3] !== 82) throw new Error(`frame byte ${i}: ${[...last.subarray(i, i + 4)]}`)
    console.log(`decklink, dump device: ok (${frames.length} frames; driver ${driver ? 'installed' : 'not installed'})`)

    // wrong data ends it
    const child = spawn(binary, [], { stdio: ['pipe', 'pipe', 'inherit'] })
    let said = ''
    child.stdout.on('data', (d) => (said += d))
    child.stdin.end(Buffer.from('XXXX\0\0\0\0\0\0\0\0\0\0\0\0', 'latin1'))
    const code = await new Promise((done) => child.on('exit', done))
    assert.equal(code, 2)
    assert.match(said, /BVE_DECKLINK_ERROR Bad data on stdin/)
    console.log('decklink, errors: ok')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
