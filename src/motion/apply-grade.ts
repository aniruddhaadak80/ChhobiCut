/**
 * Apply a baked grade LUT to whatever is on a 2D canvas. WebGL2 (a 3D texture with hardware
 * trilinear filtering) when the thread has it, the CPU path in ./grade otherwise. One grader per
 * thread (the page, the export worker), reused across frames.
 */
import { applyLutToPixels, bakeGrade, gradeKey } from './grade'
import type { Lut3D } from './lut'
import type { Grade } from './types'

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

const VS = `#version 300 es
in vec2 p;
out vec2 uv;
void main() { uv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5); gl_Position = vec4(p, 0.0, 1.0); }`

const FS = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 uv;
uniform sampler2D img;
uniform sampler3D lut;
uniform float size;
out vec4 o;
void main() {
  vec4 c = texture(img, uv);
  vec3 s = clamp(c.rgb, 0.0, 1.0) * ((size - 1.0) / size) + 0.5 / size;
  o = vec4(texture(lut, s).rgb, c.a);
}`

interface GlState {
  canvas: OffscreenCanvas | HTMLCanvasElement
  gl: WebGL2RenderingContext
  img: WebGLTexture
  lut: WebGLTexture
  sizeLoc: WebGLUniformLocation | null
  lutKey: string
}

let bakedKey = ''
let baked: Lut3D | null = null
let glState: GlState | null | undefined
let gpuDisabled = false

/** The baked LUT for a grade (cached by value). */
export function bakedFor(grade: Grade): Lut3D {
  const key = gradeKey(grade)
  if (key !== bakedKey || !baked) {
    baked = bakeGrade(grade)
    bakedKey = key
  }
  return baked
}

/** Force the CPU path (tests, and a GPU that lost its context). */
export function setGradeGpu(enabled: boolean): void {
  gpuDisabled = !enabled
}

function makeCanvas(): OffscreenCanvas | HTMLCanvasElement | null {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(2, 2)
  if (typeof document !== 'undefined') return document.createElement('canvas')
  return null
}

function initGl(): GlState | null {
  try {
    const canvas = makeCanvas()
    if (!canvas) return null
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, antialias: false, preserveDrawingBuffer: true }) as WebGL2RenderingContext | null
    if (!gl) return null
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader')
      return s
    }
    const prog = gl.createProgram()!
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS))
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS))
    gl.bindAttribLocation(prog, 0, 'p')
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('link')
    gl.useProgram(prog)
    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    const img = gl.createTexture()!
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, img)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    const lut = gl.createTexture()!
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_3D, lut)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, w, gl.CLAMP_TO_EDGE)
    gl.uniform1i(gl.getUniformLocation(prog, 'img'), 0)
    gl.uniform1i(gl.getUniformLocation(prog, 'lut'), 1)
    return { canvas, gl, img, lut, sizeLoc: gl.getUniformLocation(prog, 'size'), lutKey: '' }
  } catch {
    return null
  }
}

function applyGpu(ctx: Ctx, w: number, h: number, lut: Lut3D, key: string): boolean {
  if (glState === undefined) glState = initGl()
  const s = glState
  if (!s || s.gl.isContextLost()) return false
  const { gl } = s
  if (s.canvas.width !== w || s.canvas.height !== h) {
    s.canvas.width = w
    s.canvas.height = h
  }
  gl.viewport(0, 0, w, h)
  if (s.lutKey !== key) {
    const n = lut.size
    const rgba = new Uint8Array(n * n * n * 4)
    for (let i = 0, j = 0; i < lut.data.length; i += 3, j += 4) {
      rgba[j] = Math.round(lut.data[i] * 255)
      rgba[j + 1] = Math.round(lut.data[i + 1] * 255)
      rgba[j + 2] = Math.round(lut.data[i + 2] * 255)
      rgba[j + 3] = 255
    }
    gl.activeTexture(gl.TEXTURE1)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, n, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
    gl.uniform1f(s.sizeLoc, n)
    s.lutKey = key
  }
  gl.activeTexture(gl.TEXTURE0)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, ctx.canvas as TexImageSource)
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  if (gl.getError() !== gl.NO_ERROR) return false
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'copy'
  ctx.drawImage(s.canvas as CanvasImageSource, 0, 0, w, h)
  ctx.restore()
  return true
}

/** Grade the current contents of `ctx` in place. */
export function applyGrade(ctx: Ctx, w: number, h: number, grade: Grade): void {
  const lut = bakedFor(grade)
  if (!gpuDisabled && applyGpu(ctx, w, h, lut, bakedKey)) return
  const img = ctx.getImageData(0, 0, w, h)
  applyLutToPixels(img.data, lut)
  ctx.putImageData(img, 0, 0)
}
