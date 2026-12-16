import { watch, type FSWatcher } from 'fs'
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'fs/promises'
import { join } from 'path'
import { buildImage, displayName, readImage, serialOf } from '@shared/fat12'
import { deleteMark, fileKind, floppyChanges, folderName, planFloppy, type FolderEntry } from '@shared/floppy'
import type { FloppyEntry, FloppyState } from '@shared/types'

const POLL_MS = 1000
/** seconds without a sector written before the floppy's files are copied out: the editor writes a file in bursts */
const SETTLE_S = 1.5
const DRIVE = 'b'

interface DiskInfo {
  drive: string
  present: boolean
  writes: number
  idle: number
  busy: boolean
  path: string
}

export interface FloppyHost {
  /** the emulator's HTTP port while it is running and has booted (drive B holds a system disk until then), else null */
  port(): number | null
  /** moves a file of the folder to the system's trash */
  trash(path: string): Promise<void>
  /** where {folder, inserted} are kept */
  load(): { folder?: string; inserted?: boolean }
  save(value: { folder: string | null; inserted: boolean }): void
}

/**
 * A folder of the computer as the floppy in the editor's drive B. Insert builds a 1.44 MB FAT12 image of the folder's files
 * (src/shared/floppy.ts says which) and puts it in the emulator's drive (POST /disk/b), which tells the editor the disk
 * changed. When the editor has written to it and stopped (GET /disks), the files it made or changed are copied to the
 * folder, and those it took off go to the trash. Drive A, with the system disk, is never touched.
 */
export class FloppyDrive {
  private folder: string | null
  private inserted: boolean
  private inDrive = false
  /** of the emulator the floppy is in: a new emulator starts with the system disk in B */
  private inPort: number | null = null
  /** what the floppy held when the editor last left it: 8.3 name -> contents */
  private baseline = new Map<string, Uint8Array>()
  /** 8.3 name -> file name in the folder */
  private names = new Map<string, string>()
  /** the folder's files (name -> size and time) as they were put on the floppy, or written from it */
  private known = new Map<string, string>()
  private writes = 0
  /** the volume serial number of the image put in: a floppy without it is not the folder's */
  private volume = 0
  private files: FloppyEntry[] = []
  private left: FloppyState['left'] = []
  private free = 0
  private stale = false
  private note = ''
  private error: string | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private watcher: FSWatcher | null = null
  private relist: ReturnType<typeof setTimeout> | null = null

  constructor(private image: string, private host: FloppyHost, private onState: (state: FloppyState) => void) {
    const saved = host.load()
    this.folder = saved.folder || null
    this.inserted = !!saved.inserted && !!this.folder
    this.watchFolder()
    void this.serial(() => this.list())
    void this.poll()
  }

  get state(): FloppyState {
    return { folder: this.folder, inserted: this.inserted, inDrive: this.inDrive, files: this.files, left: this.left, free: this.free, stale: this.stale, note: this.note, error: this.error }
  }

  private publish(): void {
    this.onState(this.state)
  }

