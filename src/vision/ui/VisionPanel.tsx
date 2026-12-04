import { useEffect, useRef, useState, type FormEvent } from 'react'
import { AlertTriangle, Crosshair, Eye, Film, Loader2, Play, Plus, ScanSearch, Scissors, Search, Sparkles, SquarePlus, Subtitles, Trash2, Wrench, X } from 'lucide-react'
import { openClipAsProject, trimToClip } from '../../ai/actions'
import { play, seek } from '../../app/player'
import { Button, SectionLabel, Segmented, Toggle } from '../../components/ui'
import type { EngineProgress } from '../../engine/types'
import { useT, type MessageKey, type t as T } from '../../i18n'
import { cx } from '../../lib/cx'
import { formatTime } from '../../lib/media'
import { getProject, useProject } from '../../state/store'
import { analyzeAll, detectHighlights, insertMoment, momentThumbnail, MOMENT_MIME, removeBlackFrames, removeSegment, restoreAnalyses, searchFootage, setMarkers } from '../actions'
import { cutPoints, type ReviewItem } from '../critic'
import { deriveEdit } from '../../export'
import type { Highlight, HighlightBreakdown } from '../highlights'
import { clipSizeMB, vlmSizeMB } from '../models'
import { setVision, syncVisionProject, useVision, visionStore, type MomentHit } from '../store'
import { visionOf } from '../types'

type JobKind = 'analyze' | 'search' | 'critic' | 'track' | 'avoid' | 'highlights'
type Job = { kind: JobKind; progress: EngineProgress | null; abort: AbortController }

function stageLabel(t: typeof T, p: EngineProgress | null): string {
  if (!p) return t('vision.stage.working')
  const pct = `${Math.round(p.progress * 100)}%`
  if (p.stage === 'download') return t('vision.stage.download', { pct })
  if (p.stage === 'load') return t('vision.stage.load')
  if (p.stage === 'analyze') return t('vision.stage.analyze', { pct, detail: p.detail ?? '' })
  if (p.stage === 'critic') return t('vision.stage.critic', { pct })
  if (p.stage === 'track') return t('vision.stage.track', { pct })
  if (p.stage === 'generate') return t('vision.stage.generate')
  return t('vision.stage.working')
}

const SHOW_SHOTS = 40

