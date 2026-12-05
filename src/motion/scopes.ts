/**
 * Video scopes: luma waveform, vectorscope and RGB histogram. The maths is pure (and tested);
 * `ScopeRenderer` draws waveform and vectorscope as additive WebGL2 point clouds, with a 2D canvas
 * fallback for browsers without WebGL2.
 */
export type ScopeKind = 'waveform' | 'vectorscope' | 'histogram'

const KR = 0.2126
const KB = 0.0722

export const luma = (r: number, g: number, b: number) => KR * r + (1 - KR - KB) * g + KB * b

/** Rec.709 chroma of an RGB triple (0..1) as vectorscope coordinates in -0.5..0.5 (x = Cb, y = Cr). */
export function chroma(r: number, g: number, b: number): [number, number] {
  const y = luma(r, g, b)
  return [(b - y) / (2 * (1 - KB)), (r - y) / (2 * (1 - KR))]
}

export interface Histogram {
  r: Uint32Array
  g: Uint32Array
  b: Uint32Array
  l: Uint32Array
  max: number
}

export function histogram(px: Uint8ClampedArray): Histogram {
  const r = new Uint32Array(256)
  const g = new Uint32Array(256)
  const b = new Uint32Array(256)
  const l = new Uint32Array(256)
  for (let i = 0; i < px.length; i += 4) {
    r[px[i]]++
    g[px[i + 1]]++
    b[px[i + 2]]++
    l[Math.round(luma(px[i], px[i + 1], px[i + 2]))]++
  }
  let max = 1
  // Ignore the two extremes when scaling, so a clipped frame does not flatten the graph.
  for (const a of [r, g, b, l]) for (let i = 1; i < 255; i++) if (a[i] > max) max = a[i]
  return { r, g, b, l, max }
}

/** Waveform density grid: columns = image x, rows = luma (row 0 = 100 %). */
export function waveformGrid(px: Uint8ClampedArray, width: number, cols = width, rows = 128): Float32Array {
  const grid = new Float32Array(cols * rows)
  const height = px.length / 4 / width
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const l = luma(px[i], px[i + 1], px[i + 2]) / 255
      const c = Math.min(cols - 1, Math.floor((x / width) * cols))
      const r = Math.min(rows - 1, Math.floor((1 - l) * rows))
      grid[r * cols + c]++
    }
  return grid
}

/** Rec.709 75 % colour-bar targets for the vectorscope graticule. */
export const VECTOR_TARGETS: { label: string; rgb: [number, number, number] }[] = [
  { label: 'R', rgb: [0.75, 0, 0] },
  { label: 'Mg', rgb: [0.75, 0, 0.75] },
  { label: 'B', rgb: [0, 0, 0.75] },
  { label: 'Cy', rgb: [0, 0.75, 0.75] },
  { label: 'G', rgb: [0, 0.75, 0] },
  { label: 'Yl', rgb: [0.75, 0.75, 0] },
]

// ── renderer ──

const VS = `#version 300 es
precision highp float;
in vec3 c;
uniform int mode;
uniform float w;
uniform float h;
out vec3 col;
void main() {
  float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
  int id = gl_VertexID;
  if (mode == 0) {
    float x = (float(id % int(w)) + 0.5) / w;
    gl_Position = vec4(x * 2.0 - 1.0, y * 1.9 - 0.95, 0.0, 1.0);
    col = vec3(0.35, 1.0, 0.55);
  } else {
    float cb = (c.b - y) / 1.8556;
    float cr = (c.r - y) / 1.5748;
    gl_Position = vec4(cb * 1.8, cr * 1.8, 0.0, 1.0);
    col = mix(vec3(0.6), c, 0.75);
  }
  gl_PointSize = 1.0;
}`

const FS = `#version 300 es
precision mediump float;
in vec3 col;
uniform float k;
out vec4 o;
void main() { o = vec4(col * k, 1.0); }`

