/**
 * The app's VisionContext: frames from the open video via a detached <video> + canvas, faces
 * from the platform FaceDetector when the browser has one, and a vision-language model from
 * local Ollama (if a vision model is pulled) or, with consent, Florence-2 in a worker.
 * Media never leaves the device.
 */
import type { VisionContext } from '../agent/inspect'
import { getMedia } from '../state/media'
import { setMediaSource } from '../lib/object-url'
import type { EngineProgress } from '../engine/types'
import { detectOllamaVision, ollamaDescribe } from './ollama'
import { taskFor, type VisionRequest, type VisionResponse } from './protocol'
import type { Box, Pixels } from './stats'

const THUMB_W = 96
const VLM_W = 384

function seek(video: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => {
      video.removeEventListener('seeked', done)
      video.removeEventListener('error', fail)
      resolve()
    }
    const fail = () => {
      video.removeEventListener('seeked', done)
      reject(new Error('Could not read the video'))
    }
    video.addEventListener('seeked', done, { once: true })
    video.addEventListener('error', fail, { once: true })
    video.currentTime = Math.max(0, Math.min(t, (video.duration || t) - 0.01))
  })
}

async function openVideo(): Promise<HTMLVideoElement> {
  const media = getMedia()
  if (!media) throw new Error('Open a video first.')
  const v = document.createElement('video')
  v.muted = true
  v.preload = 'auto'
  v.playsInline = true
  setMediaSource(v, media.url)
  if (v.readyState < 1) await new Promise<void>((res, rej) => {
    v.addEventListener('loadedmetadata', () => res(), { once: true })
    v.addEventListener('error', () => rej(new Error('Could not read the video')), { once: true })
  })
  return v
}

function draw(video: HTMLVideoElement, width: number): Pixels {
  const vw = video.videoWidth || 16
  const vh = video.videoHeight || 9
  const w = Math.min(width, vw)
  const h = Math.max(1, Math.round((w * vh) / vw))
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d', { willReadFrequently: true })
  if (!g) throw new Error('Canvas unavailable')
  g.drawImage(video, 0, 0, w, h)
  const img = g.getImageData(0, 0, w, h)
  return { width: w, height: h, data: img.data }
}

function jpegBase64(video: HTMLVideoElement): Promise<string> {
  const vw = video.videoWidth || 16
  const vh = video.videoHeight || 9
  const c = document.createElement('canvas')
  c.width = Math.min(VLM_W * 2, vw)
  c.height = Math.round((c.width * vh) / vw)
  c.getContext('2d')?.drawImage(video, 0, 0, c.width, c.height)
  return new Promise((res, rej) =>
    c.toBlob(
      (b) => {
        if (!b) return rej(new Error('Could not encode the frame'))
        const r = new FileReader()
        r.onload = () => res(String(r.result).split(',')[1] ?? '')
        r.onerror = () => rej(new Error('Could not encode the frame'))
        r.readAsDataURL(b)
      },
      'image/jpeg',
      0.85,
    ),
  )
}

// ── Florence-2 worker (lazy) ───────────────────────────────────────────
let worker: Worker | null = null
let nextId = 1
const pending = new Map<number, { resolve(v: string): void; reject(e: Error): void; onProgress?(p: EngineProgress): void }>()

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'chhobicut-vision' })
  worker.onmessage = (e: MessageEvent<VisionResponse>) => {
    if (e.origin !== '' && e.origin !== self.location.origin) return
    const m = e.data
    const p = m && typeof m.id === 'number' ? pending.get(m.id) : undefined
    if (!p) return
    if (m.type === 'progress') p.onProgress?.(m.progress)
    else {
      pending.delete(m.id)
      if (m.type === 'ok' && typeof m.result === 'string') p.resolve(m.result)
      else p.reject(new Error(m.type === 'error' ? m.message : 'bad response'))
    }
  }
  worker.onerror = () => {
    for (const p of pending.values()) p.reject(new Error('Vision model crashed'))
    pending.clear()
    worker?.terminate()
    worker = null
  }
  return worker
}