  /** one thing at a time: a sync must not run while the image is being replaced */
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work)
    this.queue = run.catch(() => undefined)
    return run
  }

  private remember(): void {
    this.host.save({ folder: this.folder, inserted: this.inserted })
  }

  /** The folder chosen in a dialog: it goes in the drive at once, after what the editor wrote to the last one is saved */
  choose(folder: string): Promise<void> {
    return this.serial(async () => {
      await this.syncNow()
      this.folder = folder
      this.inserted = true
      this.remember()
      this.watchFolder()
      await this.putIn()
    })
  }

  insert(): Promise<void> {
    return this.serial(async () => {
      if (!this.folder) throw new Error('Choose a folder first.')
      await this.syncNow()
      this.inserted = true
      this.remember()
      await this.putIn()
    })
  }

  eject(): Promise<void> {
    return this.serial(async () => {
      await this.syncNow()
      this.inserted = false
      this.remember()
      const port = this.host.port()
      if (port !== null && this.inDrive) await this.post(port, '')
      this.inDrive = false
      this.inPort = null
      this.baseline.clear()
      this.note = 'Ejected. Drive B is empty.'
      await this.list()
    })
  }

  /** Copies out what the editor wrote and has not been copied yet: before the emulator stops */
  sync(): Promise<void> {
    return this.serial(() => this.syncNow())
  }

  /** The folder's files that would go on the floppy, without putting them there */
  private async scan(): Promise<{ entries: FolderEntry[]; plan: ReturnType<typeof planFloppy> } | null> {
    if (!this.folder) return null
    const entries: FolderEntry[] = []
    for (const name of await readdir(this.folder)) {
      try {
        const info = await stat(join(this.folder, name))
        if (info.isFile()) entries.push({ name, size: info.size, modified: info.mtimeMs })
      } catch {
        // gone meanwhile
      }
    }
    return { entries, plan: planFloppy(entries) }
  }

  private async list(): Promise<void> {
    try {
      const scanned = await this.scan()
      this.error = null
      if (!scanned) {
        this.files = []
        this.left = []
        this.free = 0
        this.stale = false
      } else {
        const { plan } = scanned
        const head = async (name: string): Promise<Uint8Array> => {
          try {
            return (await readFile(join(this.folder!, name))).subarray(0, 512)
          } catch {
            return new Uint8Array()
          }
        }
        const change = (f: FolderEntry): FloppyEntry['change'] => {
          if (!this.inDrive) return null
          const was = this.known.get(f.name)
          return was === undefined ? 'new' : was !== `${f.size} ${f.modified}` ? 'changed' : null
        }
        this.files = await Promise.all(plan.files.map(async (f) => ({ name: f.name, dos: displayName(f.dos), size: f.size, modified: f.modified, kind: fileKind(f.dos, await head(f.name)), deleted: deleteMark(f.dos), change: change(f) })))
        this.left = plan.left
        this.free = plan.free
        // on the floppy, files are what was put there or written from it; the folder may have more or other ones since
        this.stale = this.inDrive && (plan.files.length !== this.known.size || plan.files.some((f) => this.known.get(f.name) !== `${f.size} ${f.modified}`))
      }
    } catch (err) {
      this.error = `The folder cannot be read: ${(err as Error).message}`
      this.files = []
      this.left = []
    }
    this.publish()
  }

  private watchFolder(): void {
    this.watcher?.close()
    this.watcher = null
    if (!this.folder) return
    try {
      this.watcher = watch(this.folder, () => {
        if (this.relist) clearTimeout(this.relist)
        this.relist = setTimeout(() => void this.serial(() => this.list()), 300)
      })
      this.watcher.on('error', () => undefined)
    } catch {
      // the folder is gone: the list says so
    }
  }

  private async post(port: number, path: string): Promise<void> {
    const reply = await fetch(`http://127.0.0.1:${port}/disk/${DRIVE}`, { method: 'POST', body: path, signal: AbortSignal.timeout(3000) })
    if (reply.status === 404 && (await reply.text()) === 'unknown endpoint') throw new Error('This emulator cannot change disks. Run npm run build:desktop.')
    if (!reply.ok) throw new Error(`The emulator did not take the floppy (${reply.status}).`)
  }

  /** the floppy image as the emulator holds it now */
  private async read(port: number): Promise<Uint8Array | null> {
    const reply = await fetch(`http://127.0.0.1:${port}/disk/${DRIVE}`, { signal: AbortSignal.timeout(3000) }).catch(() => null)
    return reply?.ok ? new Uint8Array(await reply.arrayBuffer()) : null
  }

  private async disk(port: number): Promise<DiskInfo | null> {
    try {
      const reply = await fetch(`http://127.0.0.1:${port}/disks`, { signal: AbortSignal.timeout(1500) })
      if (!reply.ok) return null
      return ((await reply.json()) as DiskInfo[]).find((d) => d.drive.toLowerCase() === DRIVE) ?? null
    } catch {
      return null
    }
  }

  /** Builds the image from the folder and puts it in drive B, if the emulator has booted; else when it has */
  private async putIn(): Promise<void> {
    this.error = null
    const scanned = await this.scan()
    if (!scanned) return
    const port = this.host.port()
    if (port === null) {
      this.note = 'The floppy goes in drive B when the editor has started.'
      await this.list()
      return
    }
    const files = []
    for (const f of scanned.plan.files) files.push({ dos: f.dos, data: new Uint8Array(await readFile(join(this.folder!, f.name))), modified: f.modified })
    const name = this.folder!.split(/[\\/]/).filter(Boolean).pop() ?? ''
    const serial = (Math.random() * 0x1_0000_0000) >>> 0
    const image = buildImage(files, name.replace(/[^A-Za-z0-9]/g, '').slice(0, 11) || 'BVE9100EDL', serial)
    await mkdir(join(this.image, '..'), { recursive: true })
    await writeFile(this.image, image)
    await this.post(port, this.image)
    // what the drive holds now must be this image, or a later sync would take its differences for the editor's work
    const held = await this.read(port)
    if (!held || held.length !== image.length || !held.every((b, i) => b === image[i])) {
      this.inDrive = false
      throw new Error('The emulator did not take the new floppy. Run npm run build:desktop.')
    }
    this.volume = serial
    this.baseline = new Map(files.map((f) => [f.dos, f.data]))
    this.names = new Map(scanned.plan.files.map((f) => [f.dos, f.name]))
    this.known = new Map(scanned.plan.files.map((f) => [f.name, `${f.size} ${f.modified}`]))
    this.writes = 0
    this.inDrive = true
    this.inPort = port
    this.note = `In drive B: ${files.length} file${files.length === 1 ? '' : 's'}.`
    await this.list()
  }

  /** Waits, ten seconds at most, until the editor has not written to the floppy for a moment: not in the middle of a save */
  private async settled(port: number): Promise<void> {
    for (const end = Date.now() + 10_000; Date.now() < end; await new Promise((done) => setTimeout(done, 200))) {
      const disk = await this.disk(port)
      if (!disk || (!disk.busy && (disk.writes === this.writes || disk.idle >= SETTLE_S))) return
    }
  }

  /** Reads the floppy back from the emulator and copies to the folder what the editor changed since the last time */
  private async syncNow(): Promise<void> {
    const port = this.host.port()
    if (!this.inDrive || !this.folder || port === null || port !== this.inPort) return
    await this.settled(port)
    const bytes = await this.read(port)
    if (!bytes?.length) return // ejected meanwhile
    if (bytes.length < 512 || serialOf(bytes) !== this.volume) {
      // another disk, or the editor formatted this one (DISK, HNDL VOLUME): its files are not the folder's to delete
      this.inDrive = false
      this.inPort = null
      this.note = 'The floppy in drive B is no longer the folder\'s (the editor may have formatted it). Nothing was copied. Refresh puts the folder in again.'
      this.publish()
      return
    }
    let floppy
    try {
      floppy = readImage(bytes)
    } catch {
      this.note = 'The editor left the floppy unreadable (not FAT12): nothing copied.'
      this.publish()
      return
    }
    const { written, removed } = floppyChanges(this.baseline, floppy.files)
    const saved: string[] = []
    const trashed: string[] = []
    const kept: string[] = []
    for (const file of written) {
      const name = this.names.get(file.dos) ?? folderName(file.dos)
      const path = join(this.folder, name)
      const part = `${path}.part`
      await writeFile(part, file.data)
      await rename(part, path)
      const info = await stat(path)
      this.names.set(file.dos, name)
      this.known.set(name, `${info.size} ${info.mtimeMs}`)
      saved.push(name)
    }
    for (const dos of removed) {
      const name = this.names.get(dos)
      this.names.delete(dos)
      // the editor may have written the same file again under the same name
      if (!name || written.some((f) => this.names.get(f.dos) === name)) continue
      try {
        await this.host.trash(join(this.folder, name))
        trashed.push(name)
        this.known.delete(name)
      } catch {
        kept.push(name)
      }
    }
    this.baseline = new Map(floppy.files.map((f) => [f.dos, f.data]))
    if (saved.length || trashed.length || kept.length) {
      const time = new Date().toLocaleTimeString()
      this.note = [saved.length && `Saved from the editor: ${saved.join(', ')}`, trashed.length && `Moved to the trash: ${trashed.join(', ')}`,
        kept.length && `Taken off the floppy, but could not be moved to the trash: ${kept.join(', ')}`].filter(Boolean).join('. ') + ` (${time}).`
    }
    await this.list()
  }

  private async poll(): Promise<void> {
    for (;;) {
      await new Promise((done) => setTimeout(done, POLL_MS))
      const port = this.host.port()
      if (port === null) {
        if (this.inDrive) {
          // the emulator stopped: its next start has the system disk in B until the floppy goes in again
          this.inDrive = false
          this.inPort = null
          this.publish()
        }
        continue
      }
      try {
        if (this.inserted && (!this.inDrive || this.inPort !== port)) {
          await this.serial(() => this.putIn())
          continue
        }
        if (!this.inDrive) continue
        const disk = await this.disk(port)
        if (!disk) continue
        if (!disk.present || disk.path !== this.image) {
          // something else took the disk out (another front-end, or an old emulator)
          this.inDrive = false
          this.inPort = null
          this.note = 'The floppy is no longer in drive B.'
          this.publish()
          continue
        }
        if (disk.writes !== this.writes && disk.idle >= SETTLE_S && !disk.busy) {
          this.writes = disk.writes
          await this.serial(() => this.syncNow())
        }
      } catch (err) {
        this.error = (err as Error).message
        this.publish()
        await new Promise((done) => setTimeout(done, 5 * POLL_MS))
      }
    }
  }
}