export class ScopeRenderer {
  private gl: WebGL2RenderingContext | null = null
  private buf: WebGLBuffer | null = null
  private loc: { mode: WebGLUniformLocation | null; w: WebGLUniformLocation | null; h: WebGLUniformLocation | null; k: WebGLUniformLocation | null } | null = null
  readonly gpu: boolean

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.gpu = this.init()
  }

  private init(): boolean {
    try {
      const gl = this.canvas.getContext('webgl2', { antialias: false, premultipliedAlpha: false })
      if (!gl) return false
      const sh = (t: number, s: string) => {
        const x = gl.createShader(t)!
        gl.shaderSource(x, s)
        gl.compileShader(x)
        if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error('scope shader')
        return x
      }
      const prog = gl.createProgram()!
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS))
      gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS))
      gl.bindAttribLocation(prog, 0, 'c')
      gl.linkProgram(prog)
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false
      gl.useProgram(prog)
      this.buf = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buf)
      gl.enableVertexAttribArray(0)
      gl.vertexAttribPointer(0, 3, gl.UNSIGNED_BYTE, true, 4, 0)
      this.loc = { mode: gl.getUniformLocation(prog, 'mode'), w: gl.getUniformLocation(prog, 'w'), h: gl.getUniformLocation(prog, 'h'), k: gl.getUniformLocation(prog, 'k') }
      this.gl = gl
      return true
    } catch {
      return false
    }
  }

  draw(kind: ScopeKind, px: Uint8ClampedArray, width: number, height: number): void {
    const W = this.canvas.width
    const H = this.canvas.height
    if (kind !== 'histogram' && this.gl && this.loc) {
      const gl = this.gl
      gl.viewport(0, 0, W, H)
      gl.clearColor(0.04, 0.04, 0.05, 1)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buf)
      gl.bufferData(gl.ARRAY_BUFFER, px, gl.STREAM_DRAW)
      gl.uniform1i(this.loc.mode, kind === 'waveform' ? 0 : 1)
      gl.uniform1f(this.loc.w, width)
      gl.uniform1f(this.loc.h, height)
      gl.uniform1f(this.loc.k, Math.min(0.5, (W * H) / (width * height) / 6))
      gl.drawArrays(gl.POINTS, 0, width * height)
      return
    }
    const ctx = this.canvas.getContext('2d')
    if (!ctx) return
    drawScope2D(ctx, kind, px, width, W, H)
  }
}

/** CPU drawing of any scope (fallback, and the histogram everywhere). */
export function drawScope2D(ctx: CanvasRenderingContext2D, kind: ScopeKind, px: Uint8ClampedArray, width: number, W: number, H: number): void {
  ctx.fillStyle = '#0a0a0d'
  ctx.fillRect(0, 0, W, H)
  if (kind === 'histogram') {
    const h = histogram(px)
    const draw = (a: Uint32Array, color: string) => {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.moveTo(0, H)
      for (let i = 0; i < 256; i++) ctx.lineTo((i / 255) * W, H - Math.min(1, a[i] / h.max) * H * 0.95)
      ctx.lineTo(W, H)
      ctx.fill()
    }
    ctx.globalCompositeOperation = 'lighter'
    draw(h.r, 'rgba(255,70,70,0.55)')
    draw(h.g, 'rgba(70,255,110,0.55)')
    draw(h.b, 'rgba(80,140,255,0.55)')
    ctx.globalCompositeOperation = 'source-over'
    return
  }
  if (kind === 'waveform') {
    const rows = Math.max(32, Math.min(256, H))
    const cols = Math.max(32, Math.min(512, W))
    const g = waveformGrid(px, width, cols, rows)
    let max = 1
    for (const v of g) if (v > max) max = v
    const img = ctx.createImageData(cols, rows)
    for (let i = 0; i < g.length; i++) {
      const v = Math.min(255, Math.sqrt(g[i] / max) * 400)
      img.data[i * 4] = v * 0.35
      img.data[i * 4 + 1] = v
      img.data[i * 4 + 2] = v * 0.55
      img.data[i * 4 + 3] = 255
    }
    createImageBitmap(img).then((bmp) => ctx.drawImage(bmp, 0, 0, W, H)).catch(() => undefined)
    return
  }
  ctx.globalAlpha = 0.25
  for (let i = 0; i < px.length; i += 8) {
    const [x, y] = chroma(px[i] / 255, px[i + 1] / 255, px[i + 2] / 255)
    ctx.fillStyle = `rgb(${px[i]},${px[i + 1]},${px[i + 2]})`
    ctx.fillRect(W / 2 + x * W * 0.9, H / 2 - y * H * 0.9, 1.5, 1.5)
  }
  ctx.globalAlpha = 1
}
