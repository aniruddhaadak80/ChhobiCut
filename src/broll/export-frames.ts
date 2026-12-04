import { ALL_FORMATS, BlobSource, Input, VideoSampleSink, type VideoSample } from 'mediabunny'
import type { TimeRange } from '../engine/types'
import { createFrameSource } from '../export/sources'
import { activeBroll, type BrollFrame, type BrollFrameSource } from './render'
import { decodeStill, disposeStill, stillFrameAt, type DecodedStill } from './stills'
import { clipClock, mediaLocal } from './timing'
import type { Broll, BrollAsset, BrollClip } from './types'

/** Sequential reader for one B-roll video clip: frames at monotonic local times, looping. */
interface ClipReader {
  seek(local: number): Promise<void>
  current(): BrollFrame | null
  dispose(): void
}

const MAX_SIDE = 1920

async function createDecodedReader(blob: Blob): Promise<ClipReader | null> {
  if (typeof VideoDecoder === 'undefined' || typeof OffscreenCanvas === 'undefined') return null
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track || !(await track.canDecode())) {
      input.dispose()
      return null
    }
    const first = await track.getFirstTimestamp()
    const duration = Math.max(0.04, (await track.computeDuration()) - first)
    const dw = await track.getDisplayWidth()
    const dh = await track.getDisplayHeight()
    const k = Math.min(1, MAX_SIDE / Math.max(dw, dh))
    const canvas = new OffscreenCanvas(Math.max(2, Math.round(dw * k)), Math.max(2, Math.round(dh * k)))
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw new Error('2D canvas unavailable')
    const sink = new VideoSampleSink(track)
    let iter: AsyncGenerator<VideoSample, void, unknown> | null = null
    let next: IteratorResult<VideoSample, void> | null = null
    let lastT = -1
    let have = false
    const reset = async (t: number) => {
      if (next && !next.done) next.value.close()
      await iter?.return(undefined)
      iter = sink.samples(first + t)
      next = await iter.next()
    }
    return {
      async seek(local) {
        const t = local % duration
        if (!iter || t < lastT - 1e-6 || t - lastT > 1.5) await reset(t)
        lastT = t
        const target = first + t + 1e-6
        let held: VideoSample | null = null
        // The frame shown at t is the last sample starting at or before t.
        while (next && !next.done && (next.value.timestamp <= target || (!have && !held))) {
          held?.close()
          held = next.value
          next = await iter!.next()
        }
        if (held) {
          held.drawWithFit(ctx, { fit: 'fill' })
          held.close()
          have = true
        }
      },
      current: () => (have ? { image: canvas, width: canvas.width, height: canvas.height } : null),
      dispose() {
        if (next && !next.done) next.value.close()
        void iter?.return(undefined)
        input.dispose()
      },
    }
  } catch {
    input.dispose()
    return null
  }
}

async function createElementReader(blob: Blob): Promise<ClipReader> {
  const src = await createFrameSource(blob)
  const duration = Math.max(0.04, src.video.duration || 0.04)
  return {
    seek: (local) => src.seek(local % duration),
    current: () => ({ image: src.video, width: src.width, height: src.height }),
    dispose: () => src.dispose(),
  }
}

export interface ExportBroll extends BrollFrameSource {
  /** Make the frames for source time `t` ready (decodes video clips up to their local time). */
  prepare(t: number): Promise<void>
  dispose(): void
}

/**
 * B-roll frames for the export render loop. Images and GIFs are decoded up front with the same
 * code as the preview; video clips are decoded sequentially with WebCodecs (the `<video>`
 * fallback only exists on the main thread).
 */
export async function createExportBroll(broll: Broll | undefined, kept: readonly TimeRange[], blobs: Record<string, Blob> | undefined): Promise<ExportBroll | null> {
  if (!broll || !blobs || !broll.clips.some((c) => c.assetId && blobs[c.assetId])) return null
  const stills = new Map<string, DecodedStill>()
  const readers = new Map<string, ClipReader | null>()
  const used = new Set(broll.clips.map((c) => c.assetId).filter((x): x is string => !!x))
  for (const a of broll.assets) {
    if (!used.has(a.id) || a.kind === 'video' || !blobs[a.id]) continue
    try {
      stills.set(a.id, await decodeStill(blobs[a.id], a.kind))
    } catch (e) {
      console.warn('[broll] could not decode', a.name, (e as Error).message)
    }
  }
  const reader = async (clip: BrollClip, asset: BrollAsset): Promise<ClipReader | null> => {
    if (readers.has(clip.id)) return readers.get(clip.id) ?? null
    const blob = blobs[asset.id]
    let r: ClipReader | null = null
    if (blob) {
      r = await createDecodedReader(blob)
      if (!r && typeof document !== 'undefined') r = await createElementReader(blob).catch(() => null)
    }
    readers.set(clip.id, r)
    return r
  }
  return {
    async prepare(t) {
      for (const { clip, asset } of activeBroll(broll, t)) {
        if (asset.kind !== 'video') continue
        const r = await reader(clip, asset)
        if (r) await r.seek(mediaLocal(clip, clipClock(clip, t, kept).local))
      }
    },
    frame(clip, asset, local) {
      if (asset.kind === 'video') return readers.get(clip.id)?.current() ?? null
      const s = stills.get(asset.id)
      return s ? { image: stillFrameAt(s, local), width: s.width, height: s.height } : null
    },
    dispose() {
      stills.forEach(disposeStill)
      readers.forEach((r) => r?.dispose())
    },
  }
}
