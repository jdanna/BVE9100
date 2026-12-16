// The Speed Editor (src/shared/speedEditor.ts): the answer to its challenge, its keys and its lamps
import assert from 'node:assert/strict'
import { authResponse, DEFAULT_PANEL_MAP, keyChanges, PANEL_KEYS, panelKey, panelLamps, readMap } from '../src/shared/speedEditor'

// challenges from a real panel, and the answers it took (timeout 600 s)
assert.equal(authResponse(0x4e669d1232d230f4n), 0xd5c2ed2520dc78ebn)
assert.equal(authResponse(0x71e200ad2c9a9844n), 0x65bc782334fcb3fcn)
assert.equal(authResponse(0x765360535bd925d5n), 0x282b21ba725a6d51n)

// codes as the panel sent them
assert.equal(panelKey(0x1a)?.id, 'SOURCE')
assert.equal(panelKey(0x1b)?.id, 'TIMELINE')
assert.equal(panelKey(0x33)?.id, 'CAM1')
assert.equal(panelKey(0x0f)?.id, 'CUT')
assert.equal(panelKey(0x2d)?.id, 'FULL_VIEW')
assert.equal(new Set(PANEL_KEYS.map((k) => k.code)).size, PANEL_KEYS.length)
assert.equal(new Set(PANEL_KEYS.map((k) => k.id)).size, PANEL_KEYS.length)
for (const id of Object.keys(DEFAULT_PANEL_MAP)) assert.ok(PANEL_KEYS.some((k) => k.id === id), id)

assert.deepEqual(keyChanges(new Set([0x33]), [0x33, 0x0f, 0, 0, 0, 0]), { down: [0x0f], up: [] })
assert.deepEqual(keyChanges(new Set([0x33, 0x0f]), [0, 0, 0, 0, 0, 0]), { down: [], up: [0x33, 0x0f] })

// P2 selected (lamp 3) lights CAM2; JOG mode lights JOG
assert.deepEqual(panelLamps(DEFAULT_PANEL_MAP, { src: 3, dial: 1 }), { keys: 1 << 15, wheel: 1 })
assert.deepEqual(panelLamps(DEFAULT_PANEL_MAP, { src: 10, dial: 0 }), { keys: 1 << 12, wheel: 2 })
assert.deepEqual(panelLamps(DEFAULT_PANEL_MAP, { src: 1, dial: 3 }), { keys: 0, wheel: 0 })
// a map saved with Hold functions keeps the Press ones; a broken one is no map
const cut = { fn: 'CUT', code: '70', label: 'CUT' }
assert.deepEqual(readMap({ CUT: { tap: cut, hold: { fn: 'REC', code: '05', label: 'CTRL+REC' } }, DIS: { hold: cut } }), { CUT: cut })
assert.deepEqual(readMap({ CUT: cut, DIS: { fn: 1 } }), { CUT: cut })
assert.equal(readMap(null), null)
console.log('speedEditor: ok')
