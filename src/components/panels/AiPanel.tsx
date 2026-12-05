import { useEffect, useRef, useState } from 'react'
import { BarChart3, Check, Clapperboard, Copy, Hash, Languages, Loader2, Play, Scissors, Sparkles, SquarePlus, Wand2, X } from 'lucide-react'
import {
  applySmartEmoji,
  applySmartEmphasis,
  clearBilingual,
  clipMetadata,
  detectClips,
  openClipAsProject,
  translateCaptions,
  trimToClip,
  type LlmOptions,
  type TranslateMode,
} from '../../ai/actions'
import type { Clip } from '../../ai/clips'
import { LLM_SIZE_MB } from '../../ai/models'
import { aiStore, setAi, syncAiProject, useAi } from '../../ai/store'
import { pickTranslationModel, TRANSLATION_TARGETS } from '../../ai/translate'
import { play, seek } from '../../app/player'
import type { EngineProgress } from '../../engine/types'
import { cx } from '../../lib/cx'
import { formatTime } from '../../lib/media'
import { useProject } from '../../state/store'
import { useT, type t as T } from '../../i18n'
import { formatReason } from '../../ai/reason'
import { BatchExport } from '../../ai/ui/BatchExport'
import { FxSection } from '../../ai/ui/FxSection'
import { ViralityCard } from '../../ai/ui/ViralityCard'
import { DubSection } from '../../dub/DubSection'
import { FootageSection } from '../../footage/FootageSection'
import type { JobKind, RunFn } from '../../ai/ui/types'
import { Button, SectionLabel, Segmented, Slider, Toggle } from '../ui'

type Job = { kind: JobKind; progress: EngineProgress | null; abort: AbortController }

function stageLabel(t: typeof T, p: EngineProgress | null): string {
  if (!p) return t('ai.stage.working')
  const pct = `${Math.round(p.progress * 100)}%`
  if (p.stage === 'download') return t('ai.stage.download', { pct })
  if (p.stage === 'load') return t('ai.stage.load')
  if (p.stage === 'translate') return t('ai.stage.translate', { pct })
  if (p.stage === 'generate') return t('ai.stage.generate')
  if (p.stage === 'track') return t('ai.stage.track', { pct })
  if (p.stage === 'export') return t('ai.stage.export', { pct, clip: p.detail ?? '' })
  return t('ai.stage.progress', { pct })
}

