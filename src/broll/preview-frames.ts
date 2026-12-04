import type { BrollFrame, BrollFrameSource } from './render'
import { createObjectUrl, setMediaSource } from '../lib/object-url'
import { activeBroll } from './render'
import { decodeStill, disposeStill, stillFrameAt, type DecodedStill } from './stills'
import { clipClock, mediaLocal } from './timing'
import type { Broll, BrollAsset } from './types'
import type { TimeRange } from '../engine/types'

/**
 * B-roll frames for the live preview. Images and GIFs go through the exporter's decoder (same
 * bitmaps, same GIF timing); video clips play in hidden, muted `<video>` elements kept in step
 * with the playhead.
 */
export class PreviewBroll implements BrollFrameSource {
  private stills = new Map<string, DecodedStill | 'loading' | 'failed'>()
  private videos = new Map<string, { el: HTMLVideoElement; url: string }>()
  constructor(private blobFor: (id: string) => Blob | undefined) {}

  /** Start loading media and keep video elements in sync; call once per drawn frame. */
  sync(broll: Broll, t: number, kept: readonly TimeRange[], playing: boolean): void {
    const active = new Set<string>()
    for (const { clip, asset } of activeBroll(broll, t)) {
      if (asset.kind !== 'video') {
        this.loadStill(asset)
        continue
      }
      const v = this.video(asset)
      if (!v) continue
      active.add(asset.id)
      const dur = v.duration || 0
      const local = mediaLocal(clip, clipClock(clip, t, kept).local)
      const target = dur > 0 ? local % dur : local
      if (playing) {
        if (v.paused) void v.play().catch(() => undefined)
        if (Math.abs(v.currentTime - target) > 0.3) v.currentTime = target
      } else {
        if (!v.paused) v.pause()
        if (Math.abs(v.currentTime - target) > 0.02 && !v.seeking) v.currentTime = target
      }
    }
    for (const [id, { el }] of this.videos) if (!active.has(id) && !el.paused) el.pause()
  }

  private loadStill(asset: BrollAsset): void {
    if (this.stills.has(asset.id)) return
    const blob = this.blobFor(asset.id)
    if (!blob) return
    this.stills.set(asset.id, 'loading')
    decodeStill(blob, asset.kind)
      .then((s) => this.stills.set(asset.id, s))
      .catch(() => this.stills.set(asset.id, 'failed'))
  }

  private video(asset: BrollAsset): HTMLVideoElement | null {
    const have = this.videos.get(asset.id)
    if (have) return have.el
    const blob = this.blobFor(asset.id)
    if (!blob) return null
    const el = document.createElement('video')
    el.muted = true
    el.playsInline = true
    el.preload = 'auto'
    el.loop = true
    const url = createObjectUrl(blob)
    setMediaSource(el, url)
    this.videos.set(asset.id, { el, url })
    return el
  }

  frame(_clip: unknown, asset: BrollAsset, local: number): BrollFrame | null {
    if (asset.kind === 'video') {
      const v = this.videos.get(asset.id)?.el
      return v && v.readyState >= 2 ? { image: v, width: v.videoWidth, height: v.videoHeight } : null
    }
    const s = this.stills.get(asset.id)
    return s && typeof s === 'object' ? { image: stillFrameAt(s, local), width: s.width, height: s.height } : null
  }

  /** Forget media that is no longer used (or was replaced). */
  prune(keep: ReadonlySet<string>): void {
    for (const [id, s] of this.stills) {
      if (keep.has(id) && this.blobFor(id)) continue
      if (typeof s === 'object') disposeStill(s)
      this.stills.delete(id)
    }
    for (const [id, v] of this.videos) {
      if (keep.has(id) && this.blobFor(id)) continue
      v.el.pause()
      v.el.removeAttribute('src')
      v.el.load()
      URL.revokeObjectURL(v.url)
      this.videos.delete(id)
    }
  }

  dispose(): void {
    this.prune(new Set())
  }
}
