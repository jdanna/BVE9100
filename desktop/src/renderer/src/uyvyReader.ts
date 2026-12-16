import { DECKLINK_HEIGHT, DECKLINK_UYVY_BYTES, DECKLINK_WIDTH } from '@shared/decklink'

// Reads the program's picture back for the DeckLink output, as UYVY (8-bit 4:2:2): half the bytes of RGBA, and what the
// card plays. A WebGL2 shader converts it on the GPU, by the integer formula of bve-decklink's convert() (Rec. 601, studio
// range: Y 16-235, Cb and Cr 16-240), so the bytes are the same as before. The picture is read back without waiting: into
// a pixel buffer, with a fence, and taken when the GPU has done it, a few ms later.
//
// Why not getImageData on the program's canvas: Chromium then keeps that canvas in main memory, and the canvases drawn into
// it follow; a video drawn into such a canvas is read back from the GPU picture by picture, 10-20 ms each. With the DeckLink
// on, that kept the main thread busy all the time.

const W = DECKLINK_WIDTH / 2 // a texel of the output is two pixels: U Y0 V Y1
const H = DECKLINK_HEIGHT
const IN_FLIGHT = 3

const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`

// Row y of the output is row y of the picture: the texture's first row is the canvas's top row, and readPixels gives the
// framebuffer's row 0 first. The chroma sums are made positive (+ 128 << 9) before the shift, which gives the 128 + of the
// formula and needs no signed shift.
const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D picture;
out vec4 uyvy;
ivec3 rgb(ivec2 at) { return ivec3(round(texelFetch(picture, at, 0).rgb * 255.0)); }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec3 a = rgb(ivec2(p.x * 2, p.y));
  ivec3 b = rgb(ivec2(p.x * 2 + 1, p.y));
  ivec3 s = a + b;
  int u = (-38 * s.r - 74 * s.g + 112 * s.b + 256 + 65536) >> 9;
  int v = (112 * s.r - 94 * s.g - 18 * s.b + 256 + 65536) >> 9;
  int y0 = 16 + ((66 * a.r + 129 * a.g + 25 * a.b + 128) >> 8);
  int y1 = 16 + ((66 * b.r + 129 * b.g + 25 * b.b + 128) >> 8);
  uyvy = vec4(u, y0, v, y1) / 255.0;
}`

interface Pending {
  buffer: WebGLBuffer
  fence: WebGLSync | null
  /** the picture's moment, performance.now() */
  at: number
}

export class UyvyReader {
  private gl: WebGL2RenderingContext
  private texture: WebGLTexture
  private slots: Pending[] = []
  private lost = false
  private bytes = new Uint8Array(DECKLINK_UYVY_BYTES)

  /** Throws where there is no WebGL2 */
  constructor() {
    const canvas = Object.assign(document.createElement('canvas'), { width: W, height: H })
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false })
    if (!gl) throw new Error('no WebGL2')
    this.gl = gl
    canvas.addEventListener('webglcontextlost', () => (this.lost = true))
    const shader = (type: number, source: string): WebGLShader => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, source)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader')
      return s
    }
    const program = gl.createProgram()!
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX))
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT))
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'program')
    gl.useProgram(program)
    this.texture = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.PACK_ALIGNMENT, 4)
    const target = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, target)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, W, H)
    gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer())
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0)
    gl.viewport(0, 0, W, H)
    for (let i = 0; i < IN_FLIGHT; i++) {
      const buffer = gl.createBuffer()!
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer)
      gl.bufferData(gl.PIXEL_PACK_BUFFER, DECKLINK_UYVY_BYTES, gl.STREAM_READ)
      this.slots.push({ buffer, fence: null, at: 0 })
    }
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
  }

  /** False once the GPU took the context away: use another way */
  get ok(): boolean {
    return !this.lost && !this.gl.isContextLost()
  }

  /** Whether a picture is on its way */
  get busy(): boolean {
    return this.slots.some((slot) => slot.fence)
  }

  /** Starts reading `source` (720x486) back; `at`: its moment, given back with it. False when IN_FLIGHT pictures are still
   *  on their way. */
  read(source: HTMLCanvasElement, at: number): boolean {
    const { gl } = this
    const slot = this.slots.find((s) => !s.fence)
    if (!slot || !this.ok) return false
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, slot.buffer)
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, 0)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
    slot.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    slot.at = at
    gl.flush()
    return true
  }

  /** Calls `done` with each picture the GPU has finished, oldest first. The bytes are reused after `done` returns. */
  take(done: (uyvy: Uint8Array, at: number) => void): void {
    const { gl } = this
    for (const slot of this.slots.filter((s) => s.fence).sort((a, b) => a.at - b.at)) {
      const state = gl.clientWaitSync(slot.fence!, 0, 0)
      if (state !== gl.ALREADY_SIGNALED && state !== gl.CONDITION_SATISFIED) {
        if (state === gl.WAIT_FAILED) this.lost = true
        return // in order
      }
      gl.deleteSync(slot.fence)
      slot.fence = null
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, slot.buffer)
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.bytes)
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
      done(this.bytes, slot.at)
    }
  }
}

