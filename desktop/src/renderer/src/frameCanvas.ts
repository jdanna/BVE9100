import { conform, drawRect, FRAME_HEIGHT, FRAME_WIDTH, type Fit, type Picture } from '@shared/frame'
import { composes, FRAME_PLAN, planFor, type RatePlan } from '@shared/rate'
import type { Media } from '@shared/types'
import { drawFields } from './fields'
import { platform } from './platform'

// The monitors, the program and the record tape all draw on canvases of the app's frame, 720x486 (shared/frame.ts).
// What is already in that frame (the key, the bars, the tape, NTSC files) goes in 1:1, without smoothing, so that each line
// stays where it is and the two fields stay apart. Other sources are scaled by conform(). Which of a file's pictures each
// field shows goes by its frame rate (shared/rate.ts): drawSource puts a frame together from two of them where the fields
// differ (fields.ts).

/** The pictures of the files opened so far, by key */
const pictures = new Map<string, Picture>()

/** Opens a file, and keeps its picture for drawVideo */
export async function openMedia(key: string): Promise<Media> {
  const media = await platform.openMedia(key)
  if (media.picture) pictures.set(key, media.picture)
  return media
}

/** How the pictures of a file opened before go into the fields; FRAME_PLAN when it is not known */
export const planOf = (key: string): RatePlan => (pictures.has(key) ? planFor(pictures.get(key)) : FRAME_PLAN)

/** Where a file is for the frame being drawn: its position in the middle of the frame (follow.ts midFrame), and speed */
export interface At {
  mid: number
  speed: number
}

/**
 * Draws the frame of file `key` from its video, as drawLatest does. A file whose fields come from two pictures (59.94p,
 * 23.976p, PAL ...) has them put together by its plan, for the frame at `at`.
 */
export function drawSource(c: CanvasRenderingContext2D, video: HTMLVideoElement, key: string, fit: Fit, at: At | null): boolean {
  const plan = planOf(key)
  if (at && composes(plan) && drawFields(c, video, key, fit, plan, at.mid, at.speed, drawVideo)) return true
  return drawLatest(c, video, key, fit)
}

/** Whether a canvas on a page shows: laid out, and its window not minimized or hidden */
export const onScreen = (canvas: HTMLCanvasElement): boolean => canvas.ownerDocument.visibilityState === 'visible' && canvas.checkVisibility()

/** A canvas of the frame */
export function frameCanvas(): CanvasRenderingContext2D {
  const canvas = Object.assign(document.createElement('canvas'), { width: FRAME_WIDTH, height: FRAME_HEIGHT })
  const c = canvas.getContext('2d', { alpha: false })!
  c.imageSmoothingEnabled = false
  return c
}

/** Draws the video of file `key` into the frame, where conform() puts it. Leaves smoothing off. */
export function drawVideo(c: CanvasRenderingContext2D, video: HTMLVideoElement, key: string, fit: Fit): void {
  const picture = pictures.get(key)
  const native = !!picture && conform(picture, fit).native
  c.imageSmoothingEnabled = !native
  c.imageSmoothingQuality = 'high'
  c.drawImage(video, ...drawRect(picture, fit, video.videoWidth, video.videoHeight))
  c.imageSmoothingEnabled = false
}

// by video element: its last picture, drawn in the frame, for while it seeks; and what it was drawn from, so that the
// monitor and the program, which both draw it in a screen frame, draw the video only once, and a still not at all
interface Latest {
  c: CanvasRenderingContext2D
  key: string
  fit: Fit
  src: string
  time: number
  frame: number | null
}
const latest = new WeakMap<HTMLVideoElement, Latest>()

/** Whether drawLatest has a picture of the video to draw */
export const hasPicture = (video: HTMLVideoElement, key: string): boolean =>
  (video.readyState >= 2 && !!video.videoWidth) || latest.get(video)?.key === key

/** Draws the whole frame of file `key` from its video, as drawVideo, black around the picture. While the video seeks the
 *  browser has no picture for it (readyState 1), so this draws the last one it had: a fast scrub does not flash black.
 *  False: no picture yet. */
export function drawLatest(c: CanvasRenderingContext2D, video: HTMLVideoElement, key: string, fit: Fit): boolean {
  let last = latest.get(video)
  if (video.readyState >= 2 && video.videoWidth) {
    const frame = document.timeline.currentTime as number | null
    const time = video.currentTime
    const src = video.currentSrc
    const same = last && last.key === key && last.fit === fit && last.src === src && last.time === time && (video.paused || last.frame === frame)
    if (!last) latest.set(video, (last = { c: frameCanvas(), key, fit, src, time, frame }))
    if (!same) {
      last.c.fillStyle = '#000'
      last.c.fillRect(0, 0, FRAME_WIDTH, FRAME_HEIGHT)
      drawVideo(last.c, video, key, fit)
      Object.assign(last, { key, fit, src, time, frame })
    }
  } else if (!last || last.key !== key) return false // a new framing shows once the video can be drawn again
  c.drawImage(last.c.canvas, 0, 0)
  return true
}
