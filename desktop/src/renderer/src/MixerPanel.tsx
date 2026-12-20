import { useEffect, useRef, type CSSProperties } from 'react'
import { CHANNELS, CROSSPOINT_NAMES, CROSSPOINT_PORTS, FADER_MAX, FADER_OFF, monitorChannels, routed, STRAIGHT, toggleRoute } from '@shared/mix'
import type { EmulatorState, Mixer, MixerSettings, Tape } from '@shared/types'
import Help, { Numbers } from './Help'
import { sound } from './sound'
import styles from './MixerPanel.module.css'
import ui from './ui.module.css'

const PATCHED: [port: string, name: string][] = [['B', 'P1'], ['C', 'P2'], ['D', 'P3']]
const NUMBERS = Array.from({ length: CHANNELS }, (_, i) => i)
const FALL = 0.6 // dB a meter falls per screen frame
const METER_FLOOR = -60
const UNITY = 750

// Fader travel 0-1000 to dB: 0 dB three quarters up, coarser towards the bottom
const travelToDb = (t: number): number =>
  t <= 0 ? FADER_OFF : t >= UNITY ? ((t - UNITY) / (1000 - UNITY)) * FADER_MAX : Math.max(FADER_OFF + 1, -60 * (1 - t / UNITY) ** 1.5)
const dbToTravel = (db: number): number => (db <= FADER_OFF ? 0 : db >= 0 ? UNITY + (db / FADER_MAX) * (1000 - UNITY) : UNITY * (1 - (Math.max(-60, db) / -60) ** (1 / 1.5)))
const dbText = (db: number): string => (db <= FADER_OFF ? 'Off' : `${db > 0 ? '+' : ''}${db.toFixed(1)}`)
// The lines printed behind the faders, as on the DMX-E3000
const SCALE = [12, 6, 0, -6, -12, -20, -30, -40, FADER_OFF].map((db) => ({ db, up: dbToTravel(db) / 1000 }))
const meterScale = (db: number): number => Math.max(0, Math.min(1, (db - METER_FLOOR) / -METER_FLOOR))

interface Props {
  state: EmulatorState
  settings: MixerSettings
  tapes: Record<string, Tape>
  onChange(change: (settings: MixerSettings) => MixerSettings): void
}

