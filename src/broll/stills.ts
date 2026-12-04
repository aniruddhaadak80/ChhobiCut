import type { BrollKind } from './types'

/** Decoded image or animated GIF: one bitmap per frame with its start time. */
export interface DecodedStill {
  frames: { bitmap: ImageBitmap; start: number }[]
  /** Loop length in seconds (0 for a still). */
  total: number
  width: number
  height: number
}

const MAX_GIF_FRAMES = 300

interface ImageDecoderLike {
  tracks: { ready: Promise<void>; selectedTrack: { frameCount: number } | null }
  decode(o: { frameIndex: number }): Promise<{ image: VideoFrame }>
  close(): void
}
type ImageDecoderCtor = new (init: { data: ArrayBuffer | ReadableStream; type: string }) => ImageDecoderLike

/**
 * Decode an image or GIF to bitmaps. Uses WebCodecs ImageDecoder for animated GIFs (all frames)
 * and falls back to the first frame. Works on the main thread and in the export worker alike, so
 * the preview and the export show the very same pixels.
 */
export async function decodeStill(blob: Blob, kind: BrollKind): Promise<DecodedStill> {
  const Decoder = (globalThis as { ImageDecoder?: ImageDecoderCtor }).ImageDecoder
  if (kind === 'gif' && Decoder) {
    let dec: ImageDecoderLike | null = null
    try {
      dec = new Decoder({ data: await blob.arrayBuffer(), type: 'image/gif' })
      await dec.tracks.ready
      const count = Math.min(MAX_GIF_FRAMES, dec.tracks.selectedTrack?.frameCount ?? 1)
      const frames: DecodedStill['frames'] = []
      let t = 0
      for (let i = 0; i < count; i++) {
        const { image } = await dec.decode({ frameIndex: i })
        // GIF frames with no delay play at ~10 fps in browsers.
        const dur = image.duration && image.duration > 10_000 ? image.duration / 1e6 : 0.1
        const bitmap = await createImageBitmap(image)
        image.close()
        frames.push({ bitmap, start: t })
        t += dur
      }
      if (frames.length) return { frames, total: frames.length > 1 ? t : 0, width: frames[0].bitmap.width, height: frames[0].bitmap.height }
    } catch {
      /* fall through to a static first frame */
    } finally {
      dec?.close()
    }
  }
  const bitmap = await createImageBitmap(blob)
  return { frames: [{ bitmap, start: 0 }], total: 0, width: bitmap.width, height: bitmap.height }
}

/** The bitmap shown `local` seconds into the clip (GIFs loop). */
export function stillFrameAt(s: DecodedStill, local: number): ImageBitmap {
  if (s.frames.length === 1 || s.total <= 0) return s.frames[0].bitmap
  const t = ((local % s.total) + s.total) % s.total
  let lo = 0
  let hi = s.frames.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (s.frames[mid].start <= t + 1e-6) lo = mid
    else hi = mid - 1
  }
  return s.frames[lo].bitmap
}

export function disposeStill(s: DecodedStill): void {
  for (const f of s.frames) f.bitmap.close()
}
