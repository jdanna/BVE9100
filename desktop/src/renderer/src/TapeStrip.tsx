import { useMemo } from 'react'
import { TapeMap } from '@shared/tape'
import { toTimecode } from '@shared/timecode'
import type { Deck, RecordTape } from '@shared/types'
import styles from './Monitor.module.css'
import Scrub from './Scrub'

const LANES = [1, 8, 11, 14, 17] // V, A1-A4, pixels from the top

/** The whole record tape, what is on it and where the recorder is. Click or drag to cue the recorder. */
export default function TapeStrip({ tape, deck, at, onCue }: { tape: RecordTape; deck: Deck | undefined; at: number; onCue(frame: number): void }): JSX.Element {
  const map = useMemo(() => new TapeMap(tape.recordings), [tape])
  const from = Math.min(tape.start, map.recorded?.from ?? Infinity)
  const length = Math.max(tape.start + tape.frames, map.recorded?.to ?? 0) - from
  const count = tape.recordings.length
  return (
    <Scrub label="Record tape" className={styles.strip} deck={deck} at={at} from={from} length={length} onScrub={onCue}
      title={`Black from ${toTimecode(tape.start, tape.df)} to ${toTimecode(tape.start + tape.frames, tape.df)} (${tape.df ? 'drop frame' : 'non-drop frame'}), ${count} recording${count === 1 ? '' : 's'}. Click or drag to cue the recorder.`}>
      {map.tracks.map((segments, track) =>
        segments.map((s) => (
          <i key={`${track} ${s.from}`} data-track={track} style={{ top: LANES[track], left: `${((s.from - from) / length) * 100}%`, width: `${((s.to - s.from) / length) * 100}%` }} />
        ))
      )}
    </Scrub>
  )
}
