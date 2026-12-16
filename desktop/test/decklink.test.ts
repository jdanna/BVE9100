// The DeckLink output without a DeckLink: bve-decklink's list, its dump device, its sound and its errors, through the app's
// own class.
// npm test. BVE_DECKLINK names the program, from desktop/. Without it, ../build/bve-decklink is tried, and the test is
// skipped if that is missing.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DecklinkOut } from '../src/main/decklink'
import { DECKLINK_BLOCK, DECKLINK_CHANNELS, DECKLINK_FRAME_BYTES, DECKLINK_FRAME_MS, DECKLINK_HEIGHT, DECKLINK_SAMPLE_RATE, DECKLINK_WIDTH } from '../src/shared/decklink'
import type { DecklinkState } from '../src/shared/types'

const UYVY_BYTES = DECKLINK_WIDTH * DECKLINK_HEIGHT * 2
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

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

    // white, then black, then red, then the two fields apart: red on the lines of one, white on the other's, as the device
    // would show them
    await out.play('dump')
    assert.equal(state!.active, 'dump')
    const picture = (r: number, g: number, b: number, odd = [r, g, b]) => {
      const rgba = new Uint8ClampedArray(DECKLINK_FRAME_BYTES)
      for (let i = 0; i < rgba.length; i += 4) rgba.set([...(Math.floor(i / 4 / DECKLINK_WIDTH) % 2 ? odd : [r, g, b]), 255], i)
      return rgba
    }
    for (const rgb of [[255, 255, 255], [0, 0, 0], [255, 0, 0]] as const) {
      out.frame(picture(...rgb))
      await sleep(200)
    }
    out.frame(picture(255, 0, 0, [255, 255, 255]))
    await sleep(200)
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
    assert.deepEqual(runs[0] === '128,16,128,16' ? runs.slice(1) : runs, ['128,235,128,235', '128,16,128,16', '90,82,240,82']) // by their first pixels
    // line for line: lines 0, 2, 4 ... red, 1, 3, 5 ... white
    const last = bytes.subarray(bytes.length - UYVY_BYTES)
    for (let i = 0; i < last.length; i += 4) {
      const want = Math.floor(i / (DECKLINK_WIDTH * 2)) % 2 ? [128, 235, 128, 235] : [90, 82, 240, 82]
      if (want.some((v, k) => last[i + k] !== v)) throw new Error(`frame byte ${i}, line ${Math.floor(i / (DECKLINK_WIDTH * 2))}: ${[...last.subarray(i, i + 4)]}`)
    }
    console.log(`decklink, dump device: ok (${frames.length} frames; driver ${driver ? 'installed' : 'not installed'})`)

    // Pictures and sound against the wall clock: on a shared CI machine a stall of the test itself (Windows's timer, a busy
    // Mac) can put a click a frame out. There it gets three tries, and a real fault fails all three. Elsewhere, one.
    const tries = process.env.CI ? 3 : 1
    for (let attempt = 1; ; attempt++) {
      try {
        await sound(binary, dir)
        break
      } catch (err) {
        if (attempt >= tries) throw err
        console.log(`decklink, sound: try ${attempt} of ${tries} failed, again: ${(err as Error).message.split('\n')[0]}`)
      }
    }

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

/**
 * Sound through the dump device, sent as the app sends it: a block of 512 sample frames as soon as its last sample is due,
 * pictures at 30000/1001 a second. Channel 1 has 1 kHz at half scale, channel 2 600 Hz at a quarter, channel 3 a click
 * when a white picture goes, the rest nothing. Four white pictures, each a quarter of a frame later in the device's frame
 * than the one before. The dump must have the tones on their channels at their levels, 8008 sample frames for each 5
 * pictures, no gaps, and each click within half a frame (and a few ms) of its picture, and on average within a few ms.
 */
