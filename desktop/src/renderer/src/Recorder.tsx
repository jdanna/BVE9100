import { useEffect, useRef, useState } from 'react'
import { BARS_CROSSPOINT, CROSSPOINT_PORTS, LIVE_CROSSPOINT, progressNow, rampNow } from '@shared/mix'
import { toTimecode } from '@shared/timecode'
import type { Deck, EmulatorState, Switcher } from '@shared/types'
import { barsPicture } from './barsPicture'
import BlackTape from './BlackTape'
import { liveKey } from './liveKey'
import { recordTape, useRecordTape } from './recordTape'
import { reels } from './reels'
import { isSelected, select } from './select'
import { sound } from './sound'
import { tapePlayer } from './tapePlayer'
import TapeStrip from './TapeStrip'
import styles from './Monitor.module.css'
import Transport from './Transport'
import ui from './ui.module.css'

const WIDTH = 1280
const HEIGHT = 720
const TRACKS: [bit: number, name: string][] = [[0x04, 'V'], [0x08, 'A1'], [0x10, 'A2'], [0x20, 'A3'], [0x40, 'A4']]

/** The picture on a crosspoint, over what is there, or black. The recorder's own (R) is the record tape. */
function draw(c: CanvasRenderingContext2D, crosspoint: number, alpha: number): void {
  const video = reels.get(CROSSPOINT_PORTS[crosspoint])
  c.globalAlpha = alpha
  c.fillStyle = '#000'
  c.fillRect(0, 0, WIDTH, HEIGHT)
  if (crosspoint === LIVE_CROSSPOINT) return liveKey.picture.add(c, alpha, WIDTH, HEIGHT)
  if (crosspoint === BARS_CROSSPOINT) return c.drawImage(barsPicture, 0, 0, WIDTH, HEIGHT)
  if (CROSSPOINT_PORTS[crosspoint] === 'A') return c.drawImage(tapePlayer.canvas, 0, 0, WIDTH, HEIGHT)
  if (!video || video.readyState < 2 || !video.videoWidth || video.style.visibility === 'hidden') return
  const scale = Math.min(WIDTH / video.videoWidth, HEIGHT / video.videoHeight)
  const [w, h] = [video.videoWidth * scale, video.videoHeight * scale]
  c.drawImage(video, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h)
}

interface Props {
  state: EmulatorState
  /** the form for a new tape is open */
  blacking: boolean
  onBlacking(open: boolean): void
  send(port: string, command: string): void
}

/** The switcher's program, which is what the recorder records, or the tape. Wipes are shown as dissolves. */
export default function Recorder({ state, blacking, onBlacking, send }: Props): JSX.Element {
  const { tape } = useRecordTape()
  const [showing, setShowing] = useState<'program' | 'tape'>('program')
  const canvas = useRef<HTMLCanvasElement>(null)
  const recorder = state.devices.find((d): d is Deck => d.kind === 'vtr' && d.port === 'A')
  const switcher = state.devices.find((d): d is Switcher => d.kind === 'switcher')
  const now = useRef({ switcher, at: state.at, showing })
  now.current = { switcher, at: state.at, showing }

  useEffect(() => {
    const c = canvas.current!.getContext('2d', { alpha: false })!
    let frame = 0
    const loop = (): void => {
      frame = requestAnimationFrame(loop)
      const { switcher, at, showing } = now.current
      if (showing === 'tape') return draw(c, 1, 1)
      draw(c, switcher?.pgm ?? 0, 1)
      if (switcher?.in_transition) draw(c, switcher.take.to, progressNow(switcher.progress, switcher.take.frames, Date.now() - at))
      const age = Date.now() - at
      const { keyer } = switcher ?? {}
      const key = keyer?.src === LIVE_CROSSPOINT && !liveKey.snapshot.on ? rampNow(keyer.key, age) : 0
      if (key > 0) {
        liveKey.picture.cut(c, WIDTH, HEIGHT, key)
        liveKey.picture.add(c, key, WIDTH, HEIGHT)
      }
      const level = keyer ? rampNow(keyer.level, age) : 1
      if (level < 1) {
        c.globalAlpha = 1 - level
        c.fillStyle = '#000'
        c.fillRect(0, 0, WIDTH, HEIGHT)
      }
      if (!liveKey.snapshot.on) return
      c.globalAlpha = 1
      liveKey.picture.cut(c, WIDTH, HEIGHT)
      liveKey.picture.add(c, 1, WIDTH, HEIGHT)
    }
    loop()
    return () => cancelAnimationFrame(frame)
  }, [])

  const recording = recorder?.rec.now ?? 0
  useEffect(() => {
    sound.listen(showing)
    return () => sound.listen('program')
  }, [showing])
  useEffect(() => {
    if (recording) setShowing('program')
  }, [recording > 0])
  const missing = [...tapePlayer.missing.values()]
  return (
    <section className={recording ? styles.recording : styles.recorder} data-viewer="R" data-selected={isSelected(state, 'R')} aria-label="Recorder">
      <div className={styles.picture} onPointerDown={() => select(state, 'R')}>
        <canvas ref={canvas} width={WIDTH} height={HEIGHT} />
        {recording > 0 && <span className={styles.badge}>REC</span>}
        {missing.length > 0 && <div className={styles.lost}>Not found: {missing.join(', ')}</div>}
      </div>
      <Transport role="R" deck={recorder} at={state.at} send={(command) => {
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
        <span className={styles.choice} role="group" aria-label="Recorder monitor">
          {(['program', 'tape'] as const).map((what) => (
            <button key={what} aria-pressed={showing === what} title={what === 'program' ? 'Watch what would be recorded' : 'Watch the record tape'} onClick={() => setShowing(what)}>{what === 'program' ? 'PGM' : 'Tape'}</button>
          ))}
        </span>
      </div>
      {blacking && <BlackTape editorDrop={state.dropFrame} onClose={() => onBlacking(false)} onBlack={(start, frames, df) => {
        recordTape.black(start, frames, df)
        setShowing('tape')
        if (!recorder) return
        if (recorder.df !== undefined) send('A', `df ${Number(df)}`)
        send('A', `goto ${start}`)
      }} />}
    </section>
  )
}

/** What can be done with the tape in the recorder, for the bar over the viewers */
export function TapeTools({ state, onBlack, onExport }: { state: EmulatorState; onBlack(): void; onExport(): void }): JSX.Element {
  const { tape, file, unsaved } = useRecordTape()
  const recording = state.devices.some((d) => d.kind === 'vtr' && d.port === 'A' && d.rec.now > 0)
  const count = tape.recordings.length
  return (
    <>
      <button className={ui.btnSmall} disabled={recording} title={`${file ?? 'Not saved as a project'}${unsaved ? ', changed' : ''}`} onClick={onBlack}>Black tape…</button>
      <button className={ui.btnSmall} disabled={!count || recording} title={count ? `Take off the last of ${count} recordings (${toTimecode(tape.recordings[count - 1].in, tape.df)})` : 'Nothing recorded'} onClick={() => recordTape.undo()}>Undo rec</button>
      <button className={ui.btnSmall} disabled={!count} onClick={onExport}>Export…</button>
    </>
  )
}
