/**
 * Frame sampling for the vision tools: seek a hidden, muted <video> through a Blob and read small
 * frames from a canvas. Works with every format the browser can play, on every device, with no
 * WebCodecs requirement. Images are supported too (one frame at t = 0).
 */
import { createObjectUrl, setMediaSource } from '../lib/object-url'
import type { FrameData } from './protocol'

export interface SampledFrame {
  t: number
  /** RGBA pixels of the scaled frame. */
  image: ImageData
}

export interface SamplerOptions {
  /** Length of the shorter side in pixels (default 224, the CLIP input size). */
  short?: number
  signal?: AbortSignal
}

export function abortError(): DOMException {
  return new DOMException('Cancelled', 'AbortError')
}

function waitFor(v: HTMLVideoElement, event: 'seeked' | 'loadeddata', what: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => {
      v.removeEventListener(event, done)
      v.removeEventListener('error', fail)
      resolve()
    }
    const fail = () => {
      v.removeEventListener(event, done)
      v.removeEventListener('error', fail)
      reject(new Error(`${what} could not be read`))
    }
    v.addEventListener(event, done)
    v.addEventListener('error', fail)
  })
}

function scaled(w: number, h: number, short: number): { w: number; h: number } {
  const s = Math.min(1, short / Math.max(1, Math.min(w, h)))
  return { w: Math.max(2, Math.round(w * s)), h: Math.max(2, Math.round(h * s)) }
}

/** A frame reader over one video Blob. Call `close()` when done. */
export class VideoFrameReader {
  private v: HTMLVideoElement
  private url: string
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private ready: Promise<void>
  width = 0
  height = 0
  duration = 0

  constructor(blob: Blob, private short = 224) {
    this.url = createObjectUrl(blob)
    this.v = document.createElement('video')
    this.v.muted = true
    this.v.playsInline = true
    this.v.preload = 'auto'
    this.canvas = document.createElement('canvas')
    const ctx = this.canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('Canvas 2D unavailable')
    this.ctx = ctx
    const loaded = waitFor(this.v, 'loadeddata', 'Video')
    setMediaSource(this.v, this.url)
    this.ready = loaded.then(() => {
      this.width = this.v.videoWidth
      this.height = this.v.videoHeight
      this.duration = Number.isFinite(this.v.duration) ? this.v.duration : 0
      const s = scaled(this.width, this.height, this.short)
      this.canvas.width = s.w
      this.canvas.height = s.h
    })
  }

  async open(): Promise<this> {
    await this.ready
    return this
  }

  /** Frame at source time `t` (clamped into the media). */
  async frameAt(t: number): Promise<SampledFrame> {
    await this.ready
    const target = Math.max(0, Math.min(t, Math.max(0, this.duration - 0.04)))
    if (Math.abs(this.v.currentTime - target) > 1e-3 || this.v.readyState < 2) {
      const seeked = waitFor(this.v, 'seeked', 'Video')
      this.v.currentTime = target
      await seeked
    }
    this.ctx.drawImage(this.v, 0, 0, this.canvas.width, this.canvas.height)
    return { t: target, image: this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height) }
  }

  /** The video element (for drawing full-resolution frames, e.g. the critic's composites). */
  get element(): HTMLVideoElement {
    return this.v
  }

  /** A small JPEG thumbnail of the current frame. */
  thumbnail(maxW = 192): Promise<Blob | null> {
    const s = Math.min(1, maxW / Math.max(1, this.width))
    const c = document.createElement('canvas')
    c.width = Math.max(2, Math.round(this.width * s))
    c.height = Math.max(2, Math.round(this.height * s))
    c.getContext('2d')?.drawImage(this.v, 0, 0, c.width, c.height)
    return new Promise((resolve) => c.toBlob((b) => resolve(b), 'image/jpeg', 0.72))
  }

  close(): void {
    this.v.removeAttribute('src')
    this.v.load()
    URL.revokeObjectURL(this.url)
  }
}

/** One frame of a still image as RGBA. */
export async function imageFrame(blob: Blob, short = 224): Promise<SampledFrame> {
  const bmp = await createImageBitmap(blob)
  const s = scaled(bmp.width, bmp.height, short)
  const c = document.createElement('canvas')
  c.width = s.w
  c.height = s.h
  const ctx = c.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas 2D unavailable')
  ctx.drawImage(bmp, 0, 0, s.w, s.h)
  bmp.close()
  return { t: 0, image: ctx.getImageData(0, 0, s.w, s.h) }
}

/** Copy a sampled frame into a transferable FrameData. */
export function toFrameData(img: ImageData): FrameData {
  return { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) }
}

/** Evenly spaced sample times through [from, to) at `fps`. */
export function sampleTimes(duration: number, fps: number, from = 0, to = duration): number[] {
  const end = Math.min(duration, to)
  if (end <= from || fps <= 0) return []
  const step = 1 / fps
  const out: number[] = []
  for (let t = from + step / 2; t < end; t += step) out.push(Math.round(t * 1000) / 1000)
  return out
}
