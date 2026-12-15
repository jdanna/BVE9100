import { useEffect, useRef, useState } from 'react'
import { toTimecode } from '@shared/timecode'
import type { ExportOptions } from '@shared/types'
import styles from './Monitor.module.css'
import { recordTape, useRecordTape } from './recordTape'
import ui from './ui.module.css'

const FORMATS: [ExportOptions['format'], string, string][] = [
  ['prores', 'ProRes 422 HQ (.mov)', 'For an editing program: timecode and four separate audio tracks.'],
  ['h264', 'H.264 (.mp4)', 'For watching and sending: stereo, A1 and A3 left, A2 and A4 right.']
]

export default function ExportTape({ onClose, onExport }: { onClose(): void; onExport(options: ExportOptions): void }): JSX.Element {
  const { tape } = useRecordTape()
  const dialog = useRef<HTMLDialogElement>(null)
  const [options, setOptions] = useState<ExportOptions>({ format: 'prores', range: 'recorded', height: 1080 })
  useEffect(() => dialog.current?.showModal(), [])
  const { recorded } = recordTape.map
  const range = options.range === 'tape' ? { from: tape.start, to: tape.start + tape.frames } : recorded
  return (
    <dialog ref={dialog} className={styles.form} aria-label="Export tape" onClose={onClose}>
      <form method="dialog" onSubmit={() => range && onExport(options)}>
        <h2>Export tape</h2>
        <label>Format
          <select autoFocus value={options.format} onChange={(e) => setOptions({ ...options, format: e.target.value as ExportOptions['format'] })}>
            {FORMATS.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select>
        </label>
        <label>Picture
          <select value={options.height} onChange={(e) => setOptions({ ...options, height: Number(e.target.value) as ExportOptions['height'] })}>
            <option value={1080}>1920 x 1080</option>
            <option value={720}>1280 x 720</option>
          </select>
        </label>
        <label>Length
          <select value={options.range} onChange={(e) => setOptions({ ...options, range: e.target.value as ExportOptions['range'] })}>
            <option value="recorded">First to last recording</option>
            <option value="tape">The whole tape</option>
          </select>
        </label>
        <p>{FORMATS.find(([value]) => value === options.format)![2]}{' '}
          {range ? `${toTimecode(range.from, tape.df)} to ${toTimecode(range.to, tape.df)}, ${toTimecode(range.to - range.from, tape.df)} long. Parts with nothing recorded are black and silent.` : 'Nothing has been recorded on the tape yet.'}</p>
        <footer>
          <button type="button" className={ui.btn} onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="submit" className={ui.btnPrimary} disabled={!range}>Export…</button>
        </footer>
      </form>
    </dialog>
  )
}
