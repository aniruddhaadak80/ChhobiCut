import { useEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import {
  Music2,
  Eye,
  EyeOff,
  FileJson,
  FolderOpen,
  Headphones,
  ImagePlus,
  Lock,
  LockOpen,
  Magnet,
  Rows3,
  Scissors,
  Smartphone,
  SquareStack,
  Trash2,
  Type,
  Video,
  Music,
  Volume2,
  VolumeX,
  WandSparkles,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { useT, type MessageKey } from '../../i18n'
import { cx } from '../../lib/cx'
import { formatTime } from '../../lib/media'
import { clipDuration, isVisualTrack, sequenceDuration } from '../model'
import type { Clip, MediaRef, Sequence, Track } from '../schema'
import { snapPoints, snapTime } from '../snap'
import { addMediaFiles, addTextAtPlayhead, downloadProjectFile, newSequenceFrom, openProjectFile } from '../actions'
import { editTimeline, nleUi, setNleUi, useActiveSequence, useNleEnv, useNleUi, useTimeline, useUsesNle } from '../state'
import { useUi } from '../../state/store'
import { useEdit } from '../../app/useEdit'
import { seek } from '../../app/player'
import { editedToSourceTime, sourceToEditedTime } from '../../engine/cutlist'
import { ASPECTS, type AspectId } from '../../render/frame'
import { toast } from '../../app/toast'
import { Inspector } from './Inspector'
import { PeerPlayheads } from '../../collab/ui/CollabUi'

const HEADER_W = 168
const RULER_H = 24
const ROW_H: Record<Track['kind'], number> = { video: 46, text: 38, audio: 38 }
const MIN_PPS = 6
const MAX_PPS = 600

type DragMode = 'move' | 'trim-start' | 'trim-end'
interface Drag {
  mode: DragMode
  clipId: string
  trackId: string
  x0: number
  y0: number
  start0: number
  end0: number
  /** Preview values while dragging. */
  start: number
  end: number
  targetTrack: string
  snapAt: number | null
  moved: boolean
}

/** Group ids (a clip and the clips linked to it). */
function linkedIds(seq: Sequence, clip: Clip): Set<string> {
  const ids = new Set([clip.id])
  if (clip.link) for (const tr of seq.tracks) for (const c of tr.clips) if (c.link === clip.link) ids.add(c.id)
  return ids
}

function clipLabel(c: Clip, media: readonly MediaRef[], t: ReturnType<typeof useT>): string {
  if (c.name) return c.name
  const src = c.source
  if (src.type === 'main') return t('nle.clip.main')
  if (src.type === 'text') return src.text.split('\n')[0] || t('nle.clip.text')
  if (src.type === 'color') return t('nle.clip.color')
  return media.find((m) => m.id === src.mediaId)?.name ?? src.mediaId
}

function clipTone(c: Clip, media: readonly MediaRef[], track: Track): string {
  const src = c.source
  if (track.kind === 'audio') return 'bg-emerald-500/20 border-emerald-500/60'
  if (src.type === 'main') return 'bg-sun/25 border-sun/70'
  if (src.type === 'text') return 'bg-pink-500/20 border-pink-500/60'
  if (src.type === 'color') return 'bg-zinc-500/25 border-zinc-500/60'
  const kind = media.find((m) => m.id === src.mediaId)?.kind
  return kind === 'image' ? 'bg-violet-500/20 border-violet-500/60' : 'bg-sky-500/20 border-sky-500/60'
}

/** Multi-track editor: sequences, tracks (lock/mute/solo/hide), clips (move/trim/split/ripple/snap) and the inspector. */
export function TracksTimeline() {
  const t = useT()
  const tl = useTimeline()
  const seq = useActiveSequence()
  const env = useNleEnv()
  const time = useNleUi((s) => s.time)
  const selection = useNleUi((s) => s.selection)
  const snapping = useNleUi((s) => s.snapping)
  const pps = useNleUi((s) => s.pps)
  const [ripple, setRipple] = useState(false)
  const [drag, setDrag] = useState<Drag | null>(null)
  const ended = useRef<Drag | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const mediaRef = useRef<HTMLInputElement>(null)
  const projectRef = useRef<HTMLInputElement>(null)
  const [viewW, setViewW] = useState(800)
  const duration = useMemo(() => sequenceDuration(seq, env), [seq, env])
  // While the classic preview plays the untouched main edit, sequence time is edited time.
  const usesNle = useUsesNle()
  const srcTime = useUi((s) => s.time)
  const { kept } = useEdit()
  useEffect(() => {
    if (!usesNle) setNleUi({ time: sourceToEditedTime(srcTime, kept) ?? nleUi.get().time })
  }, [usesNle, srcTime, kept])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setViewW(Math.floor(e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Visual tracks top-down (top layer first), then audio.
  const rows = useMemo(() => [...seq.tracks.filter(isVisualTrack).reverse(), ...seq.tracks.filter((x) => !isVisualTrack(x))], [seq])
  const width = Math.max(viewW - HEADER_W, (duration + 4) * pps)
  const selected = selection[0] ?? null

  const seekTo = (x: number) => {
    const at = Math.max(0, Math.min(duration, x / pps))
    setNleUi({ time: at, playing: false })
    if (!usesNle) seek(editedToSourceTime(at, kept))
  }

  const split = () => {
    const ok = editTimeline({ op: 'splitClip', time, ...(selected ? { clip: selected } : {}) })
    if (ok) setNleUi({ selection: [] })
  }
  const remove = (rippleDelete: boolean) => {
    if (!selection.length) return
    if (editTimeline({ op: 'deleteClips', clips: selection, ripple: rippleDelete })) setNleUi({ selection: [] })
  }
  const nudge = (clip: Clip, delta: number) => editTimeline({ op: 'moveClip', clip: clip.id, start: Math.max(0, clip.start + delta) }, { key: `nudge:${clip.id}` })

  const onKey = (e: RKeyboardEvent) => {
    const target = e.target as HTMLElement
    if (target.closest('input, textarea, select')) return
    if (e.key === 's' || e.key === 'S') {
      e.preventDefault()
      e.stopPropagation()
      split()
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selection.length) {
      e.preventDefault()
      e.stopPropagation()
      remove(e.shiftKey)
    }
  }

  // ── pointer drags ────────────────────────────────────────────────────
  const rowAt = (clientY: number): Track | null => {
    const body = scrollRef.current?.querySelector<HTMLElement>('[data-nle-rows]')
    if (!body) return null
    let y = clientY - body.getBoundingClientRect().top
    for (const r of rows) {
      if (y < ROW_H[r.kind]) return r
      y -= ROW_H[r.kind]
    }
    return null
  }

  const beginDrag = (e: RPointerEvent, clip: Clip, track: Track, mode: DragMode) => {
    if (e.button !== 0) return
    e.stopPropagation()
    if (track.locked) return
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    const end = clip.start + clipDuration(clip, env)
    setDrag({ mode, clipId: clip.id, trackId: track.id, x0: e.clientX, y0: e.clientY, start0: clip.start, end0: end, start: clip.start, end, targetTrack: track.id, snapAt: null, moved: false })
  }

  const moveDrag = (e: RPointerEvent) => {
    if (!drag) return
    const dx = e.clientX - drag.x0
    const moved = drag.moved || Math.abs(dx) > 3 || Math.abs(e.clientY - drag.y0) > 6
    const dt = dx / pps
    const lead = seq.tracks.flatMap((x) => x.clips).find((c) => c.id === drag.clipId)
    if (!lead) return
    const pts = snapping ? snapPoints(seq, env, { exclude: linkedIds(seq, lead), playhead: time }) : []
    const thr = 8 / pps
    let { start, end } = drag
    let snapAt: number | null = null
    if (drag.mode === 'move') {
      const len = drag.end0 - drag.start0
      start = Math.max(0, drag.start0 + dt)
      if (snapping) {
        const a = snapTime(start, pts, thr)
        const b = snapTime(start + len, pts, thr)
        if (a.snapped) {
          start = a.time
          snapAt = a.time
        } else if (b.snapped) {
          start = b.time - len
          snapAt = b.time
        }
      }
      end = start + len
      const over = rowAt(e.clientY)
      const from = seq.tracks.find((x) => x.id === drag.trackId)
      const targetTrack = over && from && isVisualTrack(over) === isVisualTrack(from) && !over.locked ? over.id : drag.targetTrack
      setDrag({ ...drag, start, end, snapAt, moved, targetTrack })
      return
    }
    let edge = (drag.mode === 'trim-start' ? drag.start0 : drag.end0) + dt
    if (snapping) {
      const s = snapTime(edge, pts, thr)
      if (s.snapped) {
        edge = s.time
        snapAt = s.time
      }
    }
    if (drag.mode === 'trim-start') start = Math.min(edge, drag.end0 - 0.05)
    else end = Math.max(edge, drag.start0 + 0.05)
    setDrag({ ...drag, start: Math.max(0, start), end, snapAt, moved })
  }

  const endDrag = (e: RPointerEvent) => {
    if (!drag || ended.current === drag) return
    ended.current = drag
    setDrag(null)
    if (!drag.moved) {
      // A click: select (shift adds), and move the playhead there.
      const sel = e.shiftKey ? (selection.includes(drag.clipId) ? selection.filter((x) => x !== drag.clipId) : [...selection, drag.clipId]) : [drag.clipId]
      setNleUi({ selection: sel })
      return
    }
    if (drag.mode === 'move')
      editTimeline({ op: 'moveClip', clip: drag.clipId, start: drag.start, ...(drag.targetTrack !== drag.trackId ? { track: drag.targetTrack } : {}) })
    else editTimeline({ op: 'trimClip', clip: drag.clipId, edge: drag.mode === 'trim-start' ? 'start' : 'end', time: drag.mode === 'trim-start' ? drag.start : drag.end, ripple })
    setNleUi({ selection: [drag.clipId] })
  }

  const dragGroup = useMemo(() => {
    if (!drag) return null
    const lead = seq.tracks.flatMap((x) => x.clips).find((c) => c.id === drag.clipId)
    return lead ? linkedIds(seq, lead) : null
  }, [drag, seq])

  const clipRect = (c: Clip): { left: number; width: number } => {
    const start = c.start
    const end = c.start + clipDuration(c, env)
    if (drag && dragGroup?.has(c.id)) {
      if (drag.mode === 'move') {
        const d = drag.start - drag.start0
        return { left: (start + d) * pps, width: (end - start) * pps }
      }
      if (drag.mode === 'trim-start') return { left: drag.start * pps, width: (end - drag.start) * pps }
      return { left: start * pps, width: (end + (drag.end - drag.end0) - start) * pps }
    }
    return { left: start * pps, width: (end - start) * pps }
  }

  const setTrackFlag = (track: Track, flag: 'locked' | 'muted' | 'solo' | 'hidden') => editTimeline({ op: 'setTrack', track: track.id, [flag]: !track[flag] })

  return (
    <section className="flex min-h-0 flex-col border-t border-line bg-surface/50 lg:h-[300px]" aria-label={t('nle.tracks')} data-testid="nle-tracks" onKeyDown={onKey}>
      <Toolbar
        seq={seq}
        sequences={tl.sequences}
        activeId={tl.activeSequenceId}
        ripple={ripple}
        setRipple={setRipple}
        snapping={snapping}
        hasSelection={selection.length > 0}
        onSplit={split}
        onDelete={() => remove(false)}
        onRippleDelete={() => remove(true)}
        onAddMedia={() => mediaRef.current?.click()}
        onOpenProject={() => projectRef.current?.click()}
        pps={pps}
      />
      <input
        ref={mediaRef}
        type="file"
        multiple
        accept="video/*,audio/*,image/*"
        className="hidden"
        data-testid="nle-media-input"
        aria-label={t('nle.addMedia')}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = ''
          if (files.length) void addMediaFiles(files)
        }}
      />
      <input
        ref={projectRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        data-testid="nle-project-input"
        aria-label={t('nle.openProject')}
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) openProjectFile(f).catch((err: Error) => toast(err.message, { kind: 'error' }))
        }}
      />
      <div className="flex min-h-0 flex-1 max-lg:flex-col">
        <div ref={scrollRef} className="oc-scroll relative min-h-[180px] min-w-0 flex-1 overflow-auto" data-testid="nle-scroll">
          <div style={{ width: HEADER_W + width }} className="relative">
            {/* Ruler */}
            <div className="sticky top-0 z-20 flex" style={{ height: RULER_H }}>
              <div className="sticky left-0 z-30 shrink-0 border-b border-r border-line bg-surface font-mono text-[10px] text-muted" style={{ width: HEADER_W }}>
                <span className="block px-2 py-1 tabular-nums" aria-live="off">
                  {formatTime(time, true)}
                </span>
              </div>
              <Ruler width={width} pps={pps} duration={duration} time={time} onSeek={seekTo} markers={seq.markers ?? []} />
            </div>
            {/* Rows */}
            <div data-nle-rows className="relative">
              {rows.map((track) => (
                <div key={track.id} className="flex border-b border-line/70" style={{ height: ROW_H[track.kind] }} data-testid="nle-track" data-track-id={track.id} data-kind={track.kind}>
                  <TrackHeader track={track} onFlag={(f) => setTrackFlag(track, f)} canRemove={seq.tracks.length > 1} />
                  <div
                    className={cx('relative flex-1', track.locked && 'bg-[repeating-linear-gradient(135deg,transparent,transparent_6px,rgba(127,127,127,0.08)_6px,rgba(127,127,127,0.08)_12px)]', drag?.targetTrack === track.id && drag.mode === 'move' && drag.targetTrack !== drag.trackId && 'bg-sun/10')}
                    role="list"
                    aria-label={t('nle.track.label', { name: track.name })}
                    onPointerDown={(e) => {
                      if (e.target === e.currentTarget) {
                        setNleUi({ selection: [] })
                        seekTo(e.clientX - e.currentTarget.getBoundingClientRect().left)
                      }
                    }}
                  >
                    {track.clips.map((c) => {
                      const r = clipRect(c)
                      const label = clipLabel(c, tl.media, t)
                      const isSel = selection.includes(c.id)
                      const moving = drag?.mode === 'move' && dragGroup?.has(c.id) && drag.targetTrack !== drag.trackId && c.id === drag.clipId
                      return (
                        <div
                          key={c.id}
                          role="listitem"
                          tabIndex={0}
                          aria-label={t('nle.clip.label', { name: label, start: formatTime(c.start, true), end: formatTime(c.start + clipDuration(c, env), true) })}
                          aria-selected={isSel}
                          data-testid="nle-clip"
                          data-clip-id={c.id}
                          data-source={c.source.type}
                          data-start={c.start.toFixed(3)}
                          data-duration={clipDuration(c, env).toFixed(3)}
                          className={cx(
                            'group absolute top-1 bottom-1 flex cursor-grab touch-none select-none items-center overflow-hidden rounded-md border text-[11px] font-medium text-fg outline-none',
                            'focus-visible:ring-2 focus-visible:ring-sun',
                            clipTone(c, tl.media, track),
                            isSel && 'ring-2 ring-fg',
                            moving && 'opacity-50',
                            track.locked && 'cursor-not-allowed opacity-70',
                          )}
                          style={{ left: r.left, width: Math.max(4, r.width) }}
                          onPointerDown={(e) => beginDrag(e, c, track, 'move')}
                          onPointerMove={moveDrag}
                          onPointerUp={endDrag}
                          onPointerCancel={() => setDrag(null)}
                          onFocus={() => !isSel && setNleUi({ selection: [c.id] })}
                          onKeyDown={(e) => {
                            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                              e.preventDefault()
                              e.stopPropagation()
                              nudge(c, (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : 1 / 30))
                            }
                          }}
                        >
                          <span
                            role="presentation"
                            data-testid="nle-trim-start"
                            title={t('nle.clip.trimStart', { name: label })}
                            className="absolute inset-y-0 left-0 w-2 cursor-ew-resize bg-fg/0 hover:bg-fg/30"
                            onPointerDown={(e) => beginDrag(e, c, track, 'trim-start')}
                            onPointerMove={(e) => {
                              e.stopPropagation()
                              moveDrag(e)
                            }}
                            onPointerUp={(e) => {
                              e.stopPropagation()
                              endDrag(e)
                            }}
                          />
                          {c.transitionIn && <span aria-hidden className="ml-2 size-0 border-y-[6px] border-l-[8px] border-y-transparent border-l-fg/60" />}
                          <span className="truncate px-2.5">{label}</span>
                          {c.keyframes && Object.values(c.keyframes).some((k) => k?.length) && <span aria-hidden className="mr-1 size-1.5 rotate-45 bg-fg/70" />}
                          <span
                            role="presentation"
                            data-testid="nle-trim-end"
                            title={t('nle.clip.trimEnd', { name: label })}
                            className="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-fg/0 hover:bg-fg/30"
                            onPointerDown={(e) => beginDrag(e, c, track, 'trim-end')}
                            onPointerMove={(e) => {
                              e.stopPropagation()
                              moveDrag(e)
                            }}
                            onPointerUp={(e) => {
                              e.stopPropagation()
                              endDrag(e)
                            }}
                          />
                        </div>
                      )
                    })}
                  </div>
                </div>
              ))}
              <PeerPlayheads offset={HEADER_W} pps={pps} />
              {/* Playhead and snap guide */}
              <div aria-hidden className="pointer-events-none absolute inset-y-0 z-10 w-px bg-cut" style={{ left: HEADER_W + time * pps }} data-testid="nle-playhead" />
              {drag?.snapAt != null && <div aria-hidden className="pointer-events-none absolute inset-y-0 z-10 w-px bg-sun" style={{ left: HEADER_W + drag.snapAt * pps }} data-testid="nle-snap-guide" />}
            </div>
          </div>
        </div>
        <Inspector />
      </div>
    </section>
  )
}

