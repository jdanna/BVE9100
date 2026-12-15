import { CHANNELS, CROSSPOINT_PORTS, STRAIGHT } from '@shared/mix'
import type { Levels } from '@shared/types'

/**
 * Keeps the emulator's mixer at the panel's settings, so that its as-run log has every move of a control. One command at
 * a time, always towards the latest setting, so a fast fader cannot arrive out of order.
 */
export class MixerLink {
  private told = new Map<string, string>()
  private wanted: Levels | null = null
  private busy = false
  constructor(private send: (port: string, command: string) => Promise<void>) {}

  /** `port`: where the mixer is, null while there is none (the emulator starts with its own settings) */
  async sync(port: string | null, levels: Levels): Promise<void> {
    if (!port) {
      this.told.clear()
      this.wanted = null
      return
    }
    this.wanted = levels
    if (this.busy) return
    this.busy = true
    try {
      for (let next = this.next(); next; next = this.next()) {
        const [control, value] = next
        this.told.set(control, value)
        await this.send(port, `${control} ${value}`)
      }
    } catch {
      this.told.clear() // stopped meanwhile; everything is sent again to the next one
    } finally {
      this.busy = false
    }
  }

  private next(): [string, string] | undefined {
    const levels = this.wanted
    if (!levels) return undefined
    const settings: [string, string][] = Object.values(CROSSPOINT_PORTS).map((port) => [`patch ${port}`, levels.patch[port] ?? STRAIGHT])
    for (let i = 0; i < CHANNELS; i++) {
      settings.push([`fader ${i + 1}`, levels.fader[i].toFixed(1)], [`mute ${i + 1}`, levels.mute[i] ? '1' : '0'])
    }
    return settings.find(([control, value]) => this.told.get(control) !== value)
  }
}
