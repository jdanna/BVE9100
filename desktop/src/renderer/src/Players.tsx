import { useEffect, useRef, useState } from 'react'
import { FRAME_HEIGHT, FRAME_WIDTH } from '@shared/frame'
import { fromTimecode, toTimecode } from '@shared/timecode'
import type { Deck, EmulatorState, Media, Settings, Tape, Viewer } from '@shared/types'
import { composes, FRAME_PLAN, planFor, tapeFrames, type RatePlan } from '@shared/rate'
import { FIELD_DELAY, Follower, frameNow, midFrame } from './follow'
import { drawSource, onScreen, openMedia, type At } from './frameCanvas'
import LiveSource from './LiveSource'
import { platform } from './platform'
import { reels, type Reel } from './reels'
import Scrub from './Scrub'
import { isSelected, nameReel, reelFor, select, type Source } from './select'
import { sound } from './sound'
import styles from './Monitor.module.css'
import Transport from './Transport'
import ui from './ui.module.css'

const PLAYERS: [string, Viewer & Source][] = [['B', 'P1'], ['C', 'P2'], ['D', 'P3']]
const FIRST_FRAME = 3600 * 30 // 01:00:00:00, where the emulator's decks start
const MARGIN = 10 * 30 // how far a deck goes past either end of its file: 10 s
const message = (err: unknown): string => (err as Error).message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '')

interface Props {
  state: EmulatorState
  tapes: Record<string, Tape>
  hidden: boolean
  third: Settings['third']
  /** by deck: its files fill the 4:3 frame and lose their sides; otherwise they are letterboxed */
  centerCut: Record<string, boolean>
  /** loading a video names the player's reel after the file */
  autoReels: boolean
  onCenterCut(port: string, on: boolean): void
  onThird(show: Settings['third']): void
  onTapes(change: (tapes: Record<string, Tape>) => Record<string, Tape>): void
  send(port: string, command: string): void
}

export default function Players({ state, tapes, hidden, third, centerCut, autoReels, onCenterCut, onThird, onTapes, send }: Props): JSX.Element {
  // P3 goes on playing while its monitor shows AX1
  const choice = (
    <span className={styles.choice} role="group" aria-label="Third monitor">
      {(['P3', 'AX1'] as const).map((what) => (
        <button key={what} aria-pressed={third === what} title={what === 'P3' ? 'Player P3' : 'The MAXINE!, live'} onClick={() => onThird(what)}>{what}</button>
      ))}
    </span>
  )
  return (
    <div style={{ display: hidden ? 'none' : 'contents' }} role="group" aria-label="Players">
      {PLAYERS.map(([port, role]) => (
        <Player key={port} autoReels={autoReels} centerCut={!!centerCut[port]} onCenterCut={(on) => onCenterCut(port, on)} choice={role === 'P3' && platform.keyStream ? choice : undefined} hidden={role === 'P3' && third === 'AX1' && !!platform.keyStream} role={role} port={port} state={state} tape={tapes[port]} send={(command) => send(port, command)}
          onTape={(tape) =>
            onTapes((all) => {
              const { [port]: _, ...others } = all
              return tape ? { ...others, [port]: tape } : others
            })
          } />
      ))}
      {third === 'AX1' && platform.keyStream && <LiveSource choice={choice} selected={isSelected(state, 'AX1')} onSelect={() => select(state, 'AX1')} />}
    </div>
  )
}

interface PlayerProps {
  /** in place of the name: switches this monitor to another source */
  choice?: JSX.Element
  hidden: boolean
  centerCut: boolean
  autoReels: boolean
  onCenterCut(on: boolean): void
  role: Viewer & Source
  port: string
  state: EmulatorState
  tape: Tape | undefined
  onTape(tape: Tape | null): void
  send(command: string): void
}