/** On-device AI tools: viral clip finder, caption translation, smart emphasis and emoji. */
export function AiPanel() {
  const t = useT()
  const projectId = useProject((p) => p.id)
  const hasWords = useProject((p) => p.words.length > 0)
  const duration = useProject((p) => p.media?.duration ?? 0)
  const language = useProject((p) => p.language ?? 'en')
  const bilingual = useProject((p) => (p.subtitles?.length ?? 0) > 0)
  const clips = useAi((s) => (s.projectId === projectId ? s.clips : null))
  const llm = useAi((s) => s.llm)
  const llmDevice = useAi((s) => s.llmDevice)
  const [job, setJob] = useState<Job | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [target, setTarget] = useState(language === 'en' ? 'es' : 'en')
  const [mode, setMode] = useState<TranslateMode>('bilingual')
  const [density, setDensity] = useState(0.12)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    syncAiProject(projectId)
    return () => {
      alive.current = false
    }
  }, [projectId])

  const run = async <T,>(kind: Job['kind'], fn: (llmOpts: LlmOptions, signal: AbortSignal, onProgress: (p: EngineProgress) => void) => Promise<T>) => {
    const abort = new AbortController()
    const onProgress = (progress: EngineProgress) => alive.current && setJob((j) => (j ? { ...j, progress } : j))
    setError(null)
    setNote(null)
    setJob({ kind, progress: null, abort })
    try {
      return await fn({ enabled: llm, device: llmDevice, onProgress, signal: abort.signal }, abort.signal, onProgress)
    } catch (err) {
      if (alive.current && (err as Error).name !== 'AbortError') setError((err as Error).message)
      return undefined
    } finally {
      if (alive.current) setJob(null)
    }
  }

  const model = pickTranslationModel(language, target)
  const busy = job !== null

  return (
    <div className="space-y-6" data-testid="ai-panel">
      <div className="rounded-2xl border border-line bg-raised p-4">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Sparkles className="size-4 text-sun" /> {t('ai.title')}
        </div>
        <p className="mt-1 text-xs text-muted">{t('ai.intro')}</p>
        <div className="mt-3">
          <Toggle
            label={t('ai.llm')}
            hint={t(llmDevice === 'webgpu' ? 'ai.llm.hintGpu' : 'ai.llm.hint', { mb: LLM_SIZE_MB[llmDevice] })}
            checked={llm}
            onChange={(v) => setAi({ llm: v })}
          />
        </div>
      </div>

      {!hasWords && <p className="text-sm text-muted">{t('ai.needWords')}</p>}

      {job && (
        <div className="flex items-center gap-3 rounded-xl border border-line px-3 py-2 text-xs" role="status" data-testid="ai-progress">
          <Loader2 className="size-4 animate-spin text-sun" />
          <span className="flex-1 text-muted">{stageLabel(t, job.progress)}</span>
          <button type="button" className="text-muted hover:text-fg" onClick={() => job.abort.abort()} aria-label={t('common.cancel')}>
            <X className="size-4" />
          </button>
        </div>
      )}
      {error && <p className="rounded-lg bg-cut/10 px-3 py-2 text-xs text-cut">{error}</p>}
      {note && (
        <p className="rounded-lg bg-sun/10 px-3 py-2 text-xs" data-testid="ai-note">
          {note}
        </p>
      )}

      {/* ── AI Clips ── */}
      <section className="space-y-3">
        <SectionLabel>{t('ai.clips.title')}</SectionLabel>
        <p className="text-xs text-muted">
          {t('ai.clips.intro')}
          {duration > 0 && duration < 90 && ` ${t('ai.clips.short')}`}
        </p>
        <Button
          variant="primary"
          disabled={!hasWords || busy}
          data-testid="ai-find-clips"
          onClick={async () => {
            const found = await run('clips', (l) => detectClips({ llm: l }))
            if (found) {
              setAi({ clips: found, metadata: {} })
              if (!found.length) setNote(t('ai.clips.none'))
            }
          }}
        >
          <Clapperboard className="size-4" /> {clips ? t('ai.clips.again') : t('ai.clips.find')}
        </Button>
        {clips && clips.length > 0 && (
          <ol className="space-y-3">
            {clips.map((c, i) => (
              <ClipCard key={c.id} clip={c} index={i} busy={busy} run={run} />
            ))}
          </ol>
        )}
        {clips && clips.length > 0 && <BatchExport clips={clips} busy={busy} run={run} onNote={setNote} />}
      </section>

      {/* ── Motion & sound ── */}
      <FxSection busy={busy} run={run} onNote={setNote} />

      {/* ── Translate ── */}
      <section className="space-y-3">
        <SectionLabel>{t('ai.translate.title')}</SectionLabel>
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs uppercase text-muted">{language}</span>
          <span className="text-muted">→</span>
          <select
            aria-label={t('ai.translate.target')}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-line bg-raised px-2 py-1.5 text-sm"
            data-testid="ai-target"
          >
            {TRANSLATION_TARGETS.filter((l) => l.code !== language).map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </div>
        <Segmented
          label={t('ai.translate.mode')}
          value={mode}
          onChange={setMode}
          options={[
            { value: 'bilingual', label: t('ai.translate.bilingual'), title: t('ai.translate.bilingual.title') },
            { value: 'replace', label: t('ai.translate.replace'), title: t('ai.translate.replace.title') },
          ]}
        />
        <p className="text-xs text-muted">
          {model
            ? t('ai.translate.model', { model: model.kind === 'opus' ? 'Opus-MT' : 'NLLB-200 (600M)', mb: model.sizeMB })
            : t('ai.translate.noModel')}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!hasWords || !model || busy}
            data-testid="ai-translate"
            onClick={() =>
              run('translate', async (_l, signal, onProgress) => {
                await translateCaptions(target, mode, onProgress, signal)
                if (alive.current) setNote(mode === 'replace' ? t('ai.translate.replaced') : t('ai.translate.added'))
              })
            }
          >
            <Languages className="size-4" /> {t('ai.translate.run')}
          </Button>
          {bilingual && (
            <Button variant="ghost" onClick={clearBilingual}>
              <X className="size-4" /> {t('ai.translate.remove')}
            </Button>
          )}
        </div>
      </section>

      {/* ── Dub & voiceover ── */}
      <DubSection disabled={busy} />

      {/* ── Footage search & auto B-roll ── */}
      <FootageSection disabled={busy} />

      {/* ── Emphasis & emoji ── */}
      <section className="space-y-3">
        <SectionLabel>{t('ai.emphasis.title')}</SectionLabel>
        <Slider label={t('ai.emphasis.density')} value={density} min={0.04} max={0.25} step={0.01} onChange={setDensity} format={(v) => `${Math.round(v * 100)}%`} />
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!hasWords || busy}
            data-testid="ai-emphasis"
            onClick={() => setNote(t('ai.emphasis.done', { n: applySmartEmphasis(density) }))}
          >
            <Wand2 className="size-4" /> {t('ai.emphasis.run')}
          </Button>
          <Button disabled={!hasWords || busy} data-testid="ai-emoji" onClick={() => setNote(t('ai.emoji.done', { n: applySmartEmoji() }))}>
            <Sparkles className="size-4" /> {t('ai.emoji.run')}
          </Button>
        </div>
        <p className="text-xs text-muted">{t('ai.emphasis.hint')}</p>
      </section>
    </div>
  )
}


