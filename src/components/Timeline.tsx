import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { ZoomIn, ZoomOut } from 'lucide-react'
import { useEdit } from '../app/useEdit'
import { useTheme } from '../app/theme'
import { seek } from '../app/player'
import { formatTime } from '../lib/media'
import { uiStore, useProject } from '../state/store'
import { usePeaks } from './useMedia'
import { IconButton } from './ui'
import { useT } from '../i18n'
import { cx } from '../lib/cx'
import { setUi, useUi } from '../state/store'
import { moveClip, removeClip } from '../broll/actions'
import { resolveBroll, type BrollAsset, type BrollClip } from '../broll/types'
import { DropHint, ShotMarkers } from '../vision/ui/TimelineVision'
import { useMomentDrop } from '../vision/ui/useMomentDrop'

const HEIGHT = 112
/** B-roll lane under the caption blocks (only shown when the project has B-roll). */
const LANE = 30

/** Waveform + caption pages + cut regions, with a scrubbable playhead. */
export function Timeline() {
  const t = useT()
  const duration = useProject((p) => p.media?.duration ?? 0)
  const peaks = usePeaks()
  const edit = useEdit()
  const scrollRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const headRef = useRef<HTMLDivElement>(null)
  const sliderRef = useRef<HTMLDivElement>(null)
  const [viewW, setViewW] = useState(800)
  const [zoom, setZoom] = useState(1)
  const theme = useTheme()
  const broll = resolveBroll(useProject((p) => p.broll))
  const lane = broll.clips.length ? LANE : 0

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setViewW(Math.floor(e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const innerW = Math.min(14000, Math.max(viewW, Math.floor(viewW * zoom)))
  const pps = duration > 0 ? innerW / duration : 1

  // Static layers.
  useEffect(() => {
    const c = canvasRef.current
    if (!c) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    c.width = innerW * dpr
    c.height = HEIGHT * dpr
    const ctx = c.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, innerW, HEIGHT)
    const dark = theme === 'dark'
    const fg = dark ? 'rgba(255,255,255,' : 'rgba(20,20,28,'

    // ticks
    ctx.fillStyle = `${fg}0.35)`
    ctx.font = '10px "Geist Mono Variable", monospace'
    const step = pickStep(pps)
    for (let s = 0; s <= duration; s += step) {
      const x = s * pps
      ctx.fillRect(x, 0, 1, 6)
      ctx.fillText(formatTime(s), x + 3, 10)
    }

    // waveform
    const wTop = 18
    const wH = 52
    const mid = wTop + wH / 2
    if (peaks && peaks.length) {
      const buckets = peaks.length / 2
      ctx.fillStyle = `${fg}0.45)`
      for (let x = 0; x < innerW; x += 2) {
        const b = Math.min(buckets - 1, Math.floor((x / innerW) * buckets))
        const amp = Math.max(Math.abs(peaks[b * 2]), Math.abs(peaks[b * 2 + 1]))
        const h = Math.max(1, Math.min(1, amp * 1.6) * wH)
        ctx.fillRect(x, mid - h / 2, 1.4, h)
      }
    } else {
      ctx.fillStyle = `${fg}0.12)`
      ctx.fillRect(0, mid, innerW, 1)
    }

    // caption pages
    const pTop = 76
    ctx.font = '600 11px "Geist Variable", sans-serif'
    for (const pg of edit.pages) {
      const x = pg.start * pps
      const w = Math.max(2, (pg.end - pg.start) * pps - 2)
      ctx.fillStyle = 'rgba(250,204,21,0.18)'
      roundRect(ctx, x, pTop, w, 26, 7)
      ctx.fill()
      ctx.fillStyle = 'rgba(250,204,21,0.9)'
      ctx.fillRect(x, pTop + 4, 2, 18)
      if (w > 24) {
        ctx.save()
        ctx.beginPath()
        ctx.rect(x + 6, pTop, w - 10, 26)
        ctx.clip()
        ctx.fillStyle = dark ? '#fde68a' : '#713f12'
        ctx.fillText(pg.text, x + 7, pTop + 17)
        ctx.restore()
      }
    }

    // removed ranges
    for (const r of edit.removed) {
      const x = r.start * pps
      const w = Math.max(1, (r.end - r.start) * pps)
      ctx.fillStyle = 'rgba(244,63,94,0.16)'
      ctx.fillRect(x, 14, w, HEIGHT - 14)
      ctx.save()
      ctx.beginPath()
      ctx.rect(x, 14, w, HEIGHT - 14)
      ctx.clip()
      ctx.strokeStyle = 'rgba(244,63,94,0.45)'
      ctx.lineWidth = 1
      for (let k = -HEIGHT; k < w; k += 7) {
        ctx.beginPath()
        ctx.moveTo(x + k, HEIGHT)
        ctx.lineTo(x + k + HEIGHT, 14)
        ctx.stroke()
      }
      ctx.restore()
    }
  }, [innerW, pps, duration, peaks, edit, theme])

  // Playhead follows the UI store without re-rendering.
  useEffect(() => {
    const update = () => {
      const { time, playing } = uiStore.get()
      const x = time * pps
      if (headRef.current) headRef.current.style.transform = `translateX(${x}px)`
      // Keep the slider's value live for assistive tech without re-rendering the timeline.
      const sl = sliderRef.current
      if (sl) {
        const now = String(Math.round(time * 10) / 10)
        if (sl.getAttribute('aria-valuenow') !== now) {
          sl.setAttribute('aria-valuenow', now)
          sl.setAttribute('aria-valuetext', `${formatTime(time)} / ${formatTime(duration)}`)
        }
      }
      const sc = scrollRef.current
      if (sc && playing && (x < sc.scrollLeft || x > sc.scrollLeft + sc.clientWidth - 40)) sc.scrollLeft = x - 40
    }
    update()
    return uiStore.subscribe(update)
  }, [pps, duration])

  const scrubbing = useRef(false)
  const drop = useMomentDrop((clientX, el) => Math.max(0, Math.min(duration, (clientX - el.getBoundingClientRect().left) / pps)))

  const toTime = (e: RPointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    return Math.max(0, Math.min(duration, (e.clientX - r.left) / pps))
  }

  // Touch: one finger pans (native scroll), a tap seeks, two fingers pinch-zoom.
  const touches = useRef(new Map<number, { x: number; y: number; x0: number; y0: number }>())
  const pinch = useRef<{ dist: number; zoom: number } | null>(null)
  const zoomRef = useRef(zoom)
  useEffect(() => {
    zoomRef.current = zoom
  }, [zoom])
  const touchDistance = () => {
    const [a, b] = [...touches.current.values()]
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
  }
  const onTouchDown = (e: RPointerEvent<HTMLDivElement>) => {
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY })
    if (touches.current.size === 2) pinch.current = { dist: touchDistance(), zoom: zoomRef.current }
  }
  const onTouchMove = (e: RPointerEvent<HTMLDivElement>) => {
    const p = touches.current.get(e.pointerId)
    if (!p) return
    p.x = e.clientX
    p.y = e.clientY
    if (pinch.current && touches.current.size === 2) {
      const d = touchDistance()
      if (pinch.current.dist > 0 && d > 0) setZoom(Math.max(1, Math.min(40, pinch.current.zoom * (d / pinch.current.dist))))
    }
  }
  const onTouchUp = (e: RPointerEvent<HTMLDivElement>) => {
    const p = touches.current.get(e.pointerId)
    touches.current.delete(e.pointerId)
    const wasPinch = pinch.current != null
    if (touches.current.size < 2) pinch.current = null
    if (p && !wasPinch && e.type === 'pointerup' && Math.hypot(p.x - p.x0, p.y - p.y0) < 8) seek(toTime(e))
  }

  return (
    <div className="flex border-t border-line bg-surface/60">
      <div ref={scrollRef} className="oc-scroll min-w-0 flex-1 overflow-x-auto overflow-y-hidden px-0">
        <div
          className="relative cursor-text"
          ref={sliderRef}
          role="slider"
          aria-label={t('editor.timeline')}
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(uiStore.get().time * 10) / 10}
          aria-valuetext={`${formatTime(uiStore.get().time)} / ${formatTime(duration)}`}
          tabIndex={0}
          data-testid="timeline"
          {...drop.handlers}
          onPointerDown={(e) => {
            if (e.pointerType === 'touch') return onTouchDown(e)
            scrubbing.current = true
            e.currentTarget.setPointerCapture(e.pointerId)
            seek(toTime(e))
          }}
          onPointerMove={(e) => {
            if (e.pointerType === 'touch') return onTouchMove(e)
            if (scrubbing.current) seek(toTime(e))
          }}
          onPointerUp={(e) => {
            if (e.pointerType === 'touch') return onTouchUp(e)
            scrubbing.current = false
          }}
          onPointerCancel={(e) => {
            if (e.pointerType === 'touch') return onTouchUp(e)
            scrubbing.current = false
          }}
          style={{ width: innerW, height: HEIGHT + lane, touchAction: 'pan-x' }}
        >
          <canvas ref={canvasRef} className="absolute inset-0" style={{ width: innerW, height: HEIGHT }} />
          <ShotMarkers pps={pps} height={HEIGHT} />
          <DropHint show={drop.over} />
          {lane > 0 && (
            <div className="absolute inset-x-0" style={{ top: HEIGHT - 4, height: LANE }} data-testid="broll-lane" aria-label={t('broll.lane')} role="group">
              {broll.clips.map((c) => (
                <LaneClip key={c.id} clip={c} asset={broll.assets.find((a) => a.id === c.assetId)} pps={pps} />
              ))}
            </div>
          )}
          <div ref={headRef} className="pointer-events-none absolute top-0 left-0 h-full w-px bg-sun shadow-[0_0_12px_rgba(250,204,21,0.8)]">
            <div className="absolute -top-0.5 -left-[5px] size-[11px] rotate-45 rounded-[2px] bg-sun" />
          </div>
        </div>
      </div>
      {/* Zoom lives in its own gutter so it never covers caption blocks or the waveform. */}
      <div className="flex shrink-0 flex-col items-center justify-center gap-1 border-l border-line px-1" data-testid="timeline-zoom">
        <IconButton label={t('editor.zoomOut')} onClick={() => setZoom((z) => Math.max(1, z / 1.6))} disabled={zoom <= 1}>
          <ZoomOut className="size-4" />
        </IconButton>
        <IconButton label={t('editor.zoomIn')} onClick={() => setZoom((z) => Math.min(40, z * 1.6))}>
          <ZoomIn className="size-4" />
        </IconButton>
      </div>
    </div>
  )
}

