/**
 * Face analysis pass for auto-reframe: seek a hidden <video> through the source at a few samples
 * per second, detect faces on a small canvas, and smooth the result into a crop path. Runs on the
 * main thread once; the path is saved on the project and replayed by preview and the export worker.
 */
import { createObjectUrl, setMediaSource } from '../lib/object-url'
import { detectFaces, loadFaceDetector } from './detector'
import { pickFace, smoothTrack, type FaceSample, type FaceTrack } from './track'

export interface AnalyzeOptions {
  /** Samples per second (default 3). */
  fps?: number
  /** Only analyse this source range (default the whole video). */
  from?: number
  to?: number
  onProgress?: (p: number) => void
  signal?: AbortSignal
}

function seekTo(v: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => {
      v.removeEventListener('seeked', done)
      v.removeEventListener('error', fail)
      resolve()
    }
    const fail = () => {
      v.removeEventListener('seeked', done)
      v.removeEventListener('error', fail)
      reject(new Error('Video could not be read for face tracking'))
    }
    v.addEventListener('seeked', done)
    v.addEventListener('error', fail)
    v.currentTime = t
  })
}

function abortError(): Error {
  return new DOMException('Face tracking cancelled', 'AbortError')
}

export async function analyzeFaces(media: Blob, duration: number, opts: AnalyzeOptions = {}): Promise<FaceTrack> {
  const fps = opts.fps ?? 3
  const det = await loadFaceDetector()
  if (opts.signal?.aborted) throw abortError()
  // A private object URL for the hidden analysis video, revoked when the pass ends.
  const url = createObjectUrl(media)
  const v = document.createElement('video')
  v.muted = true
  v.playsInline = true
  v.preload = 'auto'
  try {
    setMediaSource(v, url)
    return await trackFaces(v, det, duration, fps, opts)
  } finally {
    v.removeAttribute('src')
    v.load()
    URL.revokeObjectURL(url)
  }
}

async function trackFaces(
  v: HTMLVideoElement,
  det: Awaited<ReturnType<typeof loadFaceDetector>>,
  duration: number,
  fps: number,
  opts: AnalyzeOptions,
): Promise<FaceTrack> {
  await new Promise<void>((resolve, reject) => {
    if (v.readyState >= 1) return resolve()
    v.addEventListener('loadedmetadata', () => resolve(), { once: true })
    v.addEventListener('error', () => reject(new Error('Video could not be read for face tracking')), { once: true })
  })
  const vw = v.videoWidth
  const vh = v.videoHeight
  const scale = Math.min(1, 384 / Math.max(vw, vh))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(2, Math.round(vw * scale))
  canvas.height = Math.max(2, Math.round(vh * scale))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas 2D unavailable')
  const from = Math.max(0, opts.from ?? 0)
  const to = Math.min(duration || v.duration, opts.to ?? Infinity)
  const n = Math.max(2, Math.ceil((to - from) * fps) + 1)
  const samples: FaceSample[] = []
  let prev: { x: number; y: number } | null = null
  for (let i = 0; i < n; i++) {
    if (opts.signal?.aborted) throw abortError()
    const t = Math.min(to - 0.02, from + i / fps)
    await seekTo(v, Math.max(0, t))
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
    const face = pickFace(detectFaces(det, canvas, canvas.width, canvas.height), prev)
    if (face) prev = face
    samples.push(face ? { t, ...face } : { t, x: 0.5, y: 0.5, size: 0, score: 0 })
    opts.onProgress?.((i + 1) / n)
  }
  return smoothTrack(samples)
}
