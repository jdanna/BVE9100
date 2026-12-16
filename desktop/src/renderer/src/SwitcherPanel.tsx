import { CROSSPOINT_NAMES, LIVE_CROSSPOINT } from '@shared/mix'
import type { EmulatorState, Switcher } from '@shared/types'
import Help, { Numbers } from './Help'
import { KEY_NOTES, liveKey, useLiveKey } from './liveKey'
import { platform } from './platform'
import styles from './SwitcherPanel.module.css'

const BLACK = 10
const ROW = [BLACK, ...Object.keys(CROSSPOINT_NAMES).map(Number).filter((n) => n !== BLACK)] // black first, as on the DVS-2000

/** The switcher's buses and transitions, in the looks of Sony's DVS-2000 */
export default function SwitcherPanel({ state, send }: { state: EmulatorState; send(port: string, command: string): void }): JSX.Element {
  const switcher = state.devices.find((d): d is Switcher => d.kind === 'switcher')
  const key = useLiveKey()
  // the editor's own key (a KEY edit), as against the button's
  const { keyer } = switcher ?? {}
  const keyed = keyer?.src === LIVE_CROSSPOINT && (keyer.key.now > 0 || keyer.key.to > 0)
  const tell = (command: string): void => {
    if (switcher) send(switcher.port, command)
  }
  const bus = (name: 'pgm' | 'pst', label: string): JSX.Element => (
    <div className={styles.row} role="group" aria-label={label}>
      {ROW.map((n) => {
        const on = !!switcher && (switcher[name] === n || (name === 'pgm' && switcher.in_transition && switcher.take.to === n))
        return (
          <button key={n} aria-pressed={on} data-lit={on ? name : undefined} className={styles.crosspoint} disabled={!switcher} onClick={() => tell(`${name} ${n}`)}>
            <span>{n === BLACK ? 'BLACK' : CROSSPOINT_NAMES[n]}</span>
          </button>
        )
      })}
    </div>
  )
  return (
    <section className={styles.panel} aria-label="Switcher">
      <div className={styles.buses}>
        {bus('pgm', 'M/E 1')}
        <div className={styles.legend}>M/E 1</div>
        {bus('pst', 'PVW')}
        <div className={styles.legend}>
          PVW
          <Help label="Switcher crosspoints">
            <h3>Switcher crosspoints</h3>
            <Numbers rows={[[1, 'R, what is on the record tape'], [2, 'P1'], [3, 'P2'], [4, 'P3'], [8, 'AX1, MAXINE!'], [9, 'AX2, bars'], [10, 'BLK, black']]} />
            <p>Type these for SOURCE # in SWMEM. The M/E takes any of them, and goes to R if you set none. The key takes only 8, the one source with a matte, and has it already.</p>
          </Help>
        </div>
      </div>
      <div className={styles.transition}>
        {/* a platform without the live key (the web version) has no KEY ON */}
        {platform.keyStream && <div className={styles.inset}>
          <button className={styles.button} aria-pressed={key.on} data-lit={key.on || keyed ? 'pgm' : undefined} title={KEY_NOTES[key.state] || 'Key the MAXINE! over the program. It is recorded with the program.'} onClick={() => liveKey.toggle(switcher?.port)}>KEY<br />ON</button>
        </div>}
        <div className={styles.inset}>
          <button className={styles.button} disabled={!switcher} title={switcher && `${switcher.transition}, ${switcher.rate} frames`} onClick={() => tell('auto')}>AUTO<br />TRANS</button>
          <button className={styles.button} disabled={!switcher} onClick={() => tell('cut')}>CUT</button>
        </div>
      </div>
    </section>
  )
}
