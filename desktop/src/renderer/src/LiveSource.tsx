import { useEffect, useRef } from 'react'
import { FRAME_HEIGHT as HEIGHT, FRAME_WIDTH as WIDTH } from '@shared/frame'
import { KEY_NOTES, liveKey, useLiveKey } from './liveKey'
import styles from './Monitor.module.css'

/** AX1: the MAXINE!'s fill. The switcher (SwitcherPanel) keys it over the program. */
export default function LiveSource({ choice, selected, onSelect }: { choice: JSX.Element; selected: boolean; onSelect(): void }): JSX.Element {
  const { state } = useLiveKey()
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = canvas.current!.getContext('2d', { alpha: false })!
    let frame = 0
    const loop = (): void => {
      frame = requestAnimationFrame(loop)
      c.fillRect(0, 0, WIDTH, HEIGHT)
      liveKey.picture.add(c, 1)
    }
    loop()
    return () => cancelAnimationFrame(frame)
  }, [])
  return (
    <div className={styles.monitor} data-viewer="P3" data-selected={selected} role="group" aria-label="AX1">
      <div className={styles.picture} onPointerDown={onSelect}>
        <canvas ref={canvas} width={WIDTH} height={HEIGHT} />
        {KEY_NOTES[state] && <div className={styles.note}>{KEY_NOTES[state]}</div>}
      </div>
      <div className={styles.line}>
        {choice}
        <span className={state === 'live' ? styles.play : styles.mode}>{state === 'live' ? 'live' : 'no picture'}</span>
      </div>
      <div className={styles.line}>
        <span className={styles.name}>MAXINE! fill, also on the switcher as AX1 (AUX1)</span>
      </div>
    </div>
  )
}