/** The controls of the audio mixer. What each channel takes (the crosspoints) is up to the editor. */
export default function MixerPanel({ state, settings, tapes, onChange }: Props): JSX.Element {
  const mixer = state.devices.find((d): d is Mixer => d.kind === 'mixer')
  const heard = monitorChannels(state.monitor)
  const bars = useRef<(HTMLDivElement | null)[]>([])

  useEffect(() => {
    const shown = new Array(CHANNELS + 2).fill(METER_FLOOR)
    let frame = 0
    const loop = (): void => {
      frame = requestAnimationFrame(loop)
      sound.peaks().forEach((peak, i) => {
        shown[i] = Math.max(20 * Math.log10(peak || 1e-6), shown[i] - FALL, METER_FLOOR)
        const bar = bars.current[i]
        if (!bar) return
        bar.style.clipPath = `inset(${((1 - meterScale(shown[i])) * 100).toFixed(1)}% 0 0 0)`
        bar.dataset.db = shown[i].toFixed(1)
      })
    }
    loop()
    return () => cancelAnimationFrame(frame)
  }, [])

  // A ganged pair (A1/A2, A3/A4) takes each change on both of its channels
  const together = (s: MixerSettings, a: number, b: number): boolean => !!s.gang?.[a >> 1] && a >> 1 === b >> 1
  const setAt = (what: 'fader' | 'mute', channel: number, value: number | boolean): void =>
    onChange((s) => ({ ...s, [what]: (s[what] as (number | boolean)[]).map((old, i) => (i === channel || together(s, channel, i) ? value : old)) }))
  // Ganging a pair gives its right channel the left one's level and mute, so the two start together
  const setGang = (pair: number, on: boolean): void =>
    onChange((s) => {
      const gang = [0, 1].map((p) => (p === pair ? on : !!s.gang?.[p]))
      if (!on) return { ...s, gang }
      const left = pair * 2
      const follow = <T,>(values: T[]): T[] => values.map((v, i) => (i === left + 1 ? values[left] : v))
      return { ...s, gang, fader: follow(s.fader), mute: follow(s.mute) }
    })
  const meter = (index: number, label: string): JSX.Element => (
    <div className={styles.meter} title={label}>
      <div ref={(element) => void (bars.current[index] = element)} className={styles.bar} data-meter={label} />
    </div>
  )
  const source = (channel: number): string => {
    if (!mixer) return '–'
    const name = (n: number): string => (n ? (CROSSPOINT_NAMES[n] ?? String(n)) : '–')
    const [from, to] = [name(mixer.pgm.src[channel]), name(mixer.to.src[channel])]
    return from === to ? from : `${from}>${to}`
  }

  const onProgram = (port: string, channel: number): boolean =>
    !!mixer && [mixer.pgm, mixer.to].some((bus) => CROSSPOINT_PORTS[bus.src[channel]] === port)

  return (
    <aside className={styles.panel} aria-label="Audio mixer">
      <div className={styles.bay}>
        <div className={ui.sectionHeader}>
          Patch bay
          <span className={ui.spacer} />
          <button className={ui.btnSmall} onClick={() => onChange((s) => ({ ...s, patch: {} }))}>Straight</button>
        </div>
        {/* as on Sony's DMX-E3000: sources left to right, the channels they feed top to bottom, orange = on program */}
        <table className={styles.patch}>
          <thead>
            <tr>
              <td />
              {PATCHED.map(([port, name]) => <th key={port} colSpan={CHANNELS} className={styles.band}>{name}</th>)}
            </tr>
            <tr>
              <td />
              {PATCHED.map(([port]) => NUMBERS.map((track) => <th key={port + track} className={styles.band}>{track + 1}</th>))}
            </tr>
          </thead>
          <tbody>
            {NUMBERS.map((channel) => (
              <tr key={channel}>
                <th>A{channel + 1}</th>
                {PATCHED.map(([port, name]) =>
                  NUMBERS.map((track) => {
                    const on = routed(settings.patch[port] ?? STRAIGHT, channel, track)
                    const present = !tapes[port] || track < (tapes[port].tracks ?? 2)
                    const look = !on ? styles.key : onProgram(port, channel) ? styles.program : styles.patched
                    return (
                      <td key={port + track} className={styles.band}>
                        <button className={present ? look : `${look} ${styles.absent}`} aria-pressed={on} aria-label={`${name} track ${track + 1} to A${channel + 1}`}
                          title={`${name} track ${track + 1} to A${channel + 1}${present ? '' : ' (not in this file)'}`}
                          onClick={() => onChange((s) => ({ ...s, patch: { ...s.patch, [port]: toggleRoute(s.patch[port] ?? STRAIGHT, channel, track) } }))} />
                      </td>
                    )
                  })
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={styles.desk}>
        <div className={ui.sectionHeader}>
          Audio mixer
          <span className={ui.spacer} />
          <Help label="Mixer crosspoints">
            <h3>Mixer crosspoints</h3>
            <Numbers rows={[[1, 'R, what is on the record tape'], [2, 'P1'], [3, 'P2'], [4, 'P3'], [8, 'AX1, silent'], [9, 'AX2, tone'], [10, 'BLK, silence']]} />
            <p>Type these for the source number in MXMEM. It is for all four channels, and CH-1 to CH-4 or ALL CH then go to it. If you set none, they go to R.</p>
          </Help>
        </div>
        <div className={styles.strips}>
          <div className={styles.numbers} aria-hidden>
            <b>&nbsp;</b>
            <span className={styles.source}>&nbsp;</span>
            <div className={styles.throw}>
              {SCALE.map(({ db, up }) => <span key={db} style={{ '--up': up } as CSSProperties}>{db === FADER_OFF ? '∞' : Math.abs(db)}</span>)}
            </div>
            <span className={styles.value} />
            <span className={styles.mute}>&nbsp;</span>
            <span className={styles.gangRow} />
          </div>
          {NUMBERS.map((channel) => {
            const name = `A${channel + 1}`
            return (
              <div key={channel} className={styles.strip}>
                <b>{name}</b>
                <span className={styles.source} title="Source, from the editor">{source(channel)}</span>
                <div className={styles.throw}>
                  {SCALE.map(({ db, up }) => <i key={db} className={db ? styles.line : styles.zero} style={{ '--up': up } as CSSProperties} />)}
                  <input type="range" className={styles.fader} aria-label={`${name} fader`} min={0} max={1000} step={1} value={Math.round(dbToTravel(settings.fader[channel]))}
                    onChange={(e) => setAt('fader', channel, Math.round(travelToDb(Number(e.target.value)) * 10) / 10)} onDoubleClick={() => setAt('fader', channel, 0)} title="Double-click for 0 dB" />
                  {meter(channel, name)}
                </div>
                <span className={styles.value}>{dbText(settings.fader[channel])}</span>
                <button className={settings.mute[channel] ? styles.muted : styles.mute} aria-pressed={settings.mute[channel]} aria-label={`Mute ${name}`} onClick={() => setAt('mute', channel, !settings.mute[channel])}>Mute</button>
                <span className={styles.gangRow}>
                  {/* one switch for each pair, across the line between its two strips */}
                  {channel % 2 === 0 && (() => {
                    const pair = channel >> 1
                    const on = !!settings.gang?.[pair]
                    return (
                      <button className={on ? styles.ganged : styles.gang} aria-pressed={on} aria-label={`Gang A${channel + 1} and A${channel + 2}`}
                        title={`Gang A${channel + 1} and A${channel + 2}: their faders and mutes move together`} onClick={() => setGang(pair, !on)}>
                        {/* two links of a chain, across the line between the strips */}
                        <svg viewBox="0 0 26 12" aria-hidden><rect x="1.5" y="1.5" width="13" height="9" rx="4.5" /><rect x="11.5" y="1.5" width="13" height="9" rx="4.5" /></svg>
                      </button>
                    )
                  })()}
                </span>
              </div>
            )
          })}
          <div className={styles.monitor}>
            <b>Mon</b>
            <span className={styles.source}>L R</span>
            <div className={styles.throw}>
              <input type="range" className={styles.master} aria-label="Monitor volume" min={0} max={100} step={1} value={Math.round(settings.monitor * 100)}
                onChange={(e) => onChange((s) => ({ ...s, monitor: Number(e.target.value) / 100 }))} title="Loudspeakers only; not recorded" />
              {meter(CHANNELS, 'L')}
              {meter(CHANNELS + 1, 'R')}
            </div>
            <span className={styles.value}>{Math.round(settings.monitor * 100)}%</span>
            <span className={styles.heard} role="img" aria-label={`On the loudspeakers: ${heard.flatMap((on, c) => (on ? [`A${c + 1}`] : [])).join(', ') || 'nothing'}`}
              title="A1-A4 on the loudspeakers: the editor's monitor keys A1-A4 set them. A1 and A3 are left, A2 and A4 right. Not recorded">
              {heard.map((on, channel) => <i key={channel} data-on={on || undefined} />)}
            </span>
            <span className={styles.gangRow} />
          </div>
        </div>
      </div>
    </aside>
  )
}
