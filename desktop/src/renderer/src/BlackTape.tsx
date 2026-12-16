import { useEffect, useRef, useState } from 'react'
import { relabel } from '@shared/tape'
import { dayOf, fromTimecode, toTimecode } from '@shared/timecode'
import styles from './Monitor.module.css'
import { useRecordTape } from './recordTape'
import { reelText } from './select'
import ui from './ui.module.css'

/** Where the dialog keeps the last reel name given */
const REEL_KEY = 'blackTape.reel'

/** Puts a new tape in the recorder: black with timecode, of any length, and gives the recorder its reel name */
export default function BlackTape({ editorDrop, onClose, onBlack }: { /** null: not known */ editorDrop: boolean | null; onClose(): void; onBlack(start: number, frames: number, df: boolean, reel: string): void }): JSX.Element {
  const { tape, unsaved } = useRecordTape()
  const [df, setDf] = useState(editorDrop ?? !!tape.df)
  const [again] = useState(() => relabel(tape, df))
  const dialog = useRef<HTMLDialogElement>(null)
  const [startText, setStart] = useState(toTimecode(again.start, df))
  const [lengthText, setLength] = useState(toTimecode(again.frames, df))
  const [reel, setReel] = useState(() => localStorage.getItem(REEL_KEY) ?? '') // the last one given
  useEffect(() => dialog.current?.showModal(), [])

  const start = fromTimecode(startText, df)
  const frames = fromTimecode(lengthText, df)
  const problem = start === null || frames === null ? 'Use hours:minutes:seconds:frames, or just the digits (3000 is 30 seconds).' : frames === 0 ? 'The tape needs a length.' : start + frames > dayOf(df) ? 'The timecode would pass 24 hours.' : ''
  const count = tape.recordings.length
  const change = (to: boolean): void => {
    const same = relabel({ ...tape, start: start ?? again.start, frames: frames ?? again.frames, df }, to)
    setDf(to)
    setStart(toTimecode(same.start, to))
    setLength(toTimecode(same.frames, to))
  }
  return (
    <dialog ref={dialog} className={styles.form} aria-label="Black tape" onClose={onClose}>
      <form method="dialog" onSubmit={() => {
        if (problem) return
        localStorage.setItem(REEL_KEY, reel)
        onBlack(start!, frames!, df, reel)
      }}>
        <h2>Black tape</h2>
        <label>Starts at<input className={ui.mono} value={startText} autoFocus onChange={(e) => setStart(e.target.value)} onBlur={() => start !== null && setStart(toTimecode(start, df))} /></label>
        <label>Duration<input className={ui.mono} value={lengthText} onChange={(e) => setLength(e.target.value)} onBlur={() => frames !== null && setLength(toTimecode(frames, df))} /></label>
        <label>Reel<input className={ui.mono} value={reel} maxLength={6} placeholder="none" spellCheck={false} title="The recorder's reel name on the editor: up to 6 letters and digits. Empty: the reel stays as it is"
          onChange={(e) => setReel(reelText(e.target.value))} /></label>
        <label>Timecode
          <select value={df ? 'df' : 'ndf'} onChange={(e) => change(e.target.value === 'df')}>
            <option value="df">Drop frame</option>
            <option value="ndf">Non-drop frame</option>
          </select>
        </label>
        <p>{problem || `Black and timecode from ${toTimecode(start!, df)} to ${toTimecode(start! + frames!, df)}. Edits need a few seconds of tape before their in point for the pre-roll.`}{editorDrop !== null && editorDrop !== df && ` The editor is set to ${editorDrop ? 'drop' : 'non-drop'} frame (INIT MENU 1, FRAME CONTROL MODE) and will mark the recorder ${df ? 'D' : 'N'} as different.`}</p>
        {count > 0 && <p className={styles.warn}>This takes the present tape out, with {count} recording{count === 1 ? '' : 's'} on it{unsaved ? '. They are not saved: use File > Save Project first to keep them' : ', saved as a project'}.</p>}
        <footer>
          <button type="button" className={ui.btn} onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="submit" className={ui.btnPrimary} disabled={!!problem}>Black tape</button>
        </footer>
      </form>
    </dialog>
  )
}
