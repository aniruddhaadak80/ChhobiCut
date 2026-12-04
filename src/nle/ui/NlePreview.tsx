import { useEffect, useMemo, useRef, useState } from 'react'
import { setTransport } from '../../app/player'
import { getAssetBlob } from '../../broll/assets'
import { PreviewBroll } from '../../broll/preview-frames'
import { decodeStill, disposeStill, stillFrameAt, type DecodedStill } from '../../broll/stills'
import { editedToSourceTime, sourceToEditedTime } from '../../engine/cutlist'
import { buildPlan, DEFAULT_EXPORT } from '../../export/index'
import { drawCaptionLayers, drawMainVideo, type RenderPlan } from '../../export/render-plan'
import { useT } from '../../i18n'
import { createObjectUrl, setMediaSource } from '../../lib/object-url'
import { outputSize } from '../../render/frame'
import { getMedia } from '../../state/media'
import { getProject, setUi, useProject } from '../../state/store'
import { composeSequence, type Ctx2D, type FrameImage, type LayerPainter } from '../compose'
import { evaluateAudio, evaluateVisual, layersOf, topMainLayer, type LayerState } from '../evaluate'
import { editedToSequenceTime, sequenceDuration, type NleEnv } from '../model'
import type { MediaRef, Sequence } from '../schema'
import { nleUi, setNleUi, useActiveSequence, useNleEnv, useTimeline } from '../state'

const PREVIEW_SHORT = 720

interface Pooled {
  el: HTMLVideoElement | HTMLAudioElement
  url: string | null
}

/**
 * Plays a multi-track sequence: hidden <video>/<audio> elements follow the sequence clock and
 * every animation frame is composed on the canvas by the exporter's compositor.
 */
class PreviewSources implements LayerPainter {
  private pool = new Map<string, Pooled>()
  private stills = new Map<string, DecodedStill | 'loading' | 'failed'>()
  readonly broll = new PreviewBroll(getAssetBlob)
  plan: RenderPlan | null = null
  bin: readonly MediaRef[] = []

  private element(key: string, kind: 'video' | 'audio', blob: Blob | undefined, mainUrl: string | null): HTMLMediaElement | null {
    const have = this.pool.get(key)
    if (have) return have.el
    if (!blob && !mainUrl) return null
    const el = document.createElement(kind)
    el.preload = 'auto'
    if (el instanceof HTMLVideoElement) {
      el.muted = true
      el.playsInline = true
    }
    let url: string | null = null
    if (blob) {
      url = createObjectUrl(blob)
      setMediaSource(el, url)
    } else if (mainUrl) setMediaSource(el, mainUrl)
    this.pool.set(key, { el, url })
    return el
  }

  private sync(el: HTMLMediaElement, target: number, playing: boolean, rate: number): void {
    if (!(el.readyState >= 1)) return
    if (playing) {
      if (el.playbackRate !== rate) el.playbackRate = rate
      if (el.paused) void el.play().catch(() => undefined)
      if (Math.abs(el.currentTime - target) > 0.25) el.currentTime = target
    } else {
      if (!el.paused) el.pause()
      if (Math.abs(el.currentTime - target) > 0.02 && !el.seeking) el.currentTime = target
    }
  }

  mainSource(l: LayerState): number {
    return this.plan ? editedToSourceTime(l.source, this.plan.kept) : l.source
  }

