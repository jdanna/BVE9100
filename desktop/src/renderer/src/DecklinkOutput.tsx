import { useEffect, useRef } from 'react'
import { FRAMINGS } from '@shared/decklink'
import type { DecklinkSettings, DecklinkState } from '@shared/types'
import styles from './App.module.css'
import form from './Monitor.module.css'
import { platform } from './platform'
import ui from './ui.module.css'

function describe(state: DecklinkState): string {
  if (state.active) return `DeckLink output: playing on ${state.active}, NTSC 525i59.94`
  if (state.error) return `DeckLink output: ${state.error}`
  return 'DeckLink output: off'
}

/** In the top bar: opens the DeckLink form. Its lamp is green while a device plays, amber after an error. */
export function DecklinkButton({ state, onOpen }: { state: DecklinkState; onOpen(): void }): JSX.Element {
  const lamp = state.active ? styles.lampOn : state.error || state.missing ? styles.lampWarn : styles.lamp
  return (
    <button className={`${ui.btnSmall} ${styles.decklink}`} title={describe(state)} onClick={onOpen}>
      <i className={lamp} />DeckLink
    </button>
  )
}

interface Props {
  state: DecklinkState
  settings: DecklinkSettings
  onChange(settings: DecklinkSettings): void
  onClose(): void
}

/** Where the recorder's picture goes: a DeckLink device, or none. After MAXINE! Studio's DeckLink output, in its Emulator tab. */
export default function DecklinkOutput({ state, settings, onChange, onClose }: Props): JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
    void platform.decklink?.refresh()
  }, [])
  // The saved device stays in the list when it isn't connected, so choosing another is deliberate
  const choices = settings.device && !state.devices.includes(settings.device) ? [...state.devices, settings.device] : state.devices
  const note = (): JSX.Element => {
    if (state.missing) return <p className={form.warn}>This copy of the app has no DeckLink output (bve-decklink is missing).</p>
    if (state.error) return <p className={form.warn}>{state.error}</p>
    if (state.driver === false) return <p className={form.warn}>Blackmagic Desktop Video isn't installed, so there are no DeckLink devices.</p>
    if (state.driver && state.devices.length === 0) return <p className={form.warn}>No DeckLink devices found. Connect one, then Refresh.</p>
    if (state.active) return <p>Plays what the recorder's monitor shows (PGM or Tape) on {state.active} as NTSC 525i59.94, 8-bit 4:2:2. No sound.</p>
    return <p>Plays what the recorder's monitor shows (PGM or Tape) as NTSC 525i59.94. No sound.</p>
  }
  return (
    <dialog ref={dialog} className={form.form} aria-label="DeckLink output" onClose={onClose}>
      <form method="dialog">
        <h2>DeckLink output <span className={styles.dialogMeta}>{state.active ? 'playing' : 'off'}</span></h2>
        <label>Device
          <select autoFocus value={settings.device} disabled={state.missing} onChange={(e) => onChange({ ...settings, device: e.target.value })}>
            <option value="">Off</option>
            {choices.map((name) => (
              <option key={name} value={name}>{state.driver !== null && !state.devices.includes(name) ? `${name} (not found)` : name}</option>
            ))}
          </select>
        </label>
        <label>Picture
          <select value={settings.framing} onChange={(e) => onChange({ ...settings, framing: e.target.value as DecklinkSettings['framing'] })}>
            {FRAMINGS.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select>
        </label>
        {note()}
        <footer>
          <button type="button" className={ui.btn} disabled={state.missing} onClick={() => void platform.decklink?.refresh()}>Refresh</button>
          <button type="submit" className={ui.btnPrimary}>Close</button>
        </footer>
      </form>
    </dialog>
  )
}