/** On-device visual intelligence: footage search, shots, highlights, render critic, subject reframe. */
export function VisionPanel() {
  const t = useT()
  const projectId = useProject((p) => p.id)
  const hasMedia = useProject((p) => !!p.media)
  const name = useProject((p) => p.name)
  const vision = visionOf({ vision: useProject((p) => p.vision) })
  const profile = useVision((s) => s.profile)
  const searchOn = useVision((s) => s.search)
  const vlmOn = useVision((s) => s.vlm)
  const device = useVision((s) => s.device)
  const status = useVision((s) => s.status)
  const hits = useVision((s) => s.hits)
  const highlights = useVision((s) => s.highlights)
  const review = useVision((s) => s.review)
  const [query, setQuery] = useState(() => visionStore.get().query)
  const [job, setJob] = useState<Job | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    syncVisionProject(projectId)
    void restoreAnalyses()
    return () => {
      alive.current = false
    }
  }, [projectId])

  const run = async <R,>(kind: JobKind, fn: (signal: AbortSignal, onProgress: (p: EngineProgress) => void) => Promise<R>): Promise<R | undefined> => {
    const abort = new AbortController()
    const onProgress = (progress: EngineProgress) => alive.current && setJob((j) => (j ? { ...j, progress } : j))
    setError(null)
    setNote(null)
    setJob({ kind, progress: null, abort })
    try {
      return await fn(abort.signal, onProgress)
    } catch (err) {
      if (alive.current && (err as Error).name !== 'AbortError') setError((err as Error).message)
      return undefined
    } finally {
      if (alive.current) setJob(null)
    }
  }

  const busy = job !== null
  const statuses = Object.values(status)
  const indexed = statuses.some((s) => s.indexed > 0)
  const analyzed = statuses.length > 0

  const onSearch = async (e: FormEvent) => {
    e.preventDefault()
    const q = query.trim()
    if (!q) return
    setVision({ query: q })
    const found = await run('search', (signal, onProgress) => searchFootage(q, { signal, onProgress }))
    if (found) {
      setVision({ hits: found })
      if (!found.length) setNote(t('vision.search.none'))
    }
  }

  return (
    <div className="space-y-6" data-testid="vision-panel">
      <div className="rounded-2xl border border-line bg-raised p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Eye className="size-4 text-sun" /> {t('vision.title')}
        </div>
        <p className="text-xs text-muted">{t('vision.intro')}</p>
        <Segmented
          label={t('vision.profile')}
          value={profile}
          onChange={(v) => setVision({ profile: v })}
          options={[
            { value: 'standard', label: t('vision.profile.standard'), title: t('vision.profile.title.standard') },
            { value: 'low', label: t('vision.profile.low'), title: t('vision.profile.title.low') },
          ]}
        />
        <div data-testid="vision-search-toggle">
          <Toggle label={t('vision.search.toggle')} hint={t('vision.search.toggle.hint', { mb: clipSizeMB(device, profile) })} checked={searchOn} onChange={(v) => setVision({ search: v })} />
        </div>
        <Button
          variant="primary"
          disabled={!hasMedia || busy}
          data-testid="vision-analyze"
          onClick={async () => {
            const n = await run('analyze', (signal, onProgress) => analyzeAll(onProgress, signal, { force: analyzed }))
            if (n !== undefined) setNote(t('vision.analyze.done', { n }))
          }}
        >
          <ScanSearch className="size-4" /> {analyzed ? t('vision.analyze.again') : t('vision.analyze')}
        </Button>
        {!hasMedia && <p className="text-xs text-muted">{t('vision.needMedia')}</p>}
        {statuses.length > 0 && (
          <ul className="space-y-1 text-xs text-muted" data-testid="vision-status">
            {Object.entries(status).map(([key, s]) => (
              <li key={key} className="truncate">
                {t('vision.status', { label: s.label, shots: s.shots, blacks: s.blacks, indexed: s.indexed })}
              </li>
            ))}
          </ul>
        )}
      </div>

      {job && (
        <div className="flex items-center gap-3 rounded-xl border border-line px-3 py-2 text-xs" role="status" data-testid="vision-progress">
          <Loader2 className="size-4 animate-spin text-sun" />
          <span className="flex-1 text-muted">{stageLabel(t, job.progress)}</span>
          <button type="button" className="text-muted hover:text-fg" onClick={() => job.abort.abort()} aria-label={t('common.cancel')}>
            <X className="size-4" />
          </button>
        </div>
      )}
      {error && (
        <p className="rounded-lg bg-cut/10 px-3 py-2 text-xs text-cut" role="alert">
          {error}
        </p>
      )}
      {note && (
        <p className="rounded-lg bg-sun/10 px-3 py-2 text-xs" data-testid="vision-note" role="status">
          {note}
        </p>
      )}

      {/* ── Footage search ── */}
      <section className="space-y-3">
        <SectionLabel>{t('vision.search.title')}</SectionLabel>
        <form className="flex gap-2" onSubmit={onSearch} role="search">
          <label className="sr-only" htmlFor="vision-query">
            {t('vision.search.label')}
          </label>
          <input
            id="vision-query"
            type="search"
            value={query}
            maxLength={120}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('vision.search.placeholder')}
            className="min-w-0 flex-1 rounded-lg border border-line bg-raised px-3 py-1.5 text-sm placeholder:text-muted"
            data-testid="vision-query"
          />
          <Button type="submit" disabled={!indexed || busy || !query.trim()} data-testid="vision-search">
            <Search className="size-4" /> {t('vision.search.run')}
          </Button>
        </form>
        {!indexed && <p className="text-xs text-muted">{t('vision.search.needIndex')}</p>}
        {hits && hits.length > 0 && (
          <>
            <p className="text-xs text-muted">{t('vision.search.hint')}</p>
            <ul className="grid grid-cols-2 gap-2" data-testid="vision-hits">
              {hits.map((h) => (
                <HitCard key={`${h.key}@${h.t}`} hit={h} onNote={setNote} />
              ))}
            </ul>
          </>
        )}
      </section>

      {/* ── Shots ── */}
      <section className="space-y-3">
        <SectionLabel>{t('vision.shots.title')}</SectionLabel>
        {vision.shots.length === 0 ? (
          <p className="text-xs text-muted">{t('vision.shots.none')}</p>
        ) : (
          <>
            <p className="text-xs text-muted" data-testid="vision-shots-summary">
              {t('vision.shots.summary', { n: vision.shots.length, b: vision.blacks.length })}
            </p>
            <Toggle label={t('vision.shots.markers')} checked={vision.markers} onChange={setMarkers} />
            {vision.blacks.length > 0 && (
              <Button size="sm" data-testid="vision-remove-black" onClick={() => setNote(t('vision.shots.removed', { n: removeBlackFrames() }))}>
                <Trash2 className="size-3.5" /> {t('vision.shots.removeBlack', { n: vision.blacks.length })}
              </Button>
            )}
            <ol className="max-h-64 space-y-1 overflow-y-auto pr-1 oc-scroll" data-testid="vision-shots">
              {vision.shots.slice(0, SHOW_SHOTS).map((s, i) => (
                <li key={`${s.start}`} className="flex items-center gap-2 rounded-lg border border-line px-2 py-1 text-xs">
                  <Film className="size-3.5 shrink-0 text-muted" aria-hidden />
                  <span className="min-w-0 flex-1 truncate font-mono tabular-nums">
                    {t('vision.shot.label', { n: i + 1 })} · {formatTime(s.start)}–{formatTime(s.end)}
                    {s.from === 'fade' && ` · ${t('vision.shot.fade')}`}
                  </span>
                  <button
                    type="button"
                    className="rounded p-1 text-muted hover:text-fg focus-visible:outline-2"
                    aria-label={t('vision.shot.play', { n: i + 1 })}
                    onClick={() => {
                      seek(s.start)
                      play()
                    }}
                  >
                    <Play className="size-3.5" />
                  </button>
                  <button type="button" className="rounded p-1 text-muted hover:text-cut focus-visible:outline-2" aria-label={t('vision.shot.remove', { n: i + 1 })} onClick={() => removeSegment(s)}>
                    <Scissors className="size-3.5" />
                  </button>
                </li>
              ))}
            </ol>
            {vision.shots.length > SHOW_SHOTS && <p className="text-xs text-muted">{t('vision.shot.more', { n: vision.shots.length - SHOW_SHOTS })}</p>}
          </>
        )}
      </section>

      {/* ── Highlights ── */}
      <section className="space-y-3">
        <SectionLabel>{t('vision.hl.title')}</SectionLabel>
        <p className="text-xs text-muted">{t('vision.hl.intro')}</p>
        <Button
          disabled={!hasMedia || busy}
          data-testid="vision-highlights"
          onClick={async () => {
            const found = await run('highlights', () => detectHighlights())
            if (found) {
              setVision({ highlights: found })
              if (!found.length) setNote(t('vision.hl.none'))
            }
          }}
        >
          <Sparkles className="size-4" /> {highlights ? t('vision.hl.again') : t('vision.hl.find')}
        </Button>
        {highlights && highlights.length > 0 && (
          <ol className="space-y-2" data-testid="vision-hl-list">
            {highlights.map((h, i) => (
              <HighlightCard key={h.id} h={h} index={i} name={name} />
            ))}
          </ol>
        )}
      </section>

      {/* ── Critic ── */}
      <section className="space-y-3">
        <SectionLabel>{t('vision.critic.title')}</SectionLabel>
        <p className="text-xs text-muted">{t('vision.critic.intro')}</p>
        <div data-testid="vision-vlm-toggle">
          <Toggle label={t('vision.critic.vlm')} hint={t('vision.critic.vlm.hint', { mb: vlmSizeMB(device) })} checked={vlmOn} onChange={(v) => setVision({ vlm: v })} />
        </div>
        <Button
          disabled={!hasMedia || busy}
          data-testid="vision-critic"
          onClick={async () => {
            const items = await run('critic', async (signal, onProgress) => {
              const { runCritic } = await import('../critic-run')
              return runCritic({ vlm: vlmOn, signal, onProgress })
            })
            if (items) {
              setVision({ review: items })
              const p = getProject()
              const cuts = p ? cutPoints(deriveEdit(p).kept).length : 0
              setNote(items.length ? t('vision.critic.found', { n: items.length }) : t('vision.critic.clean', { n: cuts }))
            }
          }}
        >
          <AlertTriangle className="size-4" /> {t('vision.critic.run')}
        </Button>
        {review && review.length > 0 && (
          <ul className="space-y-2" data-testid="vision-review">
            {review.map((it) => (
              <ReviewRow key={it.id} item={it} onNote={setNote} />
            ))}
          </ul>
        )}
      </section>

      {/* ── Subject reframe ── */}
      <section className="space-y-3">
        <SectionLabel>{t('vision.reframe.title')}</SectionLabel>
        <p className="text-xs text-muted">{t('vision.reframe.intro')}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={!hasMedia || busy}
            data-testid="vision-reframe"
            onClick={async () => {
              const r = await run('track', async (signal, onProgress) => (await import('../reframe-run')).runSubjectReframe(onProgress, signal))
              if (r) setNote(r.coverage > 0 ? t('vision.reframe.done', { pct: Math.round(r.coverage * 100), faces: r.faces }) : t('vision.reframe.none'))
            }}
          >
            <Crosshair className="size-3.5" /> {t('vision.reframe.run')}
          </Button>
          <Button
            size="sm"
            disabled={!hasMedia || busy}
            data-testid="vision-avoid"
            onClick={async () => {
              const r = await run('avoid', async (signal, onProgress) => (await import('../reframe-run')).avoidCaptions(onProgress, signal))
              if (r) setNote(r.moved ? t('vision.reframe.avoided', { pct: Math.round(r.positionY * 100), cover: Math.round(r.cover * 100) }) : t('vision.reframe.kept'))
            }}
          >
            <Subtitles className="size-3.5" /> {t('vision.reframe.avoid')}
          </Button>
        </div>
      </section>
    </div>
  )
}

