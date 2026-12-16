// MS-DOS FAT12 floppy images, as the BVE-9100's floppy drives read and write them: 1.44 MB, 512-byte sectors,
// one sector a cluster, two FATs and a root directory of 224 entries (the same layout as tools/mkfat12.py makes
// for the system disks). No subdirectories: the editor makes none.

export const IMAGE_SIZE = 1474560
const BPS = 512
const SECTORS = 2880
const SPF = 9 // sectors per FAT
const ROOT_ENTRIES = 224
const RESERVED = 1
const FATS = 2
const ROOT_START = RESERVED + FATS * SPF // 19
const DATA_START = ROOT_START + (ROOT_ENTRIES * 32) / BPS // 33
const CLUSTERS = SECTORS - DATA_START // 2847, numbered from 2

export interface FloppyFile {
  /** the 8.3 name as the directory has it: 8 + 3 characters, space padded, e.g. "123AS   EDL" */
  dos: string
  data: Uint8Array
  /** milliseconds since 1970, from the directory's date and time; 0 when they are not a date (the editor writes 0) */
  modified: number
}

export interface Floppy {
  label: string
  files: FloppyFile[]
}

/** "123AS   EDL" -> "123AS.EDL" */
export function displayName(dos: string): string {
  const base = dos.slice(0, 8).trimEnd()
  const ext = dos.slice(8, 11).trimEnd()
  return ext ? `${base}.${ext}` : base
}

/** Characters DOS allows in a name, besides letters and digits */
const DOS_CHARS = /^[A-Z0-9!#$%&'()\-@^_`{}~]+$/

/** The 8.3 name of a file name that already is one, whatever its case ("show1.edl" -> "SHOW1   EDL"), or null */
export function validDosName(name: string): string | null {
  const m = /^([^.]{1,8})(?:\.([^.]{1,3}))?$/.exec(name.toUpperCase())
  if (!m || !DOS_CHARS.test(m[1]) || (m[2] && !DOS_CHARS.test(m[2]))) return null
  return m[1].padEnd(8) + (m[2] ?? '').padEnd(3)
}

/** The longest base name the editor lets you type for a file (SAVE EDL, FILE NAME = ?). It uses the last two of the
 * eight characters to mark deleted files ("123AS_A@"). */
export const EDITOR_NAME_LENGTH = 6

/**
 * 8.3 names for files of the computer's folder, in their order. A name that already is a DOS name keeps it. Others get
 * the letters and digits of their name, at most six as the editor's own, and their extension; a number at the end tells
 * apart those that would be the same. Returns null for a file that gets no name.
 */
export function dosNames(names: string[]): (string | null)[] {
  const taken = new Set<string>()
  const out: (string | null)[] = names.map((name) => {
    const dos = validDosName(name)
    if (!dos || taken.has(dos)) return null
    taken.add(dos)
    return dos
  })
  names.forEach((name, i) => {
    if (out[i] || validDosName(name)) return
    const dot = name.lastIndexOf('.')
    const clean = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '')
    const ext = clean(dot > 0 ? name.slice(dot + 1) : '').slice(0, 3)
    const base = clean(dot > 0 ? name.slice(0, dot) : name).slice(0, EDITOR_NAME_LENGTH) || 'FILE'
    for (let n = 0; n < 100_000; n++) {
      const tail = n ? String(n) : ''
      const dos = (base.slice(0, Math.max(1, EDITOR_NAME_LENGTH - tail.length)) + tail).slice(0, 8).padEnd(8) + ext.padEnd(3)
      if (!taken.has(dos)) {
        taken.add(dos)
        out[i] = dos
        return
      }
    }
  })
  return out
}

function dosDateTime(ms: number): { date: number; time: number } {
  const d = new Date(ms)
  const year = Math.min(Math.max(d.getFullYear(), 1980), 2107)
  return {
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)
  }
}

function fromDosDateTime(date: number, time: number): number {
  const month = (date >> 5) & 15
  const day = date & 31
  if (!month || month > 12 || !day) return 0
  return new Date(1980 + (date >> 9), month - 1, day, time >> 11, (time >> 5) & 63, (time & 31) * 2).getTime()
}

/** Clusters a file of this many bytes takes */
export const clustersFor = (bytes: number): number => Math.ceil(bytes / BPS)
/** What the files on one disk can add up to, in clusters */
export const CAPACITY_CLUSTERS = CLUSTERS
/** Directory entries for files: one of the 224 is the volume label */
export const CAPACITY_FILES = ROOT_ENTRIES - 1

/** The volume serial number in a boot sector */
export const serialOf = (img: Uint8Array): number => new DataView(img.buffer, img.byteOffset, img.byteLength).getUint32(39, true)

