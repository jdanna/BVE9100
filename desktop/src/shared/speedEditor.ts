// The DaVinci Resolve Speed Editor, a USB HID panel of Blackmagic Design, as a second keyboard for the editor. Its protocol
// is from Sylvain Munaut's bmd.py (github.com/smunaut/blackmagic-misc, Apache-2.0), checked on a real unit:
// - feature report 6: a challenge and response. The panel sends nothing until the host has answered, and asks again after
//   the time it gives (600 s).
// - input report 3: the jog wheel. u8 mode, le32 value, u8 unknown. Input report 4: the keys held, six le16 codes.
// - output report 2: the key lamps, le32. Output report 3: the wheel's mode (u8 mode, le32 0, u8 255). Output report 4:
//   the lamps of SHTL, JOG and SCRL.

export const SPEED_EDITOR = { vendorId: 0x1edb, productId: 0xda0e }

/** wheel modes: 1 the position from where the mode was set, 3 the same with a dead band around 0 */
export const WHEEL_POSITION = 1
export const WHEEL_DEAD_ZERO = 3

const MASK64 = (1n << 64n) - 1n
const AUTH_EVEN = [
  0x3ae1206f97c10bc8n, 0x2a9ab32bebf244c6n, 0x20a6f8b8df9adf0an, 0xaf80ece52cfc1719n,
  0xec2ee2f7414fd151n, 0xb055adfd73344a15n, 0xa63d2e3059001187n, 0x751bf623f42e0dden
]
const AUTH_ODD = [
  0x3e22b34f502e7fden, 0x24656b981875ab1cn, 0xa17f3456df7bf8c3n, 0x6df72e1941aef698n,
  0x72226f011e66ab94n, 0x3831a3c606296b42n, 0xfd7ff81881332c89n, 0x61a3f6474ff236c6n
]
const AUTH_MASK = 0xa79a63f585d37bf0n
const rol8 = (v: bigint): bigint => ((v << 56n) | (v >> 8n)) & MASK64

/** The answer to the panel's challenge */
export function authResponse(challenge: bigint): bigint {
  const n = Number(challenge & 7n)
  let v = challenge
  for (let i = 0; i < n; i++) v = rol8(v)
  let k: bigint
  if (Number(v & 1n) === ((0x78 >> n) & 1)) k = AUTH_EVEN[n]
  else {
    v ^= rol8(v)
    k = AUTH_ODD[n]
  }
  return (v ^ (rol8(v) & AUTH_MASK) ^ k) & MASK64
}

export interface PanelKey {
  /** name, as the map keeps it */
  id: string
  /** code in input report 4 */
  code: number
  /** legend on the key */
  label: string
  /** bit in output report 2 (key lamps), or in report 4 for SHTL, JOG and SCRL (`wheelLed`) */
  led?: number
  wheelLed?: number
  /** small legend under the main one, as on the key */
  sub?: string
  /** the key's colour: dark grey if none */
  look?: 'black' | 'white' | 'red'
  /** place in the picture, in its pixels (PANEL_SIZE) from the top left */
  x: number
  y: number
  w: number
  h: number
}

// The panel from the front, measured on a photo of it, 1600 pixels wide. Six wells of keys: the edit keys and the
// timeline keys at the top, IN / OUT and the trim keys and the camera keys below, SOURCE / TIMELINE and the wheel's keys
// at the right, over the wheel.
const PITCH = 124.5
const ROW = 126.5
const KEY = 118
const at = (x0: number, y0: number, col: number, row: number, w = KEY): Pick<PanelKey, 'x' | 'y' | 'w' | 'h'> =>
  ({ x: x0 + col * PITCH, y: y0 + row * ROW, w, h: KEY })
const EDIT = (c: number, r: number) => at(94, 134, c, r)
const TIMELINE_KEYS = (c: number, r: number) => at(556, 134, c, r)
const TRIM = (c: number, r: number) => at(90, 436, c, r)
const CAMS = (c: number, r: number) => at(552, 436, c, r)

