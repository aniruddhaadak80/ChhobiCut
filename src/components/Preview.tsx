import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { useEdit } from '../app/useEdit'
import { registerVideo, setKeptRanges, togglePlay } from '../app/player'
import { drawCaptions, type CaptionBounds } from '../render/captions'
import { drawOverlays, stickerMotion, stickerVisible } from '../render/overlays'
import { drawSafeGuides, drawSnapGuides } from '../render/safe-guides'
import { hasOverlays, resolveOverlays } from '../captions/overlays'
import { keptDuration, sourceToEditedTime } from '../engine/cutlist'
import { drawSubline } from '../ai/subline'
import { drawVideoFrame, outputSize, safeArea } from '../render/frame'
import { useMediaUrl } from './useMedia'
import { getProject, setUi, uiStore, updateProject, useProject } from '../state/store'
import { useT } from '../i18n'
import { reframeAt } from '../ai/fx'
import { useFxPlan } from '../ai/useFx'
import { SfxPreview } from '../sfx/preview'
import { AudioProPreview } from '../audio/preview'
import { usePreviewMix } from '../audio/usePreviewMix'
import { getAudioStatus } from '../audio/status'
import { drawBroll } from '../broll/render'
import { PreviewBroll } from '../broll/preview-frames'
import { getAssetBlob } from '../broll/assets'
import { clipActive, pipRect } from '../broll/timing'
import { resolveBroll, type BrollClip } from '../broll/types'
import { addBrollFiles, clipAt, updateClip } from '../broll/actions'
import { drawBrollGuides } from '../broll/guides'
import { CensorPreview } from '../censor/preview'
import { audioEffect, censorRanges } from '../censor'
import { buildMotionPlan, drawMotionBase, drawMotionGraphics } from '../motion/render'
import { motionOf } from '../motion/types'
import { setScopeSource } from '../motion/scope-source'

/**
 * Live preview: the <video> plays hidden, and every animation frame is composed onto a
 * canvas with the exact renderer the exporter uses.
 */