async function sound(binary: string, dir: string): Promise<void> {
  const dump = join(dir, 'sound.uyvy')
  const logs: string[] = []
  const out = new DecklinkOut(binary, () => undefined, (lines) => logs.push(...lines), { ...process.env, BVE_DECKLINK_DUMP: dump })
  await out.refresh()
  await out.play('dump')
  const RATE = DECKLINK_SAMPLE_RATE, CH = DECKLINK_CHANNELS, FULL = 2 ** 31 - 1
  const white = new Uint8ClampedArray(DECKLINK_FRAME_BYTES).fill(255)
  const black = new Uint8ClampedArray(DECKLINK_FRAME_BYTES)
  for (let i = 3; i < black.length; i += 4) black[i] = 255
  const FLASHES = [30, 50, 70, 90] // pictures
  const SECONDS = 4
  const clicks: number[] = []
  const t0 = performance.now()
  let block = 0, picture = 0, shift = 0, sent = 0
  while (performance.now() - t0 < SECONDS * 1000) {
    const now = performance.now() - t0
    while (picture * DECKLINK_FRAME_MS + shift <= now) {
      const flash = FLASHES.includes(picture)
      out.frame(flash ? white : black)
      if (flash) {
        clicks.push(Math.round(((performance.now() - t0) / 1000) * RATE))
        shift += DECKLINK_FRAME_MS / 4
      }
      picture++
    }
    while (((block + 1) * DECKLINK_BLOCK * 1000) / RATE <= now) {
      const pcm = new Int32Array(DECKLINK_BLOCK * CH)
      for (let i = 0; i < DECKLINK_BLOCK; i++) {
        const k = block * DECKLINK_BLOCK + i
        pcm[i * CH] = Math.round(0.5 * FULL * Math.sin((2 * Math.PI * 1000 * k) / RATE))
        pcm[i * CH + 1] = Math.round(0.25 * FULL * Math.sin((2 * Math.PI * 600 * k) / RATE))
        if (clicks.some((c) => k >= c && k < c + 48)) pcm[i * CH + 2] = Math.round(0.9 * FULL)
      }
      out.sound(pcm)
      block++
      sent++
    }
    await sleep(1)
  }
  await out.play('')
  await out.stop()

  const video = readFileSync(dump)
  const frames = video.length / UYVY_BYTES
  const raw = readFileSync(dump + '.pcm')
  assert.equal(raw.length % (CH * 4), 0)
  const pcm = new Int32Array(raw.buffer, raw.byteOffset, raw.length / 4)
  const samples = pcm.length / CH
  const channel = (c: number, from: number, to: number) => Array.from({ length: to - from }, (_, i) => pcm[(from + i) * CH + c] / FULL)
  // as long as the pictures, give or take a frame or two at the ends: 8008 for each 5
  assert.ok(Math.abs(samples - (frames * 8008) / 5) < 3 * 1602, `${samples} sample frames for ${frames} pictures`)

  // in the middle, from 1 s to the end less 0.5 s: tones on 1 and 2, nothing on 4-8, no gaps
  const [from, to] = [RATE, samples - RATE / 2]
  const rms = (xs: number[]) => Math.sqrt(xs.reduce((sum, x) => sum + x * x, 0) / xs.length)
  const tone = (xs: number[], hz: number) => {
    let [re, im] = [0, 0]
    xs.forEach((x, i) => ((re += x * Math.cos((2 * Math.PI * hz * i) / RATE)), (im += x * Math.sin((2 * Math.PI * hz * i) / RATE))))
    return (2 * Math.hypot(re, im)) / xs.length
  }
  const [one, two] = [channel(0, from, to), channel(1, from, to)]
  assert.ok(Math.abs(rms(one) - 0.5 / Math.SQRT2) < 0.005, `channel 1 at ${rms(one)}`)
  assert.ok(Math.abs(rms(two) - 0.25 / Math.SQRT2) < 0.005, `channel 2 at ${rms(two)}`)
  // the tones in each 10 ms (whole cycles of both): a gap, a jump or a change of level shows in its 10 ms. Not over the
  // whole time: a sample dropped or played twice, as the sound follows the pictures (Timeline), turns the phase a little
  const WINDOW = RATE / 100
  const worst = (xs: number[], hz: number, most: boolean) => {
    const values = Array.from({ length: Math.floor(xs.length / WINDOW) }, (_, w) => tone(xs.slice(w * WINDOW, (w + 1) * WINDOW), hz))
    return most ? Math.max(...values) : Math.min(...values)
  }
  const [one1k, one600, two600, two1k] = [worst(one, 1000, false), worst(one, 600, true), worst(two, 600, false), worst(two, 1000, true)]
  assert.ok(one1k > 0.49 && one600 < 0.01, `channel 1: ${one1k} at 1 kHz, ${one600} at 600 Hz, in 10 ms at worst`)
  assert.ok(two600 > 0.24 && two1k < 0.01, `channel 2: ${two600} at 600 Hz, ${two1k} at 1 kHz, in 10 ms at worst`)
  for (let c = 3; c < CH; c++) assert.ok(channel(c, 0, samples).every((x) => x === 0), `channel ${c + 1} is not silent`)
  const gaps = one.filter((x, i) => x === 0 && one[i + 1] === 0).length
  assert.equal(gaps, 0, 'gaps in the sound')

  // each click with its white picture
  const whites = Array.from({ length: frames }, (_, i) => video[i * UYVY_BYTES + 1] === 235).flatMap((w, i, all) => (w && !all[i - 1] ? [i] : []))
  const three = channel(2, 0, samples)
  const heard = three.flatMap((x, i) => (x > 0.5 && !(three[i - 1] > 0.5) ? [i] : []))
  assert.equal(whites.length, FLASHES.length, `white pictures at ${whites}`)
  assert.equal(heard.length, FLASHES.length, `clicks at ${heard}`)
  const offsets = heard.map((s, i) => (s / RATE - (whites[i] * 1001) / 30000) * 1000)
  const mean = offsets.reduce((a, b) => a + b, 0) / offsets.length
  const said = logs.find((l) => l.startsWith('DeckLink: sound: ')) ?? ''
  const report = `clicks ${offsets.map((o) => o.toFixed(1)).join(', ')} ms after their pictures (mean ${mean.toFixed(1)}); ${frames} pictures, ${samples} sample frames; ${said.slice(10)}`
  assert.ok(offsets.every((o) => Math.abs(o) < DECKLINK_FRAME_MS / 2 + 6), report)
  // Windows's timers tick about every 15.6 ms, so there this test sends its blocks of sound late, and the sound lands a
  // steady 10-15 ms after the pictures on the CI machines: there it may be off by half a frame, elsewhere 6 ms
  assert.ok(Math.abs(mean) < (process.platform === 'win32' ? DECKLINK_FRAME_MS / 2 : 6), report)
  assert.match(said, new RegExp(`^DeckLink: sound: ${sent} blocks of sound, \\d+ samples of silence put in, \\d+ dropped, \\d+ single samples dropped or doubled$`), said)
  console.log(`decklink, sound: ok (${report})`)
}