/** A blank formatted 1.44 MB disk with these files on it, in this order. Throws when they do not fit. */
export function buildImage(files: FloppyFile[], label = 'BVE9100EDL', serial = (Date.now() / 1000) >>> 0): Uint8Array {
  const img = new Uint8Array(IMAGE_SIZE)
  const view = new DataView(img.buffer)
  const ascii = (at: number, text: string, length: number): void => {
    for (let i = 0; i < length; i++) img[at + i] = i < text.length ? text.charCodeAt(i) & 0x7f : 0x20
  }
  const name11 = label.toUpperCase().replace(/[^A-Z0-9 _-]/g, '').slice(0, 11).padEnd(11)
  // boot sector and BIOS parameter block
  img.set([0xeb, 0x3c, 0x90], 0)
  ascii(3, 'BVE9100 ', 8)
  view.setUint16(11, BPS, true)
  img[13] = 1 // sectors per cluster
  view.setUint16(14, RESERVED, true)
  img[16] = FATS
  view.setUint16(17, ROOT_ENTRIES, true)
  view.setUint16(19, SECTORS, true)
  img[21] = 0xf0 // media: 3.5" 1.44 MB
  view.setUint16(22, SPF, true)
  view.setUint16(24, 18, true) // sectors per track
  view.setUint16(26, 2, true) // heads
  img[38] = 0x29
  view.setUint32(39, serial >>> 0, true)
  ascii(43, name11, 11)
  ascii(54, 'FAT12   ', 8)
  img[510] = 0x55
  img[511] = 0xaa

  const fat = new Uint8Array(SPF * BPS)
  const setFat = (n: number, value: number): void => {
    const at = (n * 3) >> 1
    if (n & 1) {
      fat[at] = (fat[at] & 0x0f) | ((value << 4) & 0xf0)
      fat[at + 1] = (value >> 4) & 0xff
    } else {
      fat[at] = value & 0xff
      fat[at + 1] = (fat[at + 1] & 0xf0) | ((value >> 8) & 0x0f)
    }
  }
  setFat(0, 0xff0)
  setFat(1, 0xfff)

  if (files.length > CAPACITY_FILES) throw new Error(`Too many files for a floppy: ${files.length}, at most ${CAPACITY_FILES}.`)
  const used = files.reduce((n, f) => n + clustersFor(f.data.length), 0)
  if (used > CLUSTERS) throw new Error(`The files do not fit on a floppy: ${used * BPS} bytes, at most ${CLUSTERS * BPS}.`)

  const root = ROOT_START * BPS
  const entry = (index: number, name: string, attr: number, cluster: number, size: number, modified: number): void => {
    const at = root + index * 32
    ascii(at, name, 11)
    img[at + 11] = attr
    const { date, time } = dosDateTime(modified)
    view.setUint16(at + 22, time, true)
    view.setUint16(at + 24, date, true)
    view.setUint16(at + 26, cluster, true)
    view.setUint32(at + 28, size, true)
  }
  entry(0, name11, 0x08, 0, 0, Date.now())
  let next = 2
  files.forEach((file, i) => {
    const n = clustersFor(file.data.length)
    for (let c = 0; c < n; c++) setFat(next + c, c === n - 1 ? 0xfff : next + c + 1)
    img.set(file.data, (DATA_START + next - 2) * BPS)
    entry(i + 1, file.dos, 0x20, n ? next : 0, file.data.length, file.modified || Date.now())
    next += n
  })
  for (let i = 0; i < FATS; i++) img.set(fat, (RESERVED + i * SPF) * BPS)
  return img
}

/** The volume label and the files in the root directory of a FAT12 image. Throws when it is not one. */
export function readImage(img: Uint8Array): Floppy {
  if (img.length < BPS) throw new Error('Not a floppy image')
  const view = new DataView(img.buffer, img.byteOffset, img.byteLength)
  const bps = view.getUint16(11, true)
  const spc = img[13]
  const reserved = view.getUint16(14, true)
  const fats = img[16]
  const rootEntries = view.getUint16(17, true)
  const spf = view.getUint16(22, true)
  if (![512, 1024].includes(bps) || !spc || !fats || !spf || !rootEntries) throw new Error('Not a FAT12 floppy image')
  const rootStart = (reserved + fats * spf) * bps
  const dataStart = rootStart + Math.ceil((rootEntries * 32) / bps) * bps
  const clusterBytes = spc * bps
  const fatAt = reserved * bps
  const clusters = Math.floor((img.length - dataStart) / clusterBytes) + 2
  const fatEntry = (n: number): number => {
    const at = fatAt + ((n * 3) >> 1)
    const v = img[at] | (img[at + 1] << 8)
    return n & 1 ? v >> 4 : v & 0xfff
  }
  const text = (at: number, length: number): string => String.fromCharCode(...img.subarray(at, at + length))
  let label = ''
  const files: FloppyFile[] = []
  for (let i = 0; i < rootEntries; i++) {
    const at = rootStart + i * 32
    if (at + 32 > img.length || img[at] === 0) break
    const attr = img[at + 11]
    if (img[at] === 0xe5 || attr === 0x0f) continue // deleted, long-name part
    if (attr & 0x08) {
      label ||= text(at, 11).trimEnd()
      continue
    }
    if (attr & 0x10) continue // a folder
    const size = view.getUint32(at + 28, true)
    const data = new Uint8Array(size)
    let cluster = view.getUint16(at + 26, true)
    let got = 0
    const seen = new Set<number>()
    while (got < size && cluster >= 2 && cluster < clusters && cluster < 0xff8 && !seen.has(cluster)) {
      seen.add(cluster)
      const from = dataStart + (cluster - 2) * clusterBytes
      const piece = img.subarray(from, Math.min(from + clusterBytes, from + size - got))
      data.set(piece, got)
      got += piece.length
      cluster = fatEntry(cluster)
    }
    let dos = text(at, 11)
    if (dos.charCodeAt(0) === 0x05) dos = 'å' + dos.slice(1)
    files.push({ dos, data: got === size ? data : data.subarray(0, got), modified: fromDosDateTime(view.getUint16(at + 24, true), view.getUint16(at + 22, true)) })
  }
  return { label, files }
}