function HitCard({ hit, onNote }: { hit: MomentHit; onNote: (s: string) => void }) {
  const t = useT()
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void momentThumbnail(hit).then((u) => live && setSrc(u))
    return () => {
      live = false
    }
  }, [hit])
  const label = t('vision.hit.label', { label: hit.label, time: formatTime(hit.t), pct: Math.round(Math.max(0, hit.score) * 100) })
  return (
    <li
      className="overflow-hidden rounded-xl border border-line bg-raised"
      draggable
      data-testid="vision-hit"
      onDragStart={(e) => {
        e.dataTransfer.setData(MOMENT_MIME, JSON.stringify({ key: hit.key, assetId: hit.assetId, t: hit.t }))
        e.dataTransfer.effectAllowed = 'copy'
      }}
    >
      <div className="relative aspect-video bg-black/40">
        {src && <img src={src} alt={label} className="size-full object-cover" draggable={false} />}
        <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1 font-mono text-[10px] text-white tabular-nums">{formatTime(hit.t)}</span>
      </div>
      <div className="flex items-center gap-1 p-1.5">
        <span className="min-w-0 flex-1 truncate text-[11px] text-muted" title={label}>
          {hit.label}
        </span>
        {hit.assetId === null && (
          <button
            type="button"
            className="rounded p-1 text-muted hover:text-fg focus-visible:outline-2"
            aria-label={`${t('vision.hit.play')}: ${label}`}
            onClick={() => {
              seek(hit.t)
              play()
            }}
          >
            <Play className="size-3.5" />
          </button>
        )}
        <button
          type="button"
          className="rounded p-1 text-muted hover:text-fg focus-visible:outline-2"
          aria-label={`${t('vision.hit.add')}: ${label}`}
          data-testid="vision-hit-add"
          onClick={() => insertMoment(hit) && onNote(t('vision.hit.added'))}
        >
          <Plus className="size-3.5" />
        </button>
      </div>
    </li>
  )
}

