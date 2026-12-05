import { useEffect, useMemo, useRef, useState } from 'react'
import { importTranscript } from '../../captions/parse'
import { LIMITS } from '../../security/limits'
import { fetchImportText } from '../../security/url'
import { getPreset } from '../../captions/presets'
import { DEFAULT_BRAND } from '../../captions/types'
import type { Word } from '../../engine'
import { useT } from '../../i18n'
import { cx } from '../../lib/cx'
import { buildPages, drawCaptions } from '../../render/captions'
import { DEFAULT_REFRAME, drawVideoFrame } from '../../render/frame'
import { drawBackdrop, reducedMotion, whenIdle } from '../backdrop'

const HERO_STYLES = ['hormozi', 'beast', 'highlight', 'neon', 'karaoke', 'storyteller'] as const
const BRAND = { ...DEFAULT_BRAND, safeZone: 'none' as const, scale: 1.25, positionY: 0.64 }
const W = 296
const H = 526
const STILL_AT = 4.3
const CLIP_SECONDS = 11
/** Backing-store scale: crisp on phones (DPR 2–3 shows it at ~300 CSS px) without 4× the pixels. */
const SCALE = 1.6

/**
 * The hero: the bundled sample clip playing in a phone frame with live animated captions
 * drawn by the production renderer. Everything is painted on one canvas (the video
 * element is never in the DOM), so it is not an LCP candidate and starts only once the
 * page is idle. Visitors can switch styles; otherwise it rotates every loop.
 */