function ClipCard({ clip, index, busy, run }: { clip: Clip; index: number; busy: boolean; run: RunFn }) {
  const t = useT()
  const meta = useAi((s) => s.metadata[clip.id])
  const name = useProject((p) => p.name)
  const [why, setWhy] = useState(false)
  const tone = clip.score >= 75 ? 'bg-emerald-500/15 text-emerald-500' : clip.score >= 55 ? 'bg-sun/20 text-sun' : 'bg-raised text-muted'
  return (
    <li className="rounded-2xl border border-line p-3" data-testid="ai-clip">
      <div className="flex items-start gap-3">
        <span className={cx('grid size-11 shrink-0 place-items-center rounded-xl font-display text-lg font-semibold tabular-nums', tone)} title={t('ai.clip.score')}>
          {clip.score}
        </span>
        <div className="min-w-0 flex-1">
          <div className="font-mono text-[11px] text-muted tabular-nums">
            #{index + 1} · {formatTime(clip.start)}–{formatTime(clip.end)} · {Math.round(clip.end - clip.start)}s
          </div>
          <p className="mt-0.5 line-clamp-2 text-sm font-medium">“{clip.hookText}”</p>
          <p className="mt-1 text-xs text-muted" data-testid="ai-clip-reason">
            {formatReason(t, clip.reasonParts, clip.reason)}
          </p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            seek(clip.start)
            play()
          }}
        >
          <Play className="size-3.5" /> {t('ai.clip.preview')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => trimToClip(clip)} title={t('ai.clip.trim.title')}>
          <Scissors className="size-3.5" /> {t('ai.clip.trim')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void openClipAsProject(clip, t('ai.clip.projectName', { name, n: index + 1 }))} title={t('ai.clip.newProject.title')}>
          <SquarePlus className="size-3.5" /> {t('ai.clip.newProject')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={async () => {
            const m = await run('meta', (l) => clipMetadata(clip, l))
            if (m) setAi({ metadata: { ...aiStore.get().metadata, [clip.id]: m } })
          }}
        >
          <Hash className="size-3.5" /> {t('ai.clip.meta')}
        </Button>
        <Button size="sm" variant="ghost" aria-expanded={why} onClick={() => setWhy((v) => !v)} data-testid="ai-clip-why">
          <BarChart3 className="size-3.5" /> {t('ai.clip.why')}
        </Button>
      </div>
      {why && <ViralityCard clip={clip} />}
      {meta && (
        <div className="mt-3 space-y-2 border-t border-line pt-3 text-xs">
          {meta.titles.map((title) => (
            <CopyRow key={title} text={title} />
          ))}
          {meta.hashtags.length > 0 && <CopyRow text={meta.hashtags.join(' ')} mono />}
          {meta.description && <CopyRow text={meta.description} muted />}
        </div>
      )}
    </li>
  )
}

function CopyRow({ text, mono, muted }: { text: string; mono?: boolean; muted?: boolean }) {
  const t = useT()
  const [done, setDone] = useState(false)
  return (
    <div className="flex items-start gap-2">
      <p className={cx('flex-1', mono && 'font-mono', muted ? 'text-muted' : 'text-fg')}>{text}</p>
      <button
        type="button"
        aria-label={t('ai.copy')}
        className="shrink-0 text-muted hover:text-fg"
        onClick={() => {
          void navigator.clipboard?.writeText(text).then(() => {
            setDone(true)
            setTimeout(() => setDone(false), 1200)
          })
        }}
      >
        {done ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      </button>
    </div>
  )
}
