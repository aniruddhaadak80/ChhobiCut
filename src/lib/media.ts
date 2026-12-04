import type { MediaInfo } from '../state/project'
import { createObjectUrl, setMediaSource } from './object-url'

/** Read width/height/duration via a detached <video>. */
export function probeVideo(blob: Blob, name: string): Promise<MediaInfo> {
  return new Promise((resolve, reject) => {
    const url = createObjectUrl(blob)
    const v = document.createElement('video')
    v.preload = 'metadata'
    v.muted = true
    const done = () => URL.revokeObjectURL(url)
    v.onloadedmetadata = () => {
      const fix = () => {
        resolve({
          name,
          type: blob.type || 'video/mp4',
          size: blob.size,
          width: v.videoWidth,
          height: v.videoHeight,
          duration: v.duration,
        })
        done()
      }
      // Some webm files report Infinity until seeked to the end.
      if (!Number.isFinite(v.duration)) {
        v.currentTime = 1e9
        v.ontimeupdate = () => {
          v.ontimeupdate = null
          fix()
        }
      } else fix()
    }
    v.onerror = () => {
      done()
      reject(new Error('This file could not be read as video. Try MP4 (H.264) or WebM.'))
    }
    setMediaSource(v, url)
  })
}

/** Min/max peaks for a waveform with `buckets` columns. */
export function computePeaks(samples: Float32Array, buckets = 2000): Float32Array {
  const out = new Float32Array(buckets * 2)
  const per = Math.max(1, Math.floor(samples.length / buckets))
  for (let b = 0; b < buckets; b++) {
    let min = 0
    let max = 0
    const start = b * per
    const end = Math.min(samples.length, start + per)
    for (let i = start; i < end; i++) {
      const v = samples[i]
      if (v < min) min = v
      if (v > max) max = v
    }
    out[b * 2] = min
    out[b * 2 + 1] = max
  }
  return out
}

export function formatTime(sec: number, withMs = false): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  const base = `${m}:${String(s).padStart(2, '0')}`
  return withMs ? `${base}.${String(Math.floor((sec % 1) * 10))}` : base
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(2)} GB`
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export function safeFileName(name: string): string {
  return name.replace(/[^\p{L}\p{N}._ -]+/gu, '').trim().replace(/\s+/g, '-') || 'chhobicut'
}
