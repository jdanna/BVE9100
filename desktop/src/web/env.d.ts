/// <reference types="vite/client" />
import type { Platform } from '@shared/types'

// Set by vite.web.config.ts: the addresses of the emulator's worker and of the editor's page, with a hash of each file
declare global {
  const __WORKER_URL__: string
  const __EDITOR_URL__: string

  interface Window {
    bve: Platform
    /** for the editor's page in the frame (web/editor.js): an emulator API request, answered by the worker */
    bveRequest(method: string, path: string, body: string): Promise<{ status: number; ctype: string; body: string }>
    /** for the editor's page: a key with Ctrl (Cmd on a Mac) that may be a shortcut of the app; true if it was */
    bveShortcut(event: KeyboardEvent): boolean
  }

  // The File System Access API, where the browser has it (Chrome, Edge): not yet in TypeScript's DOM types
  interface FilePickerOptions {
    id?: string
    multiple?: boolean
    excludeAcceptAllOption?: boolean
    suggestedName?: string
    types?: { description: string; accept: Record<string, string[]> }[]
  }
  interface FileSystemHandle {
    queryPermission?(options: { mode: 'read' | 'readwrite' }): Promise<PermissionState>
    requestPermission?(options: { mode: 'read' | 'readwrite' }): Promise<PermissionState>
  }
  interface Window {
    showOpenFilePicker?(options?: FilePickerOptions): Promise<FileSystemFileHandle[]>
    showSaveFilePicker?(options?: FilePickerOptions): Promise<FileSystemFileHandle>
  }
  interface DataTransferItem {
    getAsFileSystemHandle?(): Promise<FileSystemHandle | null>
  }
}
