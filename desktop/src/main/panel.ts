import type { HIDAsync } from 'node-hid'
import { SPEED_EDITOR } from '@shared/speedEditor'
import type { PanelState } from '@shared/types'

// The Speed Editor (shared/speedEditor.ts) through hidapi (node-hid), for the interface (renderer/src/speedEditor.ts), which
// speaks its protocol. The interface could use WebHID, but Chromium reads a feature report with the length of the
// longest one the device has (33 bytes here), and the panel answers only a read of its own length (10 bytes) at login.
// hidapi reads with the length it is given. It looks for a panel every 2 s while there is none.

const LOOK_EVERY_MS = 2000
type Hid = typeof import('node-hid')

export class Panel {
  state: PanelState = { present: false, error: '' }
  private hid: Hid | null = null
  private device: HIDAsync | null = null
  private timer: NodeJS.Timeout | null = null
  private stopped = false

  constructor(private onState: (state: PanelState) => void, private onReport: (report: number[]) => void, private log: (lines: string[]) => void) {}

  async start(): Promise<void> {
    try {
      this.hid = await import('node-hid')
    } catch (err) {
      this.log([`No Speed Editor support: node-hid did not load (${(err as Error).message})`])
      return
    }
    void this.look()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    void this.device?.close().catch(() => undefined)
    this.device = null
  }

  private set(state: PanelState): void {
    if (state.present === this.state.present && state.error === this.state.error) return
    this.state = state
    this.onState(state)
  }

  private async look(): Promise<void> {
    this.timer = null
    if (this.stopped || this.device || !this.hid) return
    try {
      const found = (await this.hid.devicesAsync(SPEED_EDITOR.vendorId, SPEED_EDITOR.productId))[0]
      if (found?.path) {
        try {
          const device = await this.hid.HIDAsync.open(found.path)
          if (this.stopped) {
            await device.close()
            return
          }
          this.device = device
          device.on('data', (data: Buffer) => this.onReport([...data]))
          device.on('error', () => this.lost())
          this.set({ present: true, error: '' })
          return
        } catch (err) {
          const linux = process.platform === 'linux' ? ' On Linux, it needs a udev rule (see the manual).' : ''
          this.set({ present: false, error: `The Speed Editor did not open: ${(err as Error).message}.${linux}` })
        }
      }
    } catch {
      // the list was not there this time
    }
    if (!this.stopped) this.timer = setTimeout(() => void this.look(), LOOK_EVERY_MS)
  }

  /** It was unplugged */
  private lost(): void {
    const device = this.device
    this.device = null
    void device?.close().catch(() => undefined)
    this.set({ present: false, error: '' })
    if (!this.stopped && !this.timer) this.timer = setTimeout(() => void this.look(), LOOK_EVERY_MS)
  }

  private async use<T>(act: (device: HIDAsync) => Promise<T>): Promise<T> {
    if (!this.device) throw new Error('No Speed Editor')
    try {
      return await act(this.device)
    } catch (err) {
      this.lost()
      throw err
    }
  }

  setFeature(report: number[]): Promise<void> {
    return this.use(async (d) => void (await d.sendFeatureReport(report)))
  }

  getFeature(id: number, length: number): Promise<number[]> {
    return this.use(async (d) => [...(await d.getFeatureReport(id, length))])
  }

  write(report: number[]): Promise<void> {
    return this.use(async (d) => void (await d.write(report)))
  }
}
