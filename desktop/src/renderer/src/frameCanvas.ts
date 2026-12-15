import { conform, drawRect, FRAME_HEIGHT, FRAME_WIDTH, type Fit, type Picture } from '@shared/frame'
import type { Media } from '@shared/types'
import { platform } from './platform'

// The monitors, the program and the record tape all draw on canvases of the app's frame, 720x486 (shared/frame.ts).
// What is already in that frame (the key, the bars, the tape, NTSC files) goes in 1:1, without smoothing, so that each line
// stays where it is and the two fields stay apart. Other sources are scaled by conform(), whole frames at a time.

/** The pictures of the files opened so far, by key */
const pictures = new Map<string, Picture>()

/** Opens a file, and keeps its picture for drawVideo */
export async function openMedia(key: string): Promise<Media> {
  const media = await platform.openMedia(key)
  if (media.picture) pictures.set(key, media.picture)
  return media
}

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
