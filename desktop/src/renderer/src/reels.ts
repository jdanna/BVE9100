import type { Fit } from '@shared/frame'

/** A player's video element, with the file on it and how that fills the frame */
export interface Reel {
  video: HTMLVideoElement
  key: string
  fit: Fit
}

/** The players' video elements, by deck port, for the recorder's picture. Hidden ones are off the end of their tape. */
export const reels = new Map<string, Reel>()