/** One B-roll clip on the lane: drag to move, drag an edge to trim, click to select. */
function LaneClip({ clip: c, asset, pps }: { clip: BrollClip; asset?: BrollAsset; pps: number }) {
  const t = useT()
  const selected = useUi((s) => s.brollId === c.id)
  const drag = useRef<{ x0: number; edge: 'move' | 'start' | 'end'; base: { start: number; end: number }; moved: boolean } | null>(null)
  const label = asset ? asset.name : `✦ ${c.keyword ?? t('broll.placeholder')}`
  const width = Math.max(6, (c.end - c.start) * pps - 2)
  return (
    <div
      role="button"
      tabIndex={0}
      data-testid="broll-lane-clip"
      data-placeholder={asset ? undefined : 'true'}
      data-start={c.start.toFixed(2)}
      aria-pressed={selected}
      aria-label={`${t('broll.title')}: ${label} (${formatTime(c.start, true)} – ${formatTime(c.end, true)})`}
      title={label}
      className={cx(
        'absolute top-0.5 flex h-[24px] cursor-grab touch-none items-center overflow-hidden rounded-md px-1.5 text-[10px] font-semibold active:cursor-grabbing',
        asset ? 'bg-sky-500/30 text-sky-900 dark:text-sky-100' : 'border border-dashed border-sun/80 bg-sun/10 text-amber-800 dark:text-amber-200',
        selected && 'ring-2 ring-sun',
      )}
      style={{ left: c.start * pps, width }}
      onPointerDown={(e) => {
        e.stopPropagation()
        const r = e.currentTarget.getBoundingClientRect()
        const x = e.clientX - r.left
        const grip = Math.min(8, r.width / 4)
        drag.current = { x0: e.clientX, edge: x < grip ? 'start' : x > r.width - grip ? 'end' : 'move', base: { start: c.start, end: c.end }, moved: false }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        e.stopPropagation()
        const dx = e.clientX - d.x0
        if (!d.moved && Math.abs(dx) < 3) return
        d.moved = true
        moveClip(c.id, d.edge, dx / pps, d.base)
      }}
      onPointerUp={(e) => {
        e.stopPropagation()
        const d = drag.current
        drag.current = null
        setUi({ brollId: c.id })
        if (d && !d.moved) seek(c.start + 0.01)
      }}
      onPointerCancel={() => {
        drag.current = null
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault()
          e.stopPropagation()
          moveClip(c.id, 'move', (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : 0.1), { start: c.start, end: c.end })
        } else if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault()
          e.stopPropagation()
          removeClip(c.id)
        } else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          e.stopPropagation()
          setUi({ brollId: c.id, panel: 'broll' })
        }
      }}
    >
      <span className="pointer-events-none truncate">{label}</span>
    </div>
  )
}

function pickStep(pps: number): number {
  for (const s of [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]) if (s * pps >= 60) return s
  return 600
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, rr)
}
