import type { Fit } from '@shared/frame'
import type { At } from './frameCanvas'

/** A player's video element, with the file on it and how that fills the frame */
export interface Reel {
  video: HTMLVideoElement
  key: string
  fit: Fit
  /** where the file is for the frame drawn now; null while its deck is not there */
  at(): At | null
}

/** The players' video elements, by deck port, for the recorder's picture. Hidden ones are off the end of their tape. */
export const reels = new Map<string, Reel>()