export function disposeVision(): void {
  worker?.terminate()
  worker = null
  for (const p of pending.values()) p.reject(new Error('Vision model unloaded'))
  pending.clear()
}

async function hasWebGPU(): Promise<boolean> {
  const gpu = (navigator as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
  try {
    return !!gpu && (await gpu.requestAdapter()) != null
  } catch {
    return false
  }
}

function florence(px: Pixels, prompt: string, onProgress?: (p: EngineProgress) => void, signal?: AbortSignal): Promise<string> {
  return hasWebGPU().then(
    (gpu) =>
      new Promise<string>((resolve, reject) => {
        const id = nextId++
        pending.set(id, { resolve, reject, onProgress })
        signal?.addEventListener('abort', () => {
          pending.delete(id)
          disposeVision()
          reject(new DOMException('Aborted', 'AbortError'))
        }, { once: true })
        const data = new Uint8ClampedArray(px.data).buffer
        const req: VisionRequest = { id, type: 'describe', device: gpu ? 'webgpu' : 'wasm', task: taskFor(prompt), width: px.width, height: px.height, data }
        getWorker().postMessage(req, [data])
      }),
  )
}

type FaceDetectorCtor = new (o?: { fastMode?: boolean; maxDetectedFaces?: number }) => {
  detect(src: ImageBitmapSource): Promise<{ boundingBox: DOMRectReadOnly }[]>
}

export interface BrowserVisionOptions {
  ollamaUrl: string
  /** The user agreed to download the in-browser vision model. */
  allowBrowserVlm: boolean
  onProgress?: (p: EngineProgress) => void
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>
}

/** Build the app's VisionContext. Call `close()` when done to free the detached video. */
export async function browserVision(o: BrowserVisionOptions): Promise<VisionContext & { close(): void }> {
  const video = await openVideo()
  const ollamaModel = await detectOllamaVision(o.ollamaUrl, o.fetchImpl)
  const FD = (globalThis as { FaceDetector?: FaceDetectorCtor }).FaceDetector
  const detector = FD ? new FD({ fastMode: true, maxDetectedFaces: 4 }) : null
  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn)
    queue = run.catch(() => undefined)
    return run
  }
  const ctx: VisionContext & { close(): void } = {
    grab: (times, signal) =>
      serial(async () => {
        const out: Pixels[] = []
        for (const t of times) {
          if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
          await seek(video, t)
          out.push(draw(video, THUMB_W))
        }
        return out
      }),
    close() {
      video.removeAttribute('src')
      video.load()
    },
  }
  if (detector)
    ctx.faces = async (px) => {
      const bmp = await createImageBitmap(new ImageData(new Uint8ClampedArray(px.data), px.width, px.height))
      try {
        return (await detector.detect(bmp)).map((f): Box => ({
          x: f.boundingBox.x / px.width,
          y: f.boundingBox.y / px.height,
          w: f.boundingBox.width / px.width,
          h: f.boundingBox.height / px.height,
        }))
      } finally {
        bmp.close()
      }
    }
  if (ollamaModel) {
    const ask = (t: number, prompt: string, signal?: AbortSignal) =>
      serial(async () => {
        await seek(video, t)
        return ollamaDescribe(o.ollamaUrl, ollamaModel, await jpegBase64(video), prompt, { fetchImpl: o.fetchImpl, signal })
      })
    ctx.describe = ask
    ctx.review = ask
    ctx.vlmLabel = `ollama:${ollamaModel}`
  } else if (o.allowBrowserVlm) {
    ctx.describe = (t, prompt, signal) =>
      serial(async () => {
        await seek(video, t)
        return draw(video, VLM_W)
      }).then((px) => florence(px, prompt, o.onProgress, signal))
    ctx.vlmLabel = 'browser:Florence-2-base'
  }
  return ctx
}