const SIG_KEY: Record<keyof HighlightBreakdown, MessageKey> = {
  audio: 'vision.hl.sig.audio',
  words: 'vision.hl.sig.words',
  motion: 'vision.hl.sig.motion',
  novelty: 'vision.hl.sig.novelty',
  shots: 'vision.hl.sig.shots',
}

function HighlightCard({ h, index, name }: { h: Highlight; index: number; name: string }) {
  const t = useT()
  const tone = h.score >= 70 ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' : h.score >= 50 ? 'bg-sun/20 text-fg' : 'bg-raised text-muted'
  return (
    <li className="rounded-xl border border-line p-3" data-testid="vision-hl">
      <div className="flex items-start gap-3">
        <span className={cx('grid size-10 shrink-0 place-items-center rounded-lg font-display text-base font-semibold tabular-nums', tone)}>{h.score}</span>
        <div className="min-w-0 flex-1">
          <div className="font-mono text-[11px] text-muted tabular-nums">
            #{index + 1} · {formatTime(h.start)}–{formatTime(h.end)} · {Math.round(h.end - h.start)}s
          </div>
          {h.text && <p className="mt-0.5 line-clamp-2 text-sm">“{h.text}”</p>}
          <p className="mt-0.5 text-xs text-muted">{t('vision.hl.top', { signal: t(SIG_KEY[h.top]) })}</p>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            seek(h.start)
            play()
          }}
        >
          <Play className="size-3.5" /> {t('vision.hl.preview')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => trimToClip(h)}>
          <Scissors className="size-3.5" /> {t('vision.hl.trim')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void openClipAsProject(h, t('vision.hl.projectName', { name, n: index + 1 }))}>
          <SquarePlus className="size-3.5" /> {t('vision.hl.project')}
        </Button>
      </div>
    </li>
  )
}

