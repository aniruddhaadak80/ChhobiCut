import { createObjectUrl, setMediaSource } from '../lib/object-url'
import { getThumb, loadStoredMedia, saveThumb } from '../state/persist'

const pending = new Map<string, Promise<string | null>>()
const urls = new Map<string, string>()

/** Grab one frame of a video blob as a small JPEG. */
export async function frameFromVideo(blob: Blob, width = 360): Promise<Blob | null> {
  if (typeof document === 'undefined') return null
  const url = createObjectUrl(blob)
  const v = document.createElement('video')
  v.muted = true
  v.playsInline = true
  v.preload = 'auto'
  setMediaSource(v, url)
  try {
    await new Promise<void>((resolve, reject) => {
      v.onloadedmetadata = () => resolve()
      v.onerror = () => reject(new Error('thumb: cannot load'))
      setTimeout(() => reject(new Error('thumb: timeout')), 8000)
    })
    const at = Math.min(Math.max(0.5, v.duration * 0.3), Math.max(0, v.duration - 0.1)) || 0
    await new Promise<void>((resolve, reject) => {
      v.onseeked = () => resolve()
      v.onerror = () => reject(new Error('thumb: cannot seek'))
      setTimeout(() => reject(new Error('thumb: timeout')), 8000)
      v.currentTime = at
    })
    // Seeked fires before the frame is always ready to paint; wait for it (or a beat).
    await new Promise<void>((r) => {
      const done = () => r()
      if ('requestVideoFrameCallback' in v) v.requestVideoFrameCallback(done)
      setTimeout(done, 250)
    })
    if (!v.videoWidth || !v.videoHeight) return null
    const c = document.createElement('canvas')
    c.width = width
    c.height = Math.round((width * v.videoHeight) / v.videoWidth)
    const ctx = c.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(v, 0, 0, c.width, c.height)
    return await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.72))
  } catch {
    return null
  } finally {
    v.removeAttribute('src')
    v.load()
    URL.revokeObjectURL(url)
  }
}

/**
 * Object URL of a project's thumbnail, generated from its stored video the first time
 * and cached in IndexedDB. Null when the video is gone or cannot be decoded.
 */
export function thumbnailUrl(id: string): Promise<string | null> {
  const cached = urls.get(id)
  if (cached) return Promise.resolve(cached)
  let p = pending.get(id)
  if (!p) {
    p = (async () => {
      let blob = await getThumb(id)
      if (!blob) {
        const media = await loadStoredMedia(id)
        if (!media) return null
        blob = await frameFromVideo(media)
        if (!blob) return null
        await saveThumb(id, blob)
      }
      const url = URL.createObjectURL(blob)
      urls.set(id, url)
      return url
    })().finally(() => pending.delete(id))
    pending.set(id, p)
  }
  return p
}

export function forgetThumbnail(id: string): void {
  const u = urls.get(id)
  if (u) URL.revokeObjectURL(u)
  urls.delete(id)
}

/** "Name (copy)", "Name (copy 2)", … that is not taken yet. */
export function copyName(name: string, taken: readonly string[], word: string): string {
  const base = name.replace(new RegExp(`\\s*\\(${word}(?: \\d+)?\\)$`), '')
  let n = 1
  let candidate = `${base} (${word})`
  while (taken.includes(candidate)) candidate = `${base} (${word} ${++n})`
  return candidate
}