function Ruler({ width, pps, duration, time, onSeek, markers }: { width: number; pps: number; duration: number; time: number; onSeek: (x: number) => void; markers: { id: string; t: number; label: string }[] }) {
  const t = useT()
  const step = pps > 120 ? 0.5 : pps > 50 ? 1 : pps > 20 ? 5 : pps > 8 ? 10 : 30
  const ticks: number[] = []
  for (let s = 0; s * pps <= width; s += step) ticks.push(s)
  const dragging = useRef(false)
  const at = (e: RPointerEvent) => e.clientX - e.currentTarget.getBoundingClientRect().left
  return (
    <div
      className="relative flex-1 cursor-pointer border-b border-line bg-surface/90 backdrop-blur"
      role="slider"
      tabIndex={0}
      aria-label={t('nle.ruler')}
      aria-valuemin={0}
      aria-valuemax={Math.round(duration * 100) / 100}
      aria-valuenow={Math.round(time * 100) / 100}
      aria-valuetext={formatTime(time, true)}
      data-testid="nle-ruler"
      onPointerDown={(e) => {
        dragging.current = true
        e.currentTarget.setPointerCapture(e.pointerId)
        onSeek(at(e))
      }}
      onPointerMove={(e) => dragging.current && onSeek(at(e))}
      onPointerUp={() => (dragging.current = false)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault()
          onSeek((time + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : 1 / 30)) * pps)
        }
      }}
    >
      {ticks.map((s) => (
        <span key={s} className="absolute top-0 h-full border-l border-line pl-1 font-mono text-[10px] leading-6 text-muted" style={{ left: s * pps }}>
          {formatTime(s)}
        </span>
      ))}
      {markers.map((m) => (
        <span key={m.id} title={m.label} className="absolute bottom-0 size-2 -translate-x-1/2 rotate-45 bg-sun" style={{ left: m.t * pps }} />
      ))}
    </div>
  )
}

