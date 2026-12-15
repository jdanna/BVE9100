import { BAR_PARTS } from '@shared/bars'
import { FRAME_HEIGHT as HEIGHT, FRAME_WIDTH as WIDTH } from '@shared/frame'

/** The colour bars on AX2, in the frame. The step below black of the PLUGE is black here; the export has it. */
export const barsPicture = document.createElement('canvas')
barsPicture.width = WIDTH
barsPicture.height = HEIGHT
const c = barsPicture.getContext('2d', { alpha: false })!
for (const [[left, top, right, bottom], rgb] of BAR_PARTS) {
  const [x, y] = [Math.round(left * WIDTH), Math.round(top * HEIGHT)]
  c.fillStyle = `rgb(${rgb.map((v) => Math.round(Math.max(0, v) * 255)).join(' ')})`
  c.fillRect(x, y, Math.round(right * WIDTH) - x, Math.round(bottom * HEIGHT) - y)
}
