// What the web version keeps in the browser, apart from the machine: the record tape (store 'app') and the media files
// chosen (store 'media': their File System Access handles, where the browser has them). The machine is in the database
// 'bve9100', which the worker opens (web/worker.js).

const NAME = 'bve9100-app'
const VERSION = 1
export type StoreName = 'app' | 'media'

let opened: Promise<IDBDatabase> | null = null
function open(): Promise<IDBDatabase> {
  opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(NAME, VERSION)
    request.onupgradeneeded = () => {
      for (const store of ['app', 'media']) if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  }).catch((err) => {
    opened = null
    throw err
  })
  return opened
}

async function run<T>(store: StoreName, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest | void): Promise<T> {
  const db = await open()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode)
    const request = work(tx.objectStore(store))
    tx.oncomplete = () => resolve(request ? (request.result as T) : (undefined as T))
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

export const get = <T>(store: StoreName, key: string): Promise<T | undefined> => run<T | undefined>(store, 'readonly', (s) => s.get(key))
export const put = (store: StoreName, key: string, value: unknown): Promise<void> => run<void>(store, 'readwrite', (s) => void s.put(value, key))
export const remove = (store: StoreName, key: string): Promise<void> => run<void>(store, 'readwrite', (s) => void s.delete(key))

/** The machine's own database, as the worker keeps it: emptied, the next start has the default machine */
export function wipeMachine(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('bve9100', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('files')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('files', 'readwrite')
      tx.objectStore('files').clear()
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => {
        db.close()
        reject(tx.error)
      }
    }
  })
}

/** Whether the browser has a machine of its own, saved from an earlier visit */
export function hasMachine(): Promise<boolean> {
  return new Promise((resolve) => {
    const request = indexedDB.open('bve9100', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('files')
    request.onerror = () => resolve(false)
    request.onsuccess = () => {
      const db = request.result
      const count = db.transaction('files').objectStore('files').count()
      count.onsuccess = () => {
        db.close()
        resolve(count.result > 0)
      }
      count.onerror = () => {
        db.close()
        resolve(false)
      }
    }
  })
}
