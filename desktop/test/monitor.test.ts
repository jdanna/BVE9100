// Where the recorder's monitor goes by itself: npm test
import assert from 'node:assert/strict'
import { AutoMonitor, type MonitorCues, monitorSources, SETTLE_MS } from '../src/shared/monitor'

const idle: MonitorCues = { recording: 0, editing: false, source: 2, pgm: 2 }
const at = (more: Partial<MonitorCues>): MonitorCues => ({ ...idle, ...more })
/** Where the monitor goes at each step of [ms, cues] */
const run = (...steps: [number, MonitorCues][]): (string | null)[] => {
  const auto = new AutoMonitor()
  return steps.map(([time, cues]) => auto.next(cues, time))
}

// an edit, as AUTO REC runs it: preroll, recording (with the edit's own cut), post-roll with the editor setting the source
// back, the end of the edit, and the editor's own changes just after it
assert.deepEqual(run([0, idle], [100, at({ editing: true })], [5000, at({ editing: true, recording: 0x7c })], [6000, at({ editing: true, recording: 0x7c, pgm: 3 })],
  [8000, at({ editing: true, pgm: 3 })], [8100, at({ editing: true, source: 3, pgm: 3 })], [9000, at({ source: 3, pgm: 3 })], [9100, at({ source: 2, pgm: 2 })]),
[null, 'program', 'tape', null, null, null, 'program', null])
// a recording without an edit, from the recorder's own buttons
assert.deepEqual(run([0, idle], [100, at({ recording: 0x04 })], [3000, idle], [3100, at({ pgm: 4 })]), [null, 'tape', 'program', null])
// a preview: PGM from start to end
assert.deepEqual(run([0, idle], [100, at({ editing: true })], [5000, at({ editing: true, pgm: 3 })], [9000, idle]), [null, 'program', null, 'program'])
// the operator changes the source, or the switcher's program, when no edit runs
assert.deepEqual(run([0, idle], [100, at({ source: 3 })], [200, at({ source: 3, pgm: 5 })], [300, at({ source: 3, pgm: 5 })]), [null, 'program', 'program', null])
// and again after the editor settles
assert.deepEqual(run([0, at({ editing: true })], [1000, idle], [1000 + SETTLE_MS, at({ source: 4 })]), [null, 'program', 'program'])

// E-E while recording: the program on the tracks that record
assert.deepEqual(monitorSources('program', 0), { picture: 'program', sound: 'program' })
assert.deepEqual(monitorSources('tape', 0), { picture: 'tape', sound: 'tape' })
assert.deepEqual(monitorSources('tape', 0x7c), { picture: 'program', sound: 'program' })
assert.deepEqual(monitorSources('tape', 0x04), { picture: 'program', sound: 'tape' })
assert.deepEqual(monitorSources('tape', 0x18), { picture: 'tape', sound: 'program' })
console.log('recorder monitor: ok')
