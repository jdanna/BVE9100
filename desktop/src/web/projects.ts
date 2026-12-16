import type { Project } from '@shared/types'

// Projects in the browser: a JSON file (.bveproj, as the desktop app writes) that the user opens or saves. With the File
// System Access API, Save writes the same file again; otherwise each save is a download.

const TYPES = [{ description: 'BVE-9100 project', accept: { 'application/json': ['.bveproj'] } }]
/** the files opened or saved on this visit, by name, so that Save writes to the same one */
const handles = new Map<string, FileSystemFileHandle>()

const aborted = (err: unknown): boolean => (err as DOMException)?.name === 'AbortError'

function read(name: string, text: string): Project {
  let project: Project | null = null
  try {
    project = JSON.parse(text)
  } catch {
    // said below
  }
  if (project?.app !== 'bve9100' || !Array.isArray(project.tape?.recordings)) throw new Error(`${name} is not a BVE-9100 project.`)
  if (project.version !== 1) throw new Error(`${name} was saved by a newer version of this app.`)
  return project
}

export async function openProject(): Promise<{ file: string; project: Project } | null> {
  if (window.showOpenFilePicker) {
    try {
      const [handle] = await window.showOpenFilePicker({ id: 'project', types: TYPES })
      const file = await handle.getFile()
      const project = read(file.name, await file.text())
      handles.set(file.name, handle)
      return { file: file.name, project }
    } catch (err) {
      if (aborted(err)) return null
      throw err
    }
  }
  const file = await new Promise<File | null>((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.bveproj,application/json' })
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null))
    input.addEventListener('cancel', () => resolve(null))
    input.click()
  })
  return file ? { file: file.name, project: read(file.name, await file.text()) } : null
}

/** `file` null: asks where (Save As). Returns the file's name, null if cancelled */
export async function saveProject(project: Project, file: string | null): Promise<string | null> {
  const text = JSON.stringify(project, null, 1)
  if (window.showSaveFilePicker) {
    try {
      const handle = (file && handles.get(file)) || (await window.showSaveFilePicker({ id: 'project', suggestedName: file ?? 'Record tape.bveproj', types: TYPES }))
      const writable = await handle.createWritable()
      await writable.write(text)
      await writable.close()
      handles.set(handle.name, handle)
      return handle.name
    } catch (err) {
      if (aborted(err)) return null
      throw err
    }
  }
  const name = file ?? 'Record tape.bveproj'
  download(new Blob([text], { type: 'application/json' }), name)
  return name
}

/** Gives a file to the browser's downloads */
export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const link = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
