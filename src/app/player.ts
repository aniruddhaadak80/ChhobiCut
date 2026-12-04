import type { TimeRange } from '../engine'
import { setUi, uiStore } from '../state/store'
import { skipRemoved } from '../timeline/edit'

/**
 * Drives the single preview <video>: play/pause/seek, publishes the playhead to the UI
 * store every animation frame and hops over removed ranges while playing.
 */
let video: HTMLVideoElement | null = null
let kept: TimeRange[] = []
let skipCuts = true
let raf = 0

/** Another transport (the multi-track preview) can take over play/pause and seeking. */
export interface Transport {
  toggle(): void
  play(): void
  pause(): void
  /** Seek to a main-video source time (transcript and caption clicks). */
  seekSource(t: number): void
  seekBy(delta: number): void
}
let transport: Transport | null = null
export function setTransport(t: Transport | null): void {
  transport = t
}

export function registerVideo(el: HTMLVideoElement | null): void {
  if (video === el) return
  cancelAnimationFrame(raf)
  video = el
  if (!el) return
  el.addEventListener('play', () => {
    setUi({ playing: true })
    loop()
  })
  el.addEventListener('pause', () => setUi({ playing: false }))
  el.addEventListener('ended', () => setUi({ playing: false }))
  el.addEventListener('seeked', () => setUi({ time: el.currentTime }))
}

export function getVideo(): HTMLVideoElement | null {
  return video
}

export function setKeptRanges(r: TimeRange[], skip: boolean): void {
  kept = r
  skipCuts = skip
}

function loop() {
  cancelAnimationFrame(raf)
  const tick = () => {
    if (!video) return
    let t = video.currentTime
    if (skipCuts && kept.length && !video.paused) {
      const next = skipRemoved(t, kept)
      if (next === null) {
        video.pause()
        t = kept[kept.length - 1].end
      } else if (next - t > 0.01) {
        video.currentTime = next
        t = next
      }
    }
    if (uiStore.get().time !== t) setUi({ time: t })
    if (!video.paused) raf = requestAnimationFrame(tick)
  }
  raf = requestAnimationFrame(tick)
}

export function play(): void {
  if (transport) return transport.play()
  if (!video) return
  if (skipCuts && kept.length) {
    const next = skipRemoved(video.currentTime, kept)
    if (next === null) video.currentTime = kept[0].start
    else video.currentTime = next
  } else if (video.ended) video.currentTime = 0
  void video.play().catch(() => undefined)
}

export function pause(): void {
  if (transport) return transport.pause()
  video?.pause()
}

export function togglePlay(): void {
  if (transport) return transport.toggle()
  if (!video) return
  if (video.paused) play()
  else pause()
}

export function seek(t: number): void {
  if (transport) return transport.seekSource(t)
  const d = video?.duration || 0
  const clamped = Math.max(0, Math.min(d || t, t))
  if (video) video.currentTime = clamped
  setUi({ time: clamped })
}

export function seekBy(delta: number): void {
  if (transport) return transport.seekBy(delta)
  seek((video?.currentTime ?? uiStore.get().time) + delta)
}