export const PANEL_KEYS: PanelKey[] = [
  { id: 'SMART_INSRT', code: 0x01, label: 'SMART\nINSRT', sub: 'CLIP', ...EDIT(0, 0) },
  { id: 'APPND', code: 0x02, label: 'APPND', sub: 'CLIP', ...EDIT(1, 0) },
  { id: 'RIPL_OWR', code: 0x03, label: 'RIPL\nO/WR', ...EDIT(2, 0) },
  { id: 'CLOSE_UP', code: 0x04, label: 'CLOSE\nUP', sub: 'YPOS', led: 0, ...EDIT(0, 1) },
  { id: 'PLACE_ON_TOP', code: 0x05, label: 'PLACE\nON TOP', ...EDIT(1, 1) },
  { id: 'SRC_OWR', code: 0x06, label: 'SRC\nO/WR', ...EDIT(2, 1) },

  { id: 'ESC', code: 0x31, label: 'ESC', sub: 'UNDO', ...TIMELINE_KEYS(0, 0) },
  { id: 'SYNC_BIN', code: 0x1f, label: 'SYNC\nBIN', ...TIMELINE_KEYS(1, 0) },
  { id: 'AUDIO_LEVEL', code: 0x2c, label: 'AUDIO\nLEVEL', sub: 'MARK', look: 'black', ...TIMELINE_KEYS(2, 0) },
  { id: 'FULL_VIEW', code: 0x2d, label: 'FULL\nVIEW', sub: 'RVW', look: 'red', ...TIMELINE_KEYS(3, 0) },
  { id: 'TRANS', code: 0x22, label: 'TRANS', sub: 'TITLE', led: 4, ...TIMELINE_KEYS(0, 1) },
  { id: 'SPLIT', code: 0x2f, label: 'SPLIT', sub: 'MOVE', ...TIMELINE_KEYS(1, 1) },
  { id: 'SNAP', code: 0x2e, label: 'SNAP', sub: '≡', led: 5, ...TIMELINE_KEYS(2, 1) },
  { id: 'RIPL_DEL', code: 0x2b, label: 'RIPL\nDEL', ...TIMELINE_KEYS(3, 1) },

  { id: 'SOURCE', code: 0x1a, label: 'SOURCE', x: 1143, y: 136, w: 182, h: 122 },
  { id: 'TIMELINE', code: 0x1b, label: 'TIMELINE', x: 1330, y: 136, w: 182, h: 122 },
  { id: 'SHTL', code: 0x1c, label: 'SHTL', wheelLed: 1, look: 'white', ...at(1143, 312, 0, 0) },
  { id: 'JOG', code: 0x1d, label: 'JOG', wheelLed: 0, look: 'white', ...at(1143, 312, 1, 0) },
  { id: 'SCRL', code: 0x1e, label: 'SCRL', wheelLed: 2, look: 'white', ...at(1143, 312, 2, 0) },

  { id: 'IN', code: 0x07, label: 'IN', sub: 'CLR', look: 'white', ...TRIM(0, 0), x: 92, w: 180 },
  { id: 'OUT', code: 0x08, label: 'OUT', sub: 'CLR', look: 'white', ...TRIM(0, 0), x: 279, w: 180 },
  { id: 'TRIM_IN', code: 0x09, label: 'TRIM\nIN', look: 'black', ...TRIM(0, 1) },
  { id: 'TRIM_OUT', code: 0x0a, label: 'TRIM\nOUT', look: 'black', ...TRIM(1, 1) },
  { id: 'ROLL', code: 0x0b, label: 'ROLL', sub: 'SLIDE', look: 'black', ...TRIM(2, 1) },
  { id: 'SLIP_SRC', code: 0x0c, label: 'SLIP\nSRC', look: 'black', ...TRIM(0, 2) },
  { id: 'SLIP_DEST', code: 0x0d, label: 'SLIP\nDEST', look: 'black', ...TRIM(1, 2) },
  { id: 'TRANS_DUR', code: 0x0e, label: 'TRANS\nDUR', sub: 'SET', look: 'black', ...TRIM(2, 2) },
  { id: 'CUT', code: 0x0f, label: 'CUT', led: 1, ...TRIM(0, 3) },
  { id: 'DIS', code: 0x10, label: 'DIS', led: 2, ...TRIM(1, 3) },
  { id: 'SMTH_CUT', code: 0x11, label: 'SMTH\nCUT', led: 3, ...TRIM(2, 3) },

  { id: 'CAM7', code: 0x39, label: 'CAM\n7', led: 6, look: 'black', ...CAMS(0, 0) },
  { id: 'CAM8', code: 0x3a, label: 'CAM\n8', led: 7, look: 'black', ...CAMS(1, 0) },
  { id: 'CAM9', code: 0x3b, label: 'CAM\n9', led: 8, look: 'black', ...CAMS(2, 0) },
  { id: 'LIVE_OWR', code: 0x30, label: 'LIVE\nO/WR', sub: 'RND', led: 9, ...CAMS(3, 0) },
  { id: 'CAM4', code: 0x36, label: 'CAM\n4', led: 10, look: 'black', ...CAMS(0, 1) },
  { id: 'CAM5', code: 0x37, label: 'CAM\n5', led: 11, look: 'black', ...CAMS(1, 1) },
  { id: 'CAM6', code: 0x38, label: 'CAM\n6', led: 12, look: 'black', ...CAMS(2, 1) },
  { id: 'VIDEO_ONLY', code: 0x25, label: 'VIDEO\nONLY', led: 13, ...CAMS(3, 1) },
  { id: 'CAM1', code: 0x33, label: 'CAM\n1', led: 14, look: 'black', ...CAMS(0, 2) },
  { id: 'CAM2', code: 0x34, label: 'CAM\n2', led: 15, look: 'black', ...CAMS(1, 2) },
  { id: 'CAM3', code: 0x35, label: 'CAM\n3', led: 16, look: 'black', ...CAMS(2, 2) },
  { id: 'AUDIO_ONLY', code: 0x26, label: 'AUDIO\nONLY', led: 17, ...CAMS(3, 2) },
  { id: 'STOP_PLAY', code: 0x3c, label: 'STOP/PLAY', ...CAMS(0, 3), w: 3 * PITCH + KEY }
]
/** the picture's size in its pixels, the black wells the keys sit in, and the wheel (centre, radius) */
export const PANEL_SIZE = { w: 1600, h: 1040 }
export const PANEL_WELLS = [
  { x: 86, y: 126, w: 384, h: 262 }, { x: 548, y: 126, w: 508, h: 262 }, { x: 1135, y: 128, w: 385, h: 138 },
  { x: 1135, y: 304, w: 385, h: 134 }, { x: 82, y: 428, w: 384, h: 514 }, { x: 544, y: 428, w: 508, h: 514 }
]
export const WHEEL = { x: 1325, y: 740, r: 198 }