export function Preview({ skipCuts }: { skipCuts: boolean }) {
  const t = useT()
  const url = useMediaUrl()
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const media = useProject((p) => p.media)
  const reframe = useProject((p) => p.reframe)
  const edit = useEdit()
  const [box, setBox] = useState({ w: 360, h: 640 })
  const [dragging, setDragging] = useState<null | DragMode>(null)
  const [dropping, setDropping] = useState(false)
  // Where the captions were last drawn (canvas px), for hit-testing drags.
  const boundsRef = useRef<CaptionBounds | null>(null)
  const dragRef = useRef<{ mode: DragMode; stickerId?: string; clipId?: string; x: number; y: number; snapX: boolean; snapY: boolean } | null>(null)
  // B-roll media for the preview, and the live bleep/mute.
  const brollFrames = useRef<PreviewBroll | null>(null)
  const censor = useRef<CensorPreview | null>(null)
  const brollState = useProject((p) => p.broll)
  useEffect(() => {
    brollFrames.current?.prune(new Set(resolveBroll(brollState).assets.map((a) => a.id)))
  }, [brollState])
  useEffect(
    () => () => {
      brollFrames.current?.dispose()
      brollFrames.current = null
      censor.current?.dispose()
      censor.current = null
    },
    [],
  )

  // Grade, look, transitions and motion graphics: the same plan the exporter builds.
  const motionState = useProject((p) => p.motion)
  const motionRef = useRef<ReturnType<typeof buildMotionPlan>>(undefined)
  useEffect(() => {
    motionRef.current = buildMotionPlan(motionOf({ motion: motionState }), edit.kept.length ? edit.kept : [{ start: 0, end: media?.duration ?? 0 }])
  }, [motionState, edit.kept, media?.duration])

  const out = media ? outputSize(reframe.aspect, media.width, media.height, 1080) : { width: 1080, height: 1920 }
  const ratio = out.width / out.height

  useEffect(() => {
    const v = videoRef.current
    registerVideo(v)
    // Restore a playhead set before the video existed (sample clip, reopened project).
    const restore = () => {
      const t = uiStore.get().time
      if (v && t > 0 && v.currentTime === 0) v.currentTime = t
    }
    v?.addEventListener('loadedmetadata', restore, { once: true })
    return () => {
      v?.removeEventListener('loadedmetadata', restore)
      registerVideo(null)
    }
  }, [url])

  useEffect(() => setKeptRanges(edit.kept, skipCuts), [edit.kept, skipCuts])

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

  // Render loop: always on, so edits show up while paused too.
  const editRef = useRef(edit)
  const brollLabel = useRef((k: string) => k)
  useEffect(() => {
    brollLabel.current = (k: string) => (k ? t('broll.placeholderFor', { word: k }) : t('broll.placeholder'))
  }, [t])
  useEffect(() => {
    editRef.current = edit
    const ranges = censorRanges(getProject()?.words ?? [], edit.censored, edit.censorMode)
    if (ranges.length) censor.current ??= new CensorPreview()
    if (censor.current) {
      censor.current.ranges = ranges
      censor.current.effect = audioEffect(edit.censorMode)
    }
  }, [edit])
  // AI motion (auto-zoom, face tracking) and auto SFX, shared with the exporter.
  const fx = useFxPlan()
  const fxRef = useRef(fx)
  const sfx = useRef<SfxPreview | null>(null)
  useEffect(() => {
    fxRef.current = fx
    if (fx.cues.length) {
      sfx.current ??= new SfxPreview()
      sfx.current.preload()
    }
    if (sfx.current) {
      sfx.current.cues = fx.cues
      sfx.current.volume = fx.volume
    }
  }, [fx])
  // Pro audio (noise removal, loudness, music bed) through WebAudio, synced to the video.
  const mix = usePreviewMix()
  const pro = useRef<AudioProPreview | null>(null)
  useEffect(() => {
    if (mix) pro.current ??= new AudioProPreview()
    pro.current?.set(mix)
  }, [mix])
  useEffect(
    () => () => {
      // The <video> unmounts with the preview, so its volume needs no restoring.
      pro.current?.dispose(null)
      pro.current = null
    },
    [],
  )
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    let raf = 0
    const draw = () => {
      const p = getProject()
      const v = videoRef.current
      if (p && p.media) {
        const W = canvas.width
        const H = canvas.height
        const ready = v && v.readyState >= 2
        const time = v && ready ? v.currentTime : uiStore.get().time
        const reframe = reframeAt(p.reframe, fxRef.current.plan, time, p.media.width, p.media.height, W, H)
        drawVideoFrame(ctx, ready ? v : null, p.media.width, p.media.height, W, H, reframe)
        sfx.current?.tick(time, !!v && !v.paused)
        censor.current?.tick(time, v, !!v && !v.paused)
        if (pro.current) {
          pro.current.bypass = getAudioStatus().bypass
          // Censored spans also silence the processed voice that WebAudio plays.
          pro.current.gate = !!censor.current?.effect && censor.current.ranges.some((r) => time >= r.start && time < r.end)
          pro.current.tick(time, v)
        }
        const e = editRef.current
        const broll = resolveBroll(p.broll)
        if (broll.clips.length) {
          brollFrames.current ??= new PreviewBroll(getAssetBlob)
          brollFrames.current.sync(broll, time, e.kept, !!v && !v.paused)
          drawBroll(ctx, { broll, frames: brollFrames.current, time, kept: e.kept, width: W, height: H, video: ready ? v : null, srcW: p.media.width, srcH: p.media.height, reframe })
        }
        const motion = motionRef.current
        const editedNow = sourceToEditedTime(time, e.kept.length ? e.kept : [{ start: 0, end: p.media.duration }]) ?? 0
        if (motion) drawMotionBase(ctx, motion, editedNow, W, H)
        // Scopes read the graded picture before captions and graphics go on top.
        setScopeSource(canvas)
        boundsRef.current = drawCaptions(ctx, {
          pages: e.pages,
          time,
          style: e.style,
          brand: p.brand,
          meta: p.meta,
          width: W,
          height: H,
          language: p.language ?? undefined,
          settled: !v || v.paused,
        })
        if (p.subtitles?.length) drawSubline(ctx, { cues: p.subtitles, time, style: e.style, brand: p.brand, width: W, height: H })
        if (hasOverlays(p.overlays)) {
          const total = keptDuration(e.kept)
          const edited = sourceToEditedTime(time, e.kept) ?? 0
          drawOverlays(ctx, {
            overlays: resolveOverlays(p.overlays),
            time,
            progress: total > 0 ? edited / total : 0,
            style: e.style,
            brand: p.brand,
            width: W,
            height: H,
            settled: !v || v.paused,
          })
        }
        if (motion) drawMotionGraphics(ctx, motion, editedNow, W, H)
        if (p.brand.showSafeZone && H > W) drawSafeGuides(ctx, p.brand.safeZone, W, H)
        // Editor-only: B-roll placeholders and the selected picture-in-picture handles (never exported).
        if (broll.clips.length) drawBrollGuides(ctx, { broll, time, width: W, height: H, selectedId: uiStore.get().brollId, label: brollLabel.current })
        const drag = dragRef.current
        if (drag?.mode === 'caption' && boundsRef.current) {
          const a = safeArea(p.brand.safeZone, W, H)
          drawSnapGuides(ctx, W, H, { vertical: drag.snapX ? a.x + a.w / 2 : null, horizontal: drag.snapY ? H / 2 : null })
        }
      }
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [])

  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1
  const cw = Math.round(box.w * dpr)
  const ch = Math.round(box.h * dpr)

  // Drag: a sticker moves it, the caption block moves the captions (both axes), anywhere else pans the crop.
  const last = useRef<{ x: number; y: number } | null>(null)
  const onPointerDown = (e: RPointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const fx = (e.clientX - r.left) / r.width
    const fy = (e.clientY - r.top) / r.height
    const p = getProject()
    if (!p) return
    const cw = e.currentTarget.width
    const chh = e.currentTarget.height
    const px = fx * cw
    const py = fy * chh
    const time = uiStore.get().time
    let mode: DragMode = 'crop'
    let stickerId: string | undefined
    let clipId: string | undefined
    // Topmost visible sticker under the pointer.
    const stickers = resolveOverlays(p.overlays).stickers
    for (let i = stickers.length - 1; i >= 0; i--) {
      const st = stickers[i]
      if (!stickerVisible(st, time)) continue
      const m = stickerMotion(st, time, true)
      const rad = (st.size * Math.min(cw, chh) * m.scale) / 2 + 6
      if (Math.hypot(px - st.x * cw, py - st.y * chh) <= rad) {
        mode = 'sticker'
        stickerId = st.id
        break
      }
    }
    if (mode === 'crop') {
      // Picture-in-picture B-roll: the corner handle resizes, the body moves.
      const hit = hitPip(p.broll, time, px, py, cw, chh)
      if (hit) {
        mode = hit.corner ? 'broll-resize' : 'broll-move'
        clipId = hit.clip.id
        setUi({ brollId: hit.clip.id })
      }
    }
    if (mode === 'crop') {
      const b = boundsRef.current
      const pad = Math.min(cw, chh) * 0.03
      if (b && px >= b.x - pad && px <= b.x + b.w + pad && py >= b.y - pad && py <= b.y + b.h + pad) mode = 'caption'
      else if (!b && Math.abs(fy - p.brand.positionY) < 0.09) mode = 'caption'
    }
    const area0 = safeArea(p.brand.safeZone, cw, chh)
    // Unsnapped caption position, accumulated over the drag so snapping never gets sticky.
    dragRef.current = { mode, stickerId, clipId, x: p.brand.positionX ?? (area0.x + area0.w / 2) / cw, y: p.brand.positionY, snapX: false, snapY: false }
    setDragging(mode)
    last.current = { x: e.clientX, y: e.clientY }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: RPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current
    if (!dragging || !drag || !last.current) return
    const r = e.currentTarget.getBoundingClientRect()
    const dx = (e.clientX - last.current.x) / r.width
    const dy = (e.clientY - last.current.y) / r.height
    last.current = { x: e.clientX, y: e.clientY }
    if ((drag.mode === 'broll-move' || drag.mode === 'broll-resize') && drag.clipId) {
      const c = resolveBroll(getProject()?.broll).clips.find((x) => x.id === drag.clipId)
      if (c) {
        if (drag.mode === 'broll-move') updateClip(c.id, { x: clamp(c.x + dx, 0.05, 0.95), y: clamp(c.y + dy, 0.05, 0.95) }, 'drag-broll')
        else updateClip(c.id, { w: clamp(c.w + dx * 2, 0.15, 1) }, 'drag-broll')
      }
    } else if (drag.mode === 'sticker') {
      updateProject(
        (p) => {
          const o = resolveOverlays(p.overlays)
          return {
            ...p,
            overlays: {
              ...o,
              stickers: o.stickers.map((s) => (s.id === drag.stickerId ? { ...s, x: clamp(s.x + dx, 0.02, 0.98), y: clamp(s.y + dy, 0.02, 0.98) } : s)),
            },
          }
        },
        { key: 'drag-sticker' },
      )
    } else if (drag.mode === 'caption') {
      const cw = e.currentTarget.width
      const chh = e.currentTarget.height
      updateProject(
        (p) => {
          const area = safeArea(p.brand.safeZone, cw, chh)
          const centreX = (area.x + area.w / 2) / cw
          drag.x = clamp(drag.x + dx, 0.05, 0.95)
          drag.y = clamp(drag.y + dy, 0.08, 0.95)
          const rawX = drag.x
          const rawY = drag.y
          // Snap to the safe-area centre column and the frame's middle row.
          drag.snapX = Math.abs(rawX - centreX) < 0.02
          drag.snapY = Math.abs(rawY - 0.5) < 0.015
          return {
            ...p,
            brand: { ...p.brand, positionX: drag.snapX ? undefined : rawX, positionY: drag.snapY ? 0.5 : rawY },
          }
        },
        { key: 'drag-caption' },
      )
    } else {
      updateProject(
        (p) => ({ ...p, reframe: { ...p.reframe, x: clamp(p.reframe.x + dx * 1.5, 0, 1), y: clamp(p.reframe.y + dy * 1.5, 0, 1) } }),
        { key: 'drag-crop' },
      )
    }
  }
  const onPointerUp = () => {
    dragRef.current = null
    setDragging(null)
    last.current = null
  }

  return (
    <div
      ref={wrapRef}
      className="relative flex-1 min-h-0 w-full flex items-center justify-center"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setDropping(true)
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={(e) => {
        const files = [...e.dataTransfer.files]
        if (!files.length) return
        e.preventDefault()
        setDropping(false)
        const clip = clipAt(uiStore.get().time)
        void addBrollFiles(files, { clipId: clip?.id })
      }}
    >
      {url && <video ref={videoRef} src={url} playsInline preload="auto" className="hidden" />}
      <div
        className="relative rounded-[20px] overflow-hidden ring-1 ring-line shadow-[0_30px_80px_-20px_rgba(0,0,0,0.6)] bg-black"
        style={{ width: box.w, height: box.h }}
      >
        <canvas
          ref={canvasRef}
          width={cw}
          height={ch}
          data-testid="preview-canvas"
          aria-label={t('format.dragHint')}
          role="img"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={() => togglePlay()}
          className="block size-full touch-none"
          style={{ cursor: dragging === 'broll-resize' ? 'nwse-resize' : dragging === 'caption' || dragging === 'sticker' || dragging === 'broll-move' ? 'move' : dragging ? 'grabbing' : 'grab' }}
        />
        {dropping && (
          <div className="pointer-events-none absolute inset-2 grid place-items-center rounded-2xl border-2 border-dashed border-sun bg-black/40 text-sm font-medium text-white" data-testid="broll-drop">
            {t('broll.dropHere')}
          </div>
        )}
        <div className="pointer-events-none absolute top-2.5 left-2.5 rounded-full bg-black/55 backdrop-blur px-2 py-0.5 font-mono text-[10px] text-white/80">
          {out.width}×{out.height}
        </div>
      </div>
    </div>
  )
}

type DragMode = 'crop' | 'caption' | 'sticker' | 'broll-move' | 'broll-resize'

/** Topmost picture-in-picture clip under a canvas point, and whether the point is on its resize corner. */
function hitPip(b: Parameters<typeof resolveBroll>[0], time: number, px: number, py: number, W: number, H: number): { clip: BrollClip; corner: boolean } | null {
  const broll = resolveBroll(b)
  for (let i = broll.clips.length - 1; i >= 0; i--) {
    const c = broll.clips[i]
    if (c.mode !== 'pip' || !clipActive(c, time)) continue
    const a = broll.assets.find((x) => x.id === c.assetId)
    const r = pipRect(c, W, H, a ? a.width / Math.max(1, a.height) : 16 / 9)
    const handle = Math.max(14, Math.min(W, H) * 0.05)
    if (Math.abs(px - (r.x + r.w)) <= handle && Math.abs(py - (r.y + r.h)) <= handle) return { clip: c, corner: true }
    if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) return { clip: c, corner: false }
  }
  return null
}

function clamp(x: number, a: number, b: number) {
  return Math.max(a, Math.min(b, x))
}
