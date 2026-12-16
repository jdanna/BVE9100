// A folder of the computer as the floppy in the editor's drive B: which files go on the disk, under which 8.3 names, and
// what the editor changed on it. The file work is in src/main/floppy.ts; the disk format in fat12.ts.
import { CAPACITY_CLUSTERS, CAPACITY_FILES, clustersFor, displayName, dosNames, validDosName, type FloppyFile } from './fat12'

export interface FolderEntry {
  name: string
  size: number
  modified: number
}

export interface Planned extends FolderEntry {
  /** its 8.3 name on the floppy, as the directory has it ("SHOW1   EDL") */
  dos: string
}

export interface Plan {
  files: Planned[]
  /** files the editor could use that are not on the floppy, and why */
  left: { name: string; why: string }[]
  /** bytes the files leave free */
  free: number
}

const isEdl = (name: string): boolean => /\.edl$/i.test(name)

/** Other files the floppy takes: the editor's setup files (SAVE SSU) are about 20 KB */
export const OTHER_FILES_UP_TO = 100 * 1024

/**
 * What goes on the floppy from a folder: EDL files (.edl, any name; a long name gets a short one), and small files whose
 * name already is an 8.3 name, as the editor's own files have (SETUP.SS1), so that they come back. EDLs first, then by
 * name, as long as they fit. Hidden files and others are not for the editor.
 */
export function planFloppy(entries: FolderEntry[]): Plan {
  const usable = entries
    .filter((e) => !e.name.startsWith('.') && (isEdl(e.name) || (validDosName(e.name) && e.size <= OTHER_FILES_UP_TO)))
    .sort((a, b) => Number(isEdl(b.name)) - Number(isEdl(a.name)) || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || (a.name < b.name ? -1 : 1))
  const names = dosNames(usable.map((e) => e.name))
  const files: Planned[] = []
  const left: Plan['left'] = []
  let clusters = 0
  usable.forEach((entry, i) => {
    const dos = names[i]
    const need = clustersFor(entry.size)
    if (!dos) left.push({ name: entry.name, why: 'Another file has the same name on the floppy.' })
    else if (files.length >= CAPACITY_FILES) left.push({ name: entry.name, why: `A floppy holds ${CAPACITY_FILES} files.` })
    else if (clusters + need > CAPACITY_CLUSTERS) left.push({ name: entry.name, why: entry.size > CAPACITY_CLUSTERS * 512 ? 'Too large for a floppy.' : 'The floppy is full.' })
    else {
      files.push({ ...entry, dos })
      clusters += need
    }
  })
  return { files, left, free: (CAPACITY_CLUSTERS - clusters) * 512 }
}

export interface Changes {
  /** new files, and files whose contents the editor changed */
  written: FloppyFile[]
  /** 8.3 names of files that are no longer on the floppy */
  removed: string[]
}

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i])

/** What the editor did to the floppy since `before` (8.3 name -> contents) */
export function floppyChanges(before: Map<string, Uint8Array>, after: FloppyFile[]): Changes {
  const now = new Set(after.map((f) => f.dos))
  return {
    written: after.filter((f) => {
      const was = before.get(f.dos)
      return !was || !same(was, f.data)
    }),
    removed: [...before.keys()].filter((dos) => !now.has(dos))
  }
}

const RESERVED = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i

/** A name for a file the editor made, safe on Windows, macOS and Linux: "123AS   EDL" -> "123AS.EDL" */
export function folderName(dos: string): string {
  const name = displayName(dos).replace(/[^A-Za-z0-9!#$%&'()\-@^_`{}~.]/g, '_')
  const base = name.split('.')[0]
  return RESERVED.test(base) ? `_${name}` : name || '_'
}

/** The editor marks a file deleted by renaming it: "123AS_A@" (the name, "_" up to six, a letter, "@"), and keeps the
 * file it replaces that way. Its DISK menu can take the mark off again. Returns the letter, or null. */
export function deleteMark(dos: string): string | null {
  return /^[^ ]{6}([A-Z])@$/.exec(dos.slice(0, 8))?.[1] ?? null
}

/** What kind of file it is for the editor, from its name and its first bytes */
export function fileKind(dos: string, head: Uint8Array): string {
  const ext = dos.slice(8).trimEnd()
  if (/^SS./.test(ext)) return 'Setup'
  if (ext !== 'EDL') return ''
  // the editor's own format is text with even parity in bit 7; other systems write plain text
  const text = String.fromCharCode(...head.subarray(0, 512).map((b) => b & 0x7f))
  if (/^\s*TITLE:/m.test(text) || /^\s*FCM:/m.test(text)) return 'CMX'
  if (/EDT\s+RE?EL|MASTER RECORDER|^BLOCK /m.test(text) || head.some((b) => b >= 0x80)) return 'BVE'
  return /^\d{3,4}\s+\S+\s+(V|A|B|AA)/m.test(text) ? 'CMX' : ''
}