  /** Keep every element in step with the clock; pause the ones not in use. */
  update(seq: Sequence, t: number, env: NleEnv, playing: boolean): void {
    const used = new Set<string>()
    const mainUrl = getMedia()?.url ?? null
    for (const l of layersOf(evaluateVisual(seq, t, this.bin, env))) {
      const src = l.clip.source
      if (src.type === 'main') {
        const el = this.element(`v:${l.clip.id}`, 'video', undefined, mainUrl)
        if (el) {
          used.add(`v:${l.clip.id}`)
          this.sync(el, this.mainSource(l), playing, l.clip.speed ?? 1)
        }
        if (this.plan?.broll) this.broll.sync(this.plan.broll, this.mainSource(l), this.plan.kept, playing)
      } else if (src.type === 'media') {
        const m = this.bin.find((x) => x.id === src.mediaId)
        if (m?.kind === 'video') {
          const el = this.element(`v:${l.clip.id}`, 'video', getAssetBlob(m.id), null)
          if (el) {
            used.add(`v:${l.clip.id}`)
            this.sync(el, l.source, playing, l.clip.speed ?? 1)
          }
        } else if (m?.kind === 'image') this.loadStill(m)
      }
    }
    for (const a of evaluateAudio(seq, t, this.bin, env)) {
      const src = a.clip.source
      const key = `a:${a.clip.id}`
      const el =
        src.type === 'main'
          ? this.element(key, 'audio', undefined, mainUrl)
          : src.type === 'media'
            ? this.element(key, 'audio', getAssetBlob(src.mediaId), null)
            : null
      if (!el) continue
      used.add(key)
      el.volume = Math.max(0, Math.min(1, a.gain))
      const target = src.type === 'main' && this.plan ? editedToSourceTime(a.source, this.plan.kept) : a.source
      this.sync(el, target, playing, a.clip.speed ?? 1)
    }
    for (const [k, p] of this.pool) if (!used.has(k) && !p.el.paused) p.el.pause()
  }

  private loadStill(m: MediaRef): void {
    if (this.stills.has(m.id)) return
    const blob = getAssetBlob(m.id)
    if (!blob) return
    this.stills.set(m.id, 'loading')
    decodeStill(blob, m.mime === 'image/gif' ? 'gif' : 'image')
      .then((s) => this.stills.set(m.id, s))
      .catch(() => this.stills.set(m.id, 'failed'))
  }

  main(ctx: Ctx2D, l: LayerState): void {
    if (!this.plan) return
    const el = this.pool.get(`v:${l.clip.id}`)?.el as HTMLVideoElement | undefined
    const ready = el && el.readyState >= 2
    drawMainVideo(ctx, this.plan, ready ? el : null, ready ? el.videoWidth : 0, ready ? el.videoHeight : 0, this.mainSource(l), this.broll)
  }

  media(l: LayerState): FrameImage | null {
    return this.frame(l)
  }

  private frame(l: LayerState): FrameImage | null {
    const src = l.clip.source
    if (src.type !== 'media') return null
    const m = this.bin.find((x) => x.id === src.mediaId)
    if (!m) return null
    if (m.kind === 'image') {
      const s = this.stills.get(m.id)
      return s && typeof s === 'object' ? { image: stillFrameAt(s, Math.max(0, l.local)), width: s.width, height: s.height } : null
    }
    const el = this.pool.get(`v:${l.clip.id}`)?.el as HTMLVideoElement | undefined
    return el && el.readyState >= 2 ? { image: el, width: el.videoWidth, height: el.videoHeight } : null
  }

  pauseAll(): void {
    for (const p of this.pool.values()) if (!p.el.paused) p.el.pause()
  }

  dispose(): void {
    for (const p of this.pool.values()) {
      p.el.pause()
      p.el.removeAttribute('src')
      p.el.load()
      if (p.url) URL.revokeObjectURL(p.url)
    }
    this.pool.clear()
    for (const s of this.stills.values()) if (typeof s === 'object') disposeStill(s)
    this.stills.clear()
    this.broll.dispose()
  }
}

