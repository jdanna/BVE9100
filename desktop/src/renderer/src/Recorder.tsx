import { useEffect, useRef, useState } from 'react'
import { toTimecode } from '@shared/timecode'
import type { Monitoring } from '@shared/monitor'
import type { Deck, EmulatorState } from '@shared/types'
import BlackTape from './BlackTape'
import { recordTape, useRecordTape } from './recordTape'
import { FRAME_HEIGHT, FRAME_WIDTH } from '@shared/frame'
import { onScreen } from './frameCanvas'
import { program } from './program'
import { isSelected, nameReel, select } from './select'
import { tapePlayer } from './tapePlayer'
import TapeStrip from './TapeStrip'
import styles from './Monitor.module.css'
import Transport from './Transport'
import ui from './ui.module.css'

const TRACKS: [bit: number, name: string][] = [[0x04, 'V'], [0x08, 'A1'], [0x10, 'A2'], [0x20, 'A3'], [0x40, 'A4']]

interface Props {
  state: EmulatorState
  /** the form for a new tape is open */
  blacking: boolean
  onBlacking(open: boolean): void
  send(port: string, command: string): void
}

/** The switcher's program, which is what the recorder records, or the tape (program.ts). */
export default function Recorder({ state, blacking, onBlacking, send }: Props): JSX.Element {
  const { tape } = useRecordTape()
  const [showing, setShown] = useState(program.monitoring)
  const setShowing = (what: Monitoring): void => program.show(what)
  const canvas = useRef<HTMLCanvasElement>(null)
  const recorder = state.devices.find((d): d is Deck => d.kind === 'vtr' && d.port === 'A')
  useEffect(() => {
    const c = canvas.current!.getContext('2d', { alpha: false })!
    return program.onFrame((picture) => c.drawImage(picture, 0, 0), () => onScreen(c.canvas))
  }, [])
  useEffect(() => program.onShowing(setShown), [])

  const recording = recorder?.rec.now ?? 0
  const missing = [...tapePlayer.missing.values()]
  return (
    <section className={recording ? styles.recording : styles.recorder} data-viewer="R" data-selected={isSelected(state, 'R')} aria-label="Recorder">
      <div className={styles.picture} onPointerDown={() => select(state, 'R')}>
        <canvas ref={canvas} width={FRAME_WIDTH} height={FRAME_HEIGHT} />
        {recording > 0 && <span className={styles.badge}>REC</span>}
        {missing.length > 0 && <div className={styles.lost}>Not found: {missing.join(', ')}</div>}
      </div>
      <Transport role="R" deck={recorder} at={state.at} name={
        <>
          {/* in the 2x2 layout, in place of the name and of PGM / Tape under the picture, as P3 / AX1 on the third monitor */}
          <span className={`${styles.choice} ${styles.pgmBox}`} role="group" aria-label="Recorder monitor">
            {(['program', 'tape'] as const).map((what) => (
              <button key={what} aria-pressed={showing === what} title={what === 'program' ? 'Watch what would be recorded. It goes here by itself for an edit or a preview, or a new source' : 'Watch the record tape. It goes here by itself while the recorder records'} onClick={() => setShowing(what)}>{what === 'program' ? 'PGM' : 'R'}</button>
            ))}
          </span>
          <b className={styles.rName} title={recorder && `Port ${recorder.port}`}>R</b>
        </>
      } send={(command) => {
        setShowing('tape')
        send('A', command)
      }} />
      <TapeStrip tape={tape} deck={recorder} at={state.at} onCue={(frame) => {
        select(state, 'R')
        setShowing('tape')
        send('A', `goto ${frame}`)
      }} />
      <div className={styles.line}>
        <span className={styles.tracks} role="group" aria-label="Tracks recording">
          {TRACKS.map(([bit, label]) => (
            <span key={bit} className={recording & bit ? styles.trackOn : styles.track}>{label}</span>
          ))}
        </span>
        <span className={ui.spacer} />
        <span className={`${styles.choice} ${styles.pgmPair}`} role="group" aria-label="Recorder monitor">
          {(['program', 'tape'] as const).map((what) => (
            <button key={what} aria-pressed={showing === what} title={what === 'program' ? 'Watch what would be recorded. It goes here by itself for an edit or a preview, or a new source' : 'Watch the record tape. It goes here by itself while the recorder records'} onClick={() => setShowing(what)}>{what === 'program' ? 'PGM' : 'Tape'}</button>
          ))}
        </span>
      </div>
      {blacking && <BlackTape editorDrop={state.dropFrame} onClose={() => onBlacking(false)} onBlack={(start, frames, df, reel) => {
        recordTape.black(start, frames, df)
        setShowing('tape')
        nameReel(state, 'R', reel).catch(() => undefined)
        if (!recorder) return
        if (recorder.df !== undefined) send('A', `df ${Number(df)}`)
        send('A', `goto ${start}`)
      }} />}
    </section>
  )
}

/** What can be done with the tape in the recorder, for the bar over the viewers */
/** onExport: none where the platform cannot export */
export function TapeTools({ state, onBlack, onExport }: { state: EmulatorState; onBlack(): void; onExport?: () => void }): JSX.Element {
  const { tape, file, unsaved } = useRecordTape()
  const recording = state.devices.some((d) => d.kind === 'vtr' && d.port === 'A' && d.rec.now > 0)
  const count = tape.recordings.length
  return (
    <>
      <button className={ui.btnSmall} disabled={recording} title={`${file ?? 'Not saved as a project'}${unsaved ? ', changed' : ''}`} onClick={onBlack}>Black tape…</button>
      <button className={ui.btnSmall} disabled={!count || recording} title={count ? `Take off the last of ${count} recordings (${toTimecode(tape.recordings[count - 1].in, tape.df)})` : 'Nothing recorded'} onClick={() => recordTape.undo()}>Undo rec</button>
      {onExport && <button className={ui.btnSmall} disabled={!count} onClick={onExport}>Export…</button>}
    </>
  )
}