const SEV_TONE = { high: 'bg-cut/15 text-cut', medium: 'bg-sun/20 text-fg', low: 'bg-raised text-muted' } as const

function reviewText(t: typeof T, it: ReviewItem): string {
  switch (it.kind) {
    case 'black':
      return t('vision.review.black')
    case 'midWord':
      return t('vision.review.midWord', { word: it.detail ?? '' })
    case 'captionFace':
      return t('vision.review.captionFace', { pct: it.detail ?? '' })
    case 'jump':
      return t('vision.review.jump')
    case 'flash':
      return t('vision.review.flash')
    case 'vlm':
      return t('vision.review.vlm', { note: it.detail ?? '' })
  }
}

function ReviewRow({ item, onNote }: { item: ReviewItem; onNote: (s: string) => void }) {
  const t = useT()
  const dismiss = () => setVision({ review: (visionStore.get().review ?? []).filter((r) => r.id !== item.id) })
  return (
    <li className="rounded-xl border border-line p-2.5" data-testid="vision-review-item" data-kind={item.kind}>
      <div className="flex items-start gap-2">
        <span className={cx('shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase', SEV_TONE[item.severity])}>{t(`vision.review.${item.severity}` as MessageKey)}</span>
        <p className="min-w-0 flex-1 text-xs">
          {reviewText(t, item)} <span className="font-mono text-muted tabular-nums">· {formatTime(item.at)}</span>
        </p>
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1">
        <Button size="sm" variant="ghost" onClick={() => seek(Math.max(0, item.sourceAt - 0.6))}>
          <Play className="size-3.5" /> {t('vision.review.jumpTo')}
        </Button>
        {item.fix && (
          <Button
            size="sm"
            variant="ghost"
            data-testid="vision-review-fix"
            onClick={async () => {
              const { applyReviewFix } = await import('../critic-run')
              if (applyReviewFix(item)) {
                dismiss()
                onNote(t('vision.review.fixed'))
              }
            }}
          >
            <Wrench className="size-3.5" /> {t('vision.review.fix')}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={dismiss}>
          <X className="size-3.5" /> {t('vision.review.dismiss')}
        </Button>
      </div>
    </li>
  )
}