export function NlePreview() {
  const t = useT()
  const seq = useActiveSequence()
  const tl = useTimeline()
  const env = useNleEnv()
  const project = useProject((p) => p)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const sources = useRef<PreviewSources | null>(null)
  const aspect = seq.aspect ?? project.reframe.aspect
  const media = project.media
  const out = media ? outputSize(aspect, media.width, media.height, PREVIEW_SHORT) : { width: 720, height: 1280 }
  const ratio = out.width / out.height
  const [box, setBox] = useState({ w: 360, h: 640 })
  const duration = useMemo(() => sequenceDuration(seq, env), [seq, env])
  const plan = useMemo(() => {
    try {
      return buildPlan(project, { ...DEFAULT_EXPORT, resolution: PREVIEW_SHORT, aspect })
    } catch {
      return null
    }
  }, [project, aspect])

  // Live state for the render loop.
  const live = useRef({ seq, env, duration, tl })
  useEffect(() => {
    live.current = { seq, env, duration, tl }
    if (sources.current) {
      sources.current.plan = plan
      sources.current.bin = tl.media
    }
  }, [seq, env, duration, tl, plan])

  useEffect(() => {
    const s = new PreviewSources()
    sources.current = s
    s.plan = plan
    s.bin = tl.media
    const clamp = (x: number) => Math.max(0, Math.min(live.current.duration, x))
    setTransport({
      toggle: () => setNleUi({ playing: !nleUi.get().playing && live.current.duration > 0, time: nleUi.get().time >= live.current.duration - 0.01 ? 0 : nleUi.get().time }),
      play: () => setNleUi({ playing: live.current.duration > 0 }),
      pause: () => setNleUi({ playing: false }),
      seekBy: (d) => setNleUi({ time: clamp(nleUi.get().time + d) }),
      seekSource: (src) => {
        const p = getProject()
        const kept = s.plan?.kept ?? []
        const e = p ? (sourceToEditedTime(src, kept) ?? src) : src
        const at = editedToSequenceTime(live.current.seq, e, live.current.env)
        if (at !== null) setNleUi({ time: clamp(at) })
        setUi({ time: src })
      },
    })
    return () => {
      setTransport(null)
      setNleUi({ playing: false })
      s.dispose()
      sources.current = null
    }
    // Sources are created once per mount; plan/media updates flow in through the effect above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Fit the frame inside the available area.
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect
      const w = Math.min(width, height * ratio)
      setBox({ w: Math.max(80, Math.floor(w)), h: Math.max(80, Math.floor(w / ratio)) })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [ratio])

  // Clock + render loop.
  useEffect(() => {
    let raf = 0
    let last = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      const s = sources.current
      const c = canvasRef.current
      const ui = nleUi.get()
      const { seq, env, duration } = live.current
      let time = ui.time
      if (ui.playing) {
        time += dt
        if (time >= duration) {
          time = duration
          setNleUi({ playing: false, time })
        } else setNleUi({ time })
      }
      if (s && c && s.plan) {
        if (c.width !== s.plan.width || c.height !== s.plan.height) {
          c.width = s.plan.width
          c.height = s.plan.height
        }
        const ctx = c.getContext('2d')
        if (ctx) {
          s.update(seq, time, env, ui.playing)
          const items = evaluateVisual(seq, time, s.bin, env)
          composeSequence(ctx, { width: c.width, height: c.height, background: seq.background, items, painter: s })
          if (s.plan.captions) {
            const main = topMainLayer(items)
            const src = main ? s.mainSource(main) : null
            drawCaptionLayers(ctx, s.plan, src, duration > 0 ? time / duration : 0)
            // Keep the transcript highlight on the word being shown.
            if (src !== null && ui.playing) setUi({ time: src })
          }
        }
      } else if (!ui.playing) s?.pauseAll()
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])

  return (
    <div ref={wrapRef} className="relative flex min-h-0 flex-1 items-center justify-center">
      <canvas
        ref={canvasRef}
        data-testid="nle-preview-canvas"
        role="img"
        aria-label={t('nle.preview')}
        width={out.width}
        height={out.height}
        style={{ width: box.w, height: box.h }}
        className="rounded-2xl bg-black shadow-2xl ring-1 ring-line"
      />
    </div>
  )
}