function Player({ choice, hidden, centerCut, autoReels, onCenterCut, role, port, state, tape, onTape, send }: PlayerProps): JSX.Element {
  const deck = state.devices.find((d): d is Deck => d.kind === 'vtr' && d.port === port)
  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const reel = useRef<Reel | null>(null)
  const [url, setUrl] = useState('')
  const [copy, setCopy] = useState('') // address of the preview copy, when one is used
  const [soundOnly, setSoundOnly] = useState(false)
  const [making, setMaking] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [dropping, setDropping] = useState(false)
  const [length, setLength] = useState(0) // in frames
  const [plan, setPlan] = useState<RatePlan>(FRAME_PLAN) // how the file's pictures go into the fields
  const [startText, setStartText] = useState('')
  const key = tape?.key
  const start = tape?.start ?? FIRST_FRAME

  // the latest reading, for the picture loop
  const now = useRef({ deck, at: state.at, live: state.ready, start, plan })
  now.current = { deck, at: state.at, live: state.ready, start, plan }
  /** where the file is for the frame drawn now */
  const position = (): At => {
    const { deck, at, live, start } = now.current
    if (!deck || !live) return { mid: 0, speed: 0 }
    const t = frameNow({ frame: deck.frame, speed: deck.speed, at })
    return { mid: midFrame(t, t - start, deck.speed), speed: deck.speed }
  }

  useEffect(() => setStartText(tape ? toTimecode(tape.start) : ''), [tape?.start, key])

  useEffect(() => {
    setUrl('')
    setCopy('')
    setError('')
    setSoundOnly(false)
    setMaking(null)
    setLength(0)
    setPlan(FRAME_PLAN)
    if (!key) return
    let current = true
    openMedia(key).then((media) => {
      if (!current) return
      setPlan(planFor(media.picture))
      setUrl(media.url)
      const { tape, onTape } = latest.current
      if (tape && tape.tracks !== media.tracks) onTape({ ...tape, tracks: media.tracks })
      if (media.copyFirst) preview(media.url)
    }, (err) => current && setError(message(err)))
    return () => {
      current = false
    }
  }, [key])

  const latestKey = useRef(key)
  latestKey.current = key
  const latest = useRef({ tape, onTape })
  const latestState = useRef(state)
  latestState.current = state
  latest.current = { tape, onTape }
  const preview = (original = url): void => {
    if (!key || making !== null) return
    const mine = key
    const still = (): boolean => latestKey.current === mine
    setMaking(0)
    platform.makePreview(mine, (fraction) => still() && setMaking(fraction)).then(
      (made) => {
        if (!still()) return
        setMaking(null)
        if (made === original) setError('This file cannot be played.')
        else {
          setCopy(made)
          setUrl(made)
        }
      },
      (err) => {
        if (!still()) return
        setMaking(null)
        setError(message(err))
      }
    )
  }

  const loaded = (element: HTMLVideoElement): void => {
    // the browser plays only the sound of a picture format it does not know, without calling that an error
    const noPicture = element.videoWidth === 0
    if (noPicture && url !== copy) return preview()
    setSoundOnly(noPicture)
    setLength(tapeFrames(now.current.plan, element.duration))
  }

  useEffect(() => {
    const element = video.current
    const c = canvas.current!.getContext('2d', { alpha: false })!
    c.fillRect(0, 0, FRAME_WIDTH, FRAME_HEIGHT)
    if (!element || !url) return
    const follower = new Follower(element)
    let frame = 0
    // the monitor shows the frame as the recorder gets it: the file where conform() puts it. Not while it is not on screen
    // (another layout, P3 under AX1, the window minimized): the program draws the file itself.
    const show = (): void => {
      if (!onScreen(c.canvas)) return
      c.fillStyle = '#000'
      c.fillRect(0, 0, FRAME_WIDTH, FRAME_HEIGHT)
      const { key, fit } = reel.current ?? {}
      if (key && fit && element.style.visibility !== 'hidden') drawSource(c, element, key, fit, position())
    }
    const loop = (): void => {
      frame = requestAnimationFrame(loop)
      const { deck, at, live, start, plan } = now.current
      follower.plan = plan
      if (!deck || !live) {
        if (!element.paused) element.pause()
        follower.follow(0, 0)
        element.style.visibility = 'visible'
      } else {
        const position = frameNow({ frame: deck.frame, speed: deck.speed, at })
        element.style.visibility = follower.follow(position - start, deck.speed) ? 'visible' : 'hidden'
      }
      show()
    }
    loop()
    return () => {
      cancelAnimationFrame(frame)
      element.pause()
    }
  }, [url])

  useEffect(() => {
    const element = video.current
    if (!element) return
    const mine = (reel.current = { video: element, key: latestKey.current ?? '', fit: latest.current.tape?.fit ?? 'letterbox', at: position })
    reels.set(port, mine)
    const detach = sound.attach(port, element)
    return () => {
      detach()
      if (reels.get(port) === mine) reels.delete(port)
      reel.current = null
    }
  }, [!!url])
  // the sound waits for the picture where the picture runs ahead (follow.ts FIELD_LEAD)
  useEffect(() => {
    if (video.current) sound.delay(video.current, composes(plan) ? FIELD_DELAY : 0)
  }, [!!url, plan])
  if (reel.current) {
    reel.current.key = key ?? ''
    reel.current.fit = tape?.fit ?? 'letterbox'
  }

  // A tape goes on at its beginning. Also after the emulator starts, when its decks are back at 01:00:00:00
  const parked = deck?.mode === 'stop' || deck?.mode === 'still'
  const offTape = !!deck && length > 0 && (deck.frame < start || deck.frame >= start + length)
  const threaded = useRef('')
  useEffect(() => {
    if (!state.ready) {
      threaded.current = ''
      return
    }
    const what = `${key}@${start}`
    if (!length || threaded.current === what) return
    if (offTape && !parked) return // once it stops
    threaded.current = what
    if (offTape) send(`goto ${start}`)
  }, [state.ready, key, start, length, offTape, parked])

  // The ends of the deck's tape, 10 s before the file's first picture and after its last: further out, the editor would
  // cue and mark where there is no picture. The emulator holds the deck there (`limits`, docs/development.md)
  const limits = key && length ? `limits ${Math.max(0, start - MARGIN)} ${start + length + MARGIN}` : 'limits off'
  const limited = useRef('')
  useEffect(() => {
    if (!state.ready || !deck) {
      limited.current = ''
      return
    }
    if (limited.current === limits) return
    limited.current = limits
    send(limits)
  }, [state.ready, !!deck, limits])

  const load = (media: Media | null): void => {
    if (!media) return
    onTape({ key: media.key, name: media.name, start: FIRST_FRAME, tracks: media.tracks, fit: centerCut ? 'centercut' : 'letterbox' })
    if (autoReels) nameReel(latestState.current, role, reelFor(media.name)).catch(() => undefined)
  }
  const choose = (from: Promise<Media | null>): void => {
    setError('')
    from.then(load, (err) => setError(message(err)))
  }
  const commitStart = (): void => {
    const frame = fromTimecode(startText)
    if (tape && frame !== null) onTape({ ...tape, start: frame })
    setStartText(toTimecode(frame ?? start))
  }

  const note = error || (making !== null ? `Making a preview copy… ${Math.round(making * 100)}%` : !tape ? 'Drop a video here' : soundOnly ? 'Sound only' : '')
  return (
    <div
      className={dropping ? styles.dropping : styles.monitor}
      data-viewer={role}
      data-selected={isSelected(state, role)}
      style={hidden ? { display: 'none' } : undefined}
      onDragOver={(e) => {
        e.preventDefault()
        setDropping(true)
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDropping(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDropping(false)
        if (e.dataTransfer.files[0]) choose(platform.dropMedia(e.dataTransfer.files[0]))
      }}
    >
      <div className={styles.picture} onPointerDown={() => select(state, role)}>
        <canvas ref={canvas} width={FRAME_WIDTH} height={FRAME_HEIGHT} />
        {url && <video ref={video} src={url} crossOrigin="anonymous" preload="auto" playsInline data-port={port} onError={() => preview()}
          onLoadedMetadata={(e) => loaded(e.currentTarget)} />}
        {note && <div className={error ? styles.problem : styles.note}>{note}</div>}
      </div>
      <Transport role={role} name={choice} deck={deck} at={state.at} send={send} />
      <Scrub label={`${role} position`} title="Drag to move the tape" deck={deck} at={state.at} from={start} length={length} onScrub={(frame) => {
        select(state, role)
        send(`goto ${frame}`)
      }} />
      <div className={styles.line}>
        <span className={styles.name} title={tape?.key}>{tape?.name ?? 'No tape'}</span>
        {tape && (
          <input className={`${styles.start} ${ui.mono}`} title="Timecode of the first picture" aria-label={`${role} tape starts at`} value={startText} onChange={(e) => setStartText(e.target.value)} onBlur={commitStart}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
            }} />
        )}
        <span className={styles.choice}>
          <button title={`${centerCut ? 'CUT: center cut, 16:9 files fill the 4:3 frame and lose their sides' : 'LB: letterbox, 16:9 files show whole with black above and below'}. Click for ${centerCut ? 'LB' : 'CUT'}. For this player's file now and those loaded later; what is on the tape keeps its own.`}
            aria-label={`${role} framing: ${centerCut ? 'center cut' : 'letterbox'}`} onClick={() => onCenterCut(!centerCut)}>{centerCut ? 'CUT' : 'LB'}</button>
        </span>
        <button className={ui.btnSmall} onClick={() => choose(platform.pickMedia())}>Load…</button>
        {tape && <button className={ui.btnSmall} onClick={() => onTape(null)}>Eject</button>}
      </div>
    </div>
  )
}