export const panelKey = (code: number): PanelKey | undefined => PANEL_KEYS.find((k) => k.code === code)

/** A key of the editor, as its keyboard page gives it: function name, wire code (hex) and legend */
export interface EditorKey {
  fn: string
  code: string
  label: string
}
/** The editor key each panel key presses, by PanelKey.id */
export type PanelMap = Record<string, EditorKey>

/** A map as settings keep it. A map saved with a Hold function ({ tap, hold } for each key) keeps its tap. */
export function readMap(saved: unknown): PanelMap | null {
  if (!saved || typeof saved !== 'object') return null
  const map: PanelMap = {}
  for (const [id, value] of Object.entries(saved as Record<string, unknown>)) {
    const key = (value && typeof value === 'object' && 'tap' in value ? (value as { tap?: unknown }).tap : value) as EditorKey | undefined
    if (key && typeof key.fn === 'string' && typeof key.code === 'string' && typeof key.label === 'string') map[id] = key
  }
  return map
}

const key = (fn: string, code: string, label = fn): EditorKey => ({ fn, code, label })
export const DEFAULT_PANEL_MAP: PanelMap = {
  SOURCE: key('P1', '61'),
  TIMELINE: key('R', 'e2'),
  CAM1: key('MONI-P1', 'f1', 'P1'),
  CAM2: key('MONI-P2', 'f2', 'P2'),
  CAM3: key('MONI-P3', 'f3', 'P3'),
  CAM4: key('MONI-AUX1', 'f7', 'AUX1'),
  CAM5: key('MONI-AUX2', 'f8', 'AUX2'),
  CAM6: key('MONI-BLACK', 'f9', 'BLACK'),
  CUT: key('CUT', '70'),
  DIS: key('DISS', '60'),
  SMTH_CUT: key('KEY', '3a'),
  IN: key('MARK-IN', '6d', 'MARK IN'),
  OUT: key('MARK-OUT', '2c', 'MARK OUT'),
  SHTL: key('SHTL', 'ed'),
  JOG: key('JOG', 'ee'),
  SCRL: key('DMC', 'ef'),
  SNAP: key('BS', '5e'),
  RIPL_DEL: key('FS', '5c'),
  FULL_VIEW: key('PREVIEW', 'e1')
}

/** The editor's key lamps, as its keyboard page has them: src 1 R, 2-7 P1-P6, 8 AUX1, 9 AUX2, 10 BLACK; dial 0 SHTL,
 *  1 JOG, 2 DMC, 3 off */
export interface EditorLamps {
  src: number
  dial: number
}
const SOURCE_LAMP: Record<string, number> = {
  'MONI-R': 1, 'MONI-P1': 2, 'MONI-P2': 3, 'MONI-P3': 4, 'MONI-P4': 5, 'MONI-P5': 6, 'MONI-P6': 7, 'MONI-AUX1': 8, 'MONI-AUX2': 9, 'MONI-BLACK': 10
}
export const DIAL_FN = ['SHTL', 'JOG', 'DMC']

/** Output reports 2 and 4: a key with a lamp lights when its function's lamp is lit on the editor */
export function panelLamps(map: PanelMap, lamps: EditorLamps): { keys: number; wheel: number } {
  let keys = 0
  let wheel = 0
  for (const k of PANEL_KEYS) {
    const fn = map[k.id]?.fn
    if (!fn) continue
    const on = SOURCE_LAMP[fn] !== undefined ? SOURCE_LAMP[fn] === lamps.src : DIAL_FN.indexOf(fn) === lamps.dial && lamps.dial < 3
    if (!on) continue
    if (k.led !== undefined) keys |= 1 << k.led
    if (k.wheelLed !== undefined) wheel |= 1 << k.wheelLed
  }
  return { keys: keys >>> 0, wheel }
}

/** The keys in report 4 that are new, and those let go */
export function keyChanges(held: Set<number>, report: number[]): { down: number[]; up: number[] } {
  const now = new Set(report.filter((c) => c !== 0))
  return { down: [...now].filter((c) => !held.has(c)), up: [...held].filter((c) => !now.has(c)) }
}
