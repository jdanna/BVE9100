// The floppy folder: FAT12 images as the editor's drive reads and writes them, and what goes between them and the folder
import assert from 'node:assert/strict'
import { buildImage, CAPACITY_CLUSTERS, displayName, dosNames, IMAGE_SIZE, readImage, validDosName, type FloppyFile } from '../src/shared/fat12'
import { deleteMark, fileKind, floppyChanges, folderName, planFloppy } from '../src/shared/floppy'

const bytes = (n: number, seed = 1): Uint8Array => Uint8Array.from({ length: n }, (_, i) => (i * 7 + seed * 13) & 0xff)
const text = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0))
const at = new Date(2026, 11, 15, 19, 46, 30).getTime()

// names
assert.equal(validDosName('show1.edl'), 'SHOW1   EDL')
assert.equal(validDosName('SU1.SS1'), 'SU1     SS1')
assert.equal(validDosName('123AS_A@.EDL'), '123AS_A@EDL')
assert.equal(validDosName('README'), 'README     ')
for (const bad of ['My Show.edl', 'toolongname.edl', 'a.b.edl', 'x.edl4', '.edl', 'a+b.edl']) assert.equal(validDosName(bad), null, bad)
assert.deepEqual(dosNames(['SHOW1.EDL', 'My Show Final.edl', 'my show 2.edl', 'MYSHOW.EDL', 'show1.edl', 'Ünïcode name.edl', '+++.edl', 'notes.text']),
  ['SHOW1   EDL', 'MYSHO1  EDL', 'MYSHO2  EDL', 'MYSHOW  EDL', null, 'UNICOD  EDL', 'FILE    EDL', 'NOTES   TEX'])
assert.equal(displayName('123AS   EDL'), '123AS.EDL')
assert.equal(displayName('README     '), 'README')
assert.equal(folderName('123AS_A@EDL'), '123AS_A@.EDL')
assert.equal(folderName('AUX     EDL'), '_AUX.EDL')
assert.equal(folderName('A*B?    EDL'), 'A_B_.EDL')
assert.equal(deleteMark('123AS_A@EDL'), 'A')
assert.equal(deleteMark('SHOW12B@EDL'), 'B')
assert.equal(deleteMark('123AS   EDL'), null)

// an image and back: sizes across cluster boundaries, an empty file, dates
const files: FloppyFile[] = [
  { dos: 'CMX1    EDL', data: text('TITLE: TEST\r\nFCM: NON-DROP FRAME\r\n'), modified: at },
  { dos: 'EMPTY   EDL', data: new Uint8Array(), modified: at },
  { dos: 'ONE     EDL', data: bytes(512), modified: at },
  { dos: 'TWO     EDL', data: bytes(513, 2), modified: at },
  { dos: 'BIG     SS1', data: bytes(100_000, 3), modified: at }
]
const img = buildImage(files, 'MY EDLS')
assert.equal(img.length, IMAGE_SIZE)
const view = new DataView(img.buffer)
// the BIOS parameter block of a 1.44 MB disk, as tools/mkfat12.py writes it for the system disks
assert.deepEqual([view.getUint16(11, true), img[13], view.getUint16(14, true), img[16], view.getUint16(17, true), view.getUint16(19, true), img[21], view.getUint16(22, true), view.getUint16(24, true), view.getUint16(26, true)],
  [512, 1, 1, 2, 224, 2880, 0xf0, 9, 18, 2])
assert.deepEqual([img[510], img[511]], [0x55, 0xaa])
assert.deepEqual([...img.subarray(512, 515)], [0xf0, 0xff, 0xff]) // media byte and end of chain in FAT 1
assert.deepEqual(img.subarray(512, 512 + 9 * 512), img.subarray(512 + 9 * 512, 512 + 18 * 512)) // FAT 2 = FAT 1
assert.equal(String.fromCharCode(...img.subarray(33 * 512, 33 * 512 + 6)), 'TITLE:') // the first file starts the data area
const back = readImage(img)
assert.equal(back.label, 'MY EDLS')
assert.deepEqual(back.files.map((f) => f.dos), files.map((f) => f.dos))
back.files.forEach((f, i) => {
  assert.deepEqual(f.data, files[i].data, f.dos)
  assert.equal(f.modified, at, f.dos)
})

