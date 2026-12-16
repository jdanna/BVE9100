import { useSyncExternalStore } from 'react'
import { KEY_BYTES, type KeySwitch } from '@shared/key'
import type { KeyState, Switcher } from '@shared/types'
import { KeyPicture } from './keyPicture'
import { platform } from './platform'

const HEADER = 48
const AGAIN = 1000

/**
 * The MAXINE!, live: a source on the switcher's AX1, and a key that can be put over the program after the switcher. The
 * switcher keeps whether it is on (its downstream key, `dsk`), so that SWMEM keeps it with the panel and puts it back.
 */
class LiveKey {
  readonly picture = new KeyPicture()
  snapshot: { state: KeyState; on: boolean } = { state: 'off', on: false }
  /** every time the key was put on or taken off */
  switches: KeySwitch[] = [[0, false]]
  private listeners = new Set<() => void>()

  constructor() {
    if (!platform.keyStream) return // a platform without the live key
    platform.onKeyState((state) => {
      if (state !== 'live') this.picture.clear()
      this.set({ state })
    })
    platform.connectKey(true)
    platform.onState((state) => {
      const dsk = state.devices.find((d): d is Switcher => d.kind === 'switcher')?.dsk
      if (dsk !== undefined && Date.now() > this.told) this.put(dsk)
    })
    void this.read()
  }

  /** until when the switcher may not have the last change yet */
  private told = 0
  /** KEY ON on the panel: the key now, and the switcher told */
  toggle(port: string | undefined): void {
    const on = !this.snapshot.on
    this.put(on)
    if (port) {
      this.told = Date.now() + 500
      void platform.device(port, `dsk ${on ? 1 : 0}`)
    }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  current = (): { state: KeyState; on: boolean } => this.snapshot

  put(on: boolean): void {
    if (on === this.snapshot.on) return
    this.switches = [...this.switches.slice(-200), [Date.now(), on]]
    this.set({ on })
  }

  private set(change: Partial<LiveKey['snapshot']>): void {
    this.snapshot = { ...this.snapshot, ...change }
    this.listeners.forEach((listener) => listener())
  }

  private async read(): Promise<void> {
    for (;;) {
      try {
        const reader = (await fetch(platform.keyStream)).body!.getReader()
        const message = new Uint8Array(HEADER + KEY_BYTES)
        let filled = 0
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          for (let from = 0; from < value.length; ) {
            const part = value.subarray(from, from + message.length - filled)
            message.set(part, filled)
            from += part.length
            filled += part.length
            if (filled < message.length) break
            this.picture.fromFeed(message.subarray(HEADER))
            filled = 0
          }
        }
      } catch {
        // read again below
      }
      await new Promise((done) => setTimeout(done, AGAIN))
    }
  }
}

/** What to do when there is no picture */
export const KEY_NOTES: Record<KeyState, string> = {
  off: '',
  live: '',
  waiting: 'Waiting for the MAXINE!. In MAXINE! Studio, run the emulator and turn its live feed on.',
  unknown: 'This version of MAXINE! Studio sends a feed that this app does not know.'
}

export const liveKey = new LiveKey()
export const useLiveKey = (): LiveKey['snapshot'] => useSyncExternalStore(liveKey.subscribe, liveKey.current)