export function HeroDemo() {
  const t = useT()
  const ref = useRef<HTMLCanvasElement>(null)
  const [words, setWords] = useState<Word[] | null>(null)
  const [styleIdx, setStyleIdx] = useState(0)
  const [picked, setPicked] = useState(false)
  const style = getPreset(HERO_STYLES[styleIdx])
  const pages = useMemo(() => (words ? buildPages(words, style, 'en') : []), [words, style])
  const live = useRef({ pages, style })
  useEffect(() => {
    live.current = { pages, style }
  }, [pages, style])
  const pickedRef = useRef(picked)
  useEffect(() => {
    pickedRef.current = picked
  }, [picked])

  useEffect(() => {
    const c = ref.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx) return
    const scratch = document.createElement('canvas')
    const still = reducedMotion()
    const base = import.meta.env.BASE_URL
    let video: HTMLVideoElement | null = null
    let raf = 0
    let visible = false
    let cancelled = false
    let armed = false
    const t0 = performance.now()
    // Until the clip is playing, captions run on their own clock over a soft backdrop.
    const synthetic = () => (still ? STILL_AT : ((performance.now() - t0) / 1000) % CLIP_SECONDS)
    let lastT = 0
    const rotateOnLoop = (time: number) => {
      if (time + 0.5 < lastT && !pickedRef.current) setStyleIdx((i) => (i + 1) % HERO_STYLES.length)
      lastT = time
    }

    const draw = () => {
      const v = video
      const ready = !!v && v.readyState >= 2 && (still || !v.paused)
      if (ready) drawVideoFrame(ctx, v, v.videoWidth, v.videoHeight, c.width, c.height, DEFAULT_REFRAME)
      else drawBackdrop(ctx, c.width, c.height, (performance.now() - t0) / 1000, 250, scratch)
      // A soft fade at the bottom so captions and the handle read on any frame.
      const g = ctx.createLinearGradient(0, c.height * 0.55, 0, c.height)
      g.addColorStop(0, 'rgba(0,0,0,0)')
      g.addColorStop(1, 'rgba(0,0,0,0.45)')
      ctx.fillStyle = g
      ctx.fillRect(0, c.height * 0.55, c.width, c.height * 0.45)
      const { pages: pg, style: st } = live.current
      const time = v && ready ? v.currentTime : synthetic()
      if (!still) rotateOnLoop(time)
      if (pg.length)
        drawCaptions(ctx, {
          pages: pg,
          time,
          style: st,
          brand: BRAND,
          width: c.width,
          height: c.height,
          language: 'en',
          settled: still,
        })
    }
    // ~30 fps is plenty for captions and halves main-thread time on phones.
    let lastDraw = 0
    const loop = (now: number) => {
      if (now - lastDraw >= 31) {
        lastDraw = now
        draw()
      }
      raf = visible && !still ? requestAnimationFrame(loop) : 0
    }
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(loop)
    }

    draw()
    c.addEventListener('oc-redraw', draw)
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting
      if (still) return
      if (visible) {
        if (video) void video.play().catch(() => undefined)
        if (armed) kick()
      } else video?.pause()
    })
    io.observe(c)
    const onVis = () => {
      if (!video || still) return
      if (document.hidden) video.pause()
      else if (visible) void video.play().catch(() => undefined)
    }
    document.addEventListener('visibilitychange', onVis)

    // The clip itself (~300 KB, plus decoder start-up) waits for the visitor's first
    // interaction or a few quiet seconds, so it never competes with page load.
    const startVideo = () => {
      window.removeEventListener('pointerdown', startVideo)
      window.removeEventListener('pointermove', startVideo)
      window.removeEventListener('keydown', startVideo)
      window.removeEventListener('scroll', startVideo)
      clearTimeout(timer)
      if (cancelled || video) return
      const v = document.createElement('video')
      v.muted = true
      v.defaultMuted = true
      v.playsInline = true
      v.loop = true
      v.preload = 'auto'
      v.crossOrigin = 'anonymous'
      v.src = `${base}sample/sample.mp4`
      video = v
      if (still) {
        v.addEventListener('loadeddata', () => (v.currentTime = STILL_AT), { once: true })
        v.addEventListener('seeked', () => draw())
      } else {
        // Pick up where the synthetic clock is, so the captions do not jump.
        v.addEventListener('loadedmetadata', () => (v.currentTime = synthetic()), { once: true })
        if (visible && !document.hidden) void v.play().catch(() => undefined)
        kick()
      }
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    void whenIdle().then(async () => {
      if (cancelled) return
      try {
        const json = await fetchImportText(`${base}sample/sample.json`, { maxBytes: LIMITS.transcriptJsonChars })
        if (cancelled) return
        setWords(importTranscript('sample.json', json, CLIP_SECONDS).words)
      } catch {
        /* captions stay off; the clip still plays */
      }
      if (cancelled) return
      armed = true
      if (visible) kick()
      const opts = { once: true, passive: true } as const
      window.addEventListener('pointerdown', startVideo, opts)
      window.addEventListener('pointermove', startVideo, opts)
      window.addEventListener('keydown', startVideo, opts)
      window.addEventListener('scroll', startVideo, opts)
      timer = setTimeout(startVideo, 9000)
    })

    return () => {
      cancelled = true
      clearTimeout(timer)
      window.removeEventListener('pointerdown', startVideo)
      window.removeEventListener('pointermove', startVideo)
      window.removeEventListener('keydown', startVideo)
      window.removeEventListener('scroll', startVideo)
      c.removeEventListener('oc-redraw', draw)
      io.disconnect()
      document.removeEventListener('visibilitychange', onVis)
      cancelAnimationFrame(raf)
      if (video) {
        video.pause()
        video.removeAttribute('src')
        video.load()
      }
    }
  }, [])

  // Paused or reduced-motion canvases still repaint when the style changes.
  useEffect(() => {
    const c = ref.current
    if (!c || !words) return
    const id = requestAnimationFrame(() => c.dispatchEvent(new Event('oc-redraw')))
    return () => cancelAnimationFrame(id)
  }, [words, styleIdx])

  return (
    <div className="flex flex-col items-center" data-testid="hero-demo">
      <div className="relative w-[268px] rotate-[2deg] rounded-[46px] bg-[#0b0b12] p-3 shadow-[0_50px_120px_-30px_rgba(236,72,153,0.45),0_0_0_1px_rgba(255,255,255,0.08)] transition-transform duration-500 hover:rotate-0 sm:w-[320px]">
        <div className="absolute left-1/2 top-5 z-10 h-6 w-24 -translate-x-1/2 rounded-full bg-black" />
        <div className="overflow-hidden rounded-[36px]">
          <canvas
            ref={ref}
            width={W * SCALE}
            height={H * SCALE}
            role="img"
            aria-label={t('hero.demoLabel')}
            className="block aspect-[296/526] h-auto w-full bg-[#14101f]"
          />
        </div>
        <div className="pointer-events-none absolute inset-x-7 bottom-7 flex items-center justify-between text-[10px] font-semibold uppercase tracking-widest text-white/80">
          <span>@you</span>
          <span>♥ 48.2K</span>
        </div>
        <div
          className="absolute -left-12 top-16 hidden rotate-[-8deg] animate-float rounded-2xl border border-line bg-surface/95 px-3 py-2 text-xs shadow-xl backdrop-blur sm:block"
          style={{ ['--r' as string]: '-8deg' }}
          aria-hidden
        >
          <div className="text-muted">{t('hero.styleLabel')}</div>
          <div key={style.id} className="animate-pop font-display text-base font-bold text-fg">
            {style.name}
          </div>
        </div>
        <div
          className="absolute -right-10 bottom-28 hidden animate-float rounded-2xl border border-line bg-surface/95 px-3 py-2 text-xs shadow-xl backdrop-blur [animation-delay:1.2s] sm:block"
          style={{ ['--r' as string]: '6deg' }}
          aria-hidden
        >
          <div className="flex items-center gap-1.5 font-medium text-cut">
            <span className="size-1.5 rounded-full bg-cut" /> {t('hero.silenceCut')}
          </div>
        </div>
      </div>
      <div role="radiogroup" aria-label={t('hero.tryStyles')} className="mt-7 flex max-w-[340px] flex-wrap justify-center gap-1.5" data-testid="hero-styles">
        {HERO_STYLES.map((id, i) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={i === styleIdx}
            data-testid={`hero-style-${id}`}
            onClick={() => {
              setPicked(true)
              setStyleIdx(i)
            }}
            className={cx(
              'rounded-full border px-3 py-1.5 text-xs font-medium transition-all duration-200 active:scale-95',
              i === styleIdx ? 'border-transparent bg-fg text-bg shadow-md' : 'border-line bg-surface/70 text-muted hover:border-line-strong hover:text-fg',
            )}
          >
            {getPreset(id).name}
          </button>
        ))}
      </div>
    </div>
  )
}