// a file in pieces, as the editor leaves one after deleting and saving: the chain is followed
{
  const three = bytes(1536, 9)
  const pieces = buildImage([{ dos: 'PIECES  EDL', data: three, modified: at }])
  const fat = 512, data = 33 * 512
  // clusters 2 -> 4 -> 3, with the second and third sectors swapped to match
  const set = (n: number, v: number): void => {
    const o = fat + ((n * 3) >> 1)
    if (n & 1) { pieces[o] = (pieces[o] & 0x0f) | ((v << 4) & 0xf0); pieces[o + 1] = v >> 4 }
    else { pieces[o] = v & 0xff; pieces[o + 1] = (pieces[o + 1] & 0xf0) | (v >> 8) }
  }
  set(2, 4); set(4, 3); set(3, 0xfff)
  pieces.set(three.subarray(512, 1024), data + 2 * 512)
  pieces.set(three.subarray(1024, 1536), data + 512)
  assert.deepEqual(readImage(pieces).files[0].data, three)
}

// a file the editor wrote: no date (0), and a deleted entry that is skipped
{
  const disk = buildImage([{ dos: 'OLD     EDL', data: text('x'), modified: at }, { dos: 'NEW     EDL', data: text('y'), modified: at }])
  const root = 19 * 512
  disk.fill(0, root + 2 * 32 + 22, root + 2 * 32 + 26)
  disk[root + 32] = 0xe5
  const read = readImage(disk)
  assert.deepEqual(read.files.map((f) => [f.dos, f.modified]), [['NEW     EDL', 0]])
}

assert.throws(() => buildImage([{ dos: 'HUGE    EDL', data: new Uint8Array(CAPACITY_CLUSTERS * 512 + 1), modified: at }]), /do not fit/)
assert.throws(() => readImage(new Uint8Array(1024)), /Not a FAT12/)

// what of a folder goes on the floppy
{
  const plan = planFloppy([
    { name: 'notes.txt', size: 100, modified: at }, // an 8.3 name: the editor may have written it
    { name: 'Picture of me.jpg', size: 2_000_000, modified: at }, // not for the editor
    { name: 'My Show Final.edl', size: 900, modified: at },
    { name: '.hidden.edl', size: 10, modified: at },
    { name: 'SHOW1.EDL', size: 800, modified: at },
    { name: 'video.mov', size: 1_400_000, modified: at }, // an 8.3 name, but too large to be the editor's
    { name: 'huge.edl', size: 1_500_000, modified: at },
    { name: 'SU1.SS1', size: 19761, modified: at }
  ])
  assert.deepEqual(plan.files.map((f) => [f.name, f.dos]), [['My Show Final.edl', 'MYSHOW  EDL'], ['SHOW1.EDL', 'SHOW1   EDL'], ['notes.txt', 'NOTES   TXT'], ['SU1.SS1', 'SU1     SS1']])
  assert.deepEqual(plan.left, [{ name: 'huge.edl', why: 'Too large for a floppy.' }])
  assert.equal(plan.free, (CAPACITY_CLUSTERS - 2 - 2 - 1 - 39) * 512)
}

// what the editor changed
{
  const before = new Map([['A       EDL', text('a')], ['B       EDL', text('b')], ['C       EDL', text('c')]])
  const { written, removed } = floppyChanges(before, [
    { dos: 'A       EDL', data: text('a'), modified: 0 },
    { dos: 'B       EDL', data: text('b2'), modified: 0 },
    { dos: 'D       EDL', data: text('d'), modified: 0 }
  ])
  assert.deepEqual(written.map((f) => f.dos), ['B       EDL', 'D       EDL'])
  assert.deepEqual(removed, ['C       EDL'])
}

// formats: the editor's own is text with even parity; CMX is plain text
{
  const parity = (s: string): Uint8Array => Uint8Array.from(s, (c) => { const b = c.charCodeAt(0); let n = 0; for (let v = b; v; v >>= 1) n += v & 1; return n & 1 ? b | 0x80 : b })
  assert.equal(fileKind('OWN     EDL', parity('\0\0\r\n\x0f@COMMENT\r\n\0EDT   REL   MODE  TYP P S  T     P-VTR IN\r\n')), 'BVE')
  assert.equal(fileKind('CMX     EDL', text('TITLE: SHOW\nFCM: DROP FRAME\n\n001  001      V     C        01:00:00;00 01:00:05;00 01:00:00;00 01:00:05;00\n')), 'CMX')
  assert.equal(fileKind('BARE    EDL', text('001  AX       V     C        00:00:00:00 00:00:05:00 01:00:00:00 01:00:05:00\n')), 'CMX')
  assert.equal(fileKind('SU1     SS1', bytes(100)), 'Setup')
  assert.equal(fileKind('NOTES   TXT', text('hello')), '')
}
console.log('floppy: ok')