function TrackHeader({ track, onFlag, canRemove }: { track: Track; onFlag: (f: 'locked' | 'muted' | 'solo' | 'hidden') => void; canRemove: boolean }) {
  const t = useT()
  const name = track.name
  const btn = 'grid size-7 place-items-center rounded-md text-muted hover:bg-raised hover:text-fg aria-pressed:bg-raised aria-pressed:text-fg'
  const Icon = track.kind === 'audio' ? Music : track.kind === 'text' ? Type : Video
  return (
    <div className="sticky left-0 z-10 flex shrink-0 items-center gap-0.5 border-r border-line bg-surface px-1.5" style={{ width: HEADER_W }}>
      <Icon className="size-3.5 shrink-0 text-muted" aria-hidden />
      <span className="min-w-0 flex-1 truncate pl-1 font-mono text-[11px] font-semibold">{name}</span>
      <button type="button" className={btn} aria-pressed={!!track.locked} aria-label={t(track.locked ? 'nle.track.unlock' : 'nle.track.lock', { name })} title={t(track.locked ? 'nle.track.unlock' : 'nle.track.lock', { name })} onClick={() => onFlag('locked')} data-testid="nle-track-lock">
        {track.locked ? <Lock className="size-3.5" /> : <LockOpen className="size-3.5" />}
      </button>
      {track.kind === 'audio' ? (
        <button type="button" className={btn} aria-pressed={!!track.muted} aria-label={t(track.muted ? 'nle.track.unmute' : 'nle.track.mute', { name })} title={t(track.muted ? 'nle.track.unmute' : 'nle.track.mute', { name })} onClick={() => onFlag('muted')} data-testid="nle-track-mute">
          {track.muted ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
        </button>
      ) : (
        <button type="button" className={btn} aria-pressed={!!track.hidden} aria-label={t(track.hidden ? 'nle.track.show' : 'nle.track.hide', { name })} title={t(track.hidden ? 'nle.track.show' : 'nle.track.hide', { name })} onClick={() => onFlag('hidden')} data-testid="nle-track-hide">
          {track.hidden ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
        </button>
      )}
      <button type="button" className={cx(btn, track.solo && 'text-sun')} aria-pressed={!!track.solo} aria-label={t('nle.track.solo', { name })} title={t('nle.track.solo', { name })} onClick={() => onFlag('solo')} data-testid="nle-track-solo">
        <Headphones className="size-3.5" />
      </button>
      {canRemove && (
        <button type="button" className={btn} aria-label={t('nle.track.remove', { name })} title={t('nle.track.remove', { name })} onClick={() => editTimeline({ op: 'removeTrack', track: track.id })}>
          <Trash2 className="size-3.5" />
        </button>
      )}
    </div>
  )
}

function Toolbar(props: {
  seq: Sequence
  sequences: Sequence[]
  activeId: string
  ripple: boolean
  setRipple: (v: boolean) => void
  snapping: boolean
  hasSelection: boolean
  onSplit: () => void
  onDelete: () => void
  onRippleDelete: () => void
  onAddMedia: () => void
  onOpenProject: () => void
  pps: number
}) {
  const t = useT()
  const { seq } = props
  const b = 'grid size-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-raised hover:text-fg disabled:pointer-events-none disabled:opacity-35 aria-pressed:bg-raised aria-pressed:text-fg'
  const zoom = (k: number) => setNleUi({ pps: Math.max(MIN_PPS, Math.min(MAX_PPS, props.pps * k)) })
  const tool = (label: MessageKey, icon: ReactNode, onClick: () => void, extra: Record<string, unknown> = {}) => (
    <button type="button" className={b} aria-label={t(label)} title={t(label)} onClick={onClick} {...extra}>
      {icon}
    </button>
  )
  return (
    <div className="oc-scroll flex shrink-0 items-center gap-1 overflow-x-auto border-b border-line px-2 py-1.5" role="toolbar" aria-label={t('nle.tracks')}>
      <label className="sr-only" htmlFor="nle-seq">
        {t('nle.sequence')}
      </label>
      <select
        id="nle-seq"
        data-testid="nle-sequence"
        value={props.activeId}
        onChange={(e) => {
          editTimeline({ op: 'setActiveSequence', seq: e.target.value })
          setNleUi({ selection: [], time: 0, playing: false })
        }}
        className="h-8 max-w-40 rounded-lg border border-line bg-raised px-2 text-xs"
      >
        {props.sequences.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
            {s.aspect ? ` · ${s.aspect}` : ''}
          </option>
        ))}
      </select>
      <label className="sr-only" htmlFor="nle-aspect">
        {t('nle.sequence.format')}
      </label>
      <select
        id="nle-aspect"
        data-testid="nle-aspect"
        value={seq.aspect ?? ''}
        onChange={(e) => editTimeline({ op: 'updateSequence', aspect: (e.target.value || null) as AspectId | null })}
        className="h-8 rounded-lg border border-line bg-raised px-2 text-xs"
        title={t('nle.sequence.format')}
      >
        <option value="">{t('nle.sequence.followProject')}</option>
        {ASPECTS.map((a) => (
          <option key={a.id} value={a.id}>
            {a.label}
          </option>
        ))}
      </select>
      {tool('nle.sequence.newShort', <Smartphone className="size-4" />, () => newSequenceFrom('9:16', t('nle.sequence.short')), { 'data-testid': 'nle-new-short' })}
      {tool('nle.sequence.duplicate', <SquareStack className="size-4" />, () => newSequenceFrom(seq.aspect, `${seq.name} 2`))}
      {props.sequences.length > 1 &&
        tool('nle.sequence.delete', <Trash2 className="size-4" />, () => {
          editTimeline({ op: 'removeSequence', seq: seq.id })
          setNleUi({ selection: [], time: 0 })
        })}
      <span className="mx-1 h-5 w-px shrink-0 bg-line" />
      {tool('nle.addMedia', <ImagePlus className="size-4" />, props.onAddMedia, { 'data-testid': 'nle-add-media' })}
      {tool('nle.addText', <Type className="size-4" />, () => addTextAtPlayhead(), { 'data-testid': 'nle-add-text' })}
      {tool('nle.addVideoTrack', <Rows3 className="size-4" />, () => editTimeline({ op: 'addTrack', kind: 'video' }), { 'data-testid': 'nle-add-video-track' })}
      {tool('nle.addAudioTrack', <Music className="size-4" />, () => editTimeline({ op: 'addTrack', kind: 'audio' }), { 'data-testid': 'nle-add-audio-track' })}
      <span className="mx-1 h-5 w-px shrink-0 bg-line" />
      {tool('nle.split', <Scissors className="size-4" />, props.onSplit, { 'data-testid': 'nle-split', 'aria-keyshortcuts': 'S' })}
      {tool('nle.delete', <Trash2 className="size-4" />, props.onDelete, { disabled: !props.hasSelection, 'data-testid': 'nle-delete', 'aria-keyshortcuts': 'Delete' })}
      {tool('nle.rippleDelete', <WandSparkles className="size-4" />, props.onRippleDelete, { disabled: !props.hasSelection, 'data-testid': 'nle-ripple-delete', 'aria-keyshortcuts': 'Shift+Delete' })}
      <button type="button" className={b} aria-pressed={props.ripple} aria-label={t('nle.ripple')} title={t('nle.ripple')} onClick={() => props.setRipple(!props.ripple)} data-testid="nle-ripple">
        <span className="font-mono text-[10px] font-bold">RPL</span>
      </button>
      <button type="button" className={b} aria-pressed={props.snapping} aria-label={t('nle.snap')} title={t('nle.snap')} onClick={() => setNleUi({ snapping: !props.snapping })} data-testid="nle-snap">
        <Magnet className="size-4" />
      </button>
      {tool('nle.zoomOut', <ZoomOut className="size-4" />, () => zoom(1 / 1.5))}
      {tool('nle.zoomIn', <ZoomIn className="size-4" />, () => zoom(1.5))}
      <span className="mx-1 h-5 w-px shrink-0 bg-line" />
      {tool('beat.open', <Music2 className="size-4 text-sun" />, () => setNleUi({ dialog: 'beat' }), { 'data-testid': 'nle-open-beat' })}
      {tool('nle.lossless', <Scissors className="size-4 text-sun" />, () => setNleUi({ dialog: 'lossless' }), { 'data-testid': 'nle-open-lossless' })}
      {tool('nle.saveProject', <FileJson className="size-4" />, downloadProjectFile, { 'data-testid': 'nle-save-project' })}
      {tool('nle.openProject', <FolderOpen className="size-4" />, props.onOpenProject)}
    </div>
  )
}

