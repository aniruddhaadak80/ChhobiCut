/**
 * Cuts panel → Smart cleanup + Chapters & YouTube.
 *
 * Cleanup is a preview first: Scan builds a plan of cuts (fillers, pauses, retakes, repeats),
 * every cut can be played and toggled, and Apply commits the enabled ones as ONE undo step.
 * Chapters are computed on the edited timeline, renamable, and exported as a YouTube kit.
 */
import { Check, Copy, ListTree, Play, Sparkles, Wand2 } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { useEdit } from '../app/useEdit'
import { seek, play } from '../app/player'
import { toast } from '../app/toast'
import { Button, SectionLabel, Slider, Toggle } from '../components/ui'
import { useT, type MessageKey } from '../i18n'
import { formatTime } from '../lib/media'
import { getProject, updateProject, useProject } from '../state/store'
import { captionWords, keptRanges, removedRanges } from '../timeline/edit'
import { sourceToEditedTime } from '../engine/cutlist'
import { isSpaced } from '../ai/translate'
import { parseLlmTitle } from '../ai/metadata'
import { joinText } from '../ai/segments'
import {
  applyCleanup,
  chapterTitlesPrompt,
  CLEANUP_DEFAULTS,
  CLEANUP_KINDS,
  detectChapters,
  formatTimestamp,
  planCleanup,
  summarizeCleanup,
  toEditedChapters,
  toggleCut,
  toggleKind,
  withLlmTitles,
  youtubeChapterIssues,
  youtubeKit,
  youtubeTitlePrompt,
  type CleanupCut,
  type CleanupKind,
  type YouTubeKit,
} from '.'
import { askModel } from './llm'

const KIND_KEY: Record<CleanupKind, MessageKey> = {
  filler: 'cleanup.kind.filler',
  pause: 'cleanup.kind.pause',
  retake: 'cleanup.kind.retake',
  repeat: 'cleanup.kind.repeat',
}

const KIND_DOT: Record<CleanupKind, string> = {
  filler: 'bg-sun',
  pause: 'bg-muted',
  retake: 'bg-cut',
  repeat: 'bg-fg/60',
}

function copy(text: string, done: string) {
  void navigator.clipboard?.writeText(text).then(() => toast(done, { kind: 'success' }))
}

export function CleanupSection() {
  const t = useT()
  const hasWords = useProject((p) => p.words.length > 0)
  const [opts, setOpts] = useState<{ fillers: boolean; pauses: boolean; retakes: boolean; repeats: boolean; minPauseSec: number; padSec: number }>({ ...CLEANUP_DEFAULTS })
  const [extra, setExtra] = useState('')
  const [plan, setPlan] = useState<CleanupCut[] | null>(null)
  const summary = useMemo(() => (plan ? summarizeCleanup(plan) : null), [plan])

  const scan = () => {
    const p = getProject()
    if (!p) return
    const cuts = planCleanup(p.words, p.autoCuts, p.media?.duration ?? p.words.at(-1)?.end ?? 0, {
      ...opts,
      language: p.language ?? undefined,
      extraFillers: extra.split(/[,،\n]/),
    })
    setPlan(cuts)
  }

  const apply = () => {
    if (!plan || !summary?.enabled) return
    // One updateProject call = one undo step for the whole cleanup.
    updateProject((p) => applyCleanup(p, plan))
    toast(t('cleanup.applied', { count: summary.enabled, sec: summary.savedSec.toFixed(1) }), { kind: 'success' })
    setPlan(null)
  }

  const preview = (c: CleanupCut) => {
    seek(Math.max(0, c.start - 1.2))
    play()
  }

  return (
    <section className="space-y-3" aria-labelledby="cleanup-title" data-testid="cleanup-section">
      <SectionLabel>
        <span id="cleanup-title">{t('cleanup.title')}</span>
      </SectionLabel>
      <p className="text-xs text-muted">{t('cleanup.intro')}</p>
      <div className="grid grid-cols-2 gap-x-4">
        {CLEANUP_KINDS.map((k) => (
          <Toggle key={k} label={t(KIND_KEY[k])} checked={opts[`${k}s` as 'fillers']} onChange={(v) => setOpts((o) => ({ ...o, [`${k}s`]: v }))} />
        ))}
      </div>
      <Slider label={t('cleanup.minPause')} value={opts.minPauseSec} min={0.2} max={3} step={0.05} onChange={(v) => setOpts((o) => ({ ...o, minPauseSec: v }))} format={(v) => `${v.toFixed(2)}s`} />
      <Slider label={t('cleanup.pad')} value={opts.padSec} min={0} max={0.5} step={0.01} onChange={(v) => setOpts((o) => ({ ...o, padSec: v }))} format={(v) => `${Math.round(v * 1000)}ms`} />
      <label className="block text-sm">
        <span>{t('cleanup.extra')}</span>
        <input
          value={extra}
          maxLength={400}
          onChange={(e) => setExtra(e.target.value)}
          placeholder={t('cleanup.extra.placeholder')}
          className="mt-1 w-full rounded-lg border border-line bg-raised px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-sun"
          data-testid="cleanup-extra"
        />
      </label>
      <Button variant="primary" onClick={scan} disabled={!hasWords} data-testid="cleanup-scan">
        <Wand2 className="size-4" /> {t('cleanup.scan')}
      </Button>

      {plan && summary && (
        <div className="space-y-2 rounded-2xl border border-line bg-raised p-3" data-testid="cleanup-plan">
          <p className="text-sm" aria-live="polite" data-testid="cleanup-summary">
            {plan.length
              ? t('cleanup.summary', { count: summary.enabled, total: plan.length, sec: summary.savedSec.toFixed(1) })
              : t('cleanup.none')}
          </p>
          {plan.length > 0 && (
            <>
              <div className="flex flex-wrap gap-1.5">
                {CLEANUP_KINDS.filter((k) => plan.some((c) => c.kind === k)).map((k) => {
                  const all = plan.filter((c) => c.kind === k)
                  const on = all.every((c) => c.enabled)
                  return (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setPlan(toggleKind(plan, k, !on))}
                      className="rounded-full border border-line px-2.5 py-1 text-xs focus-visible:outline-2 focus-visible:outline-sun aria-pressed:bg-sun aria-pressed:text-ink"
                    >
                      {t(KIND_KEY[k])} · {all.filter((c) => c.enabled).length}/{all.length}
                    </button>
                  )
                })}
              </div>
              <ul className="max-h-72 space-y-1 overflow-y-auto pr-1" aria-label={t('cleanup.list')}>
                {plan.map((c) => (
                  <li key={c.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="size-4 accent-[var(--color-sun)]"
                      checked={c.enabled}
                      onChange={() => setPlan(toggleCut(plan, c.id))}
                      aria-label={`${t(KIND_KEY[c.kind])} ${formatTime(c.start, true)}: ${c.text}`}
                    />
                    <span className={`size-2 shrink-0 rounded-full ${KIND_DOT[c.kind]}`} aria-hidden />
                    <span className="w-14 shrink-0 tabular-nums text-xs text-muted">{formatTime(c.start, true)}</span>
                    <span className={`min-w-0 flex-1 truncate ${c.enabled ? 'line-through decoration-cut/70' : ''}`} title={c.text}>
                      {c.kind === 'pause' ? t('cleanup.pauseOf', { sec: c.text }) : c.text}
                    </span>
                    <button
                      type="button"
                      onClick={() => preview(c)}
                      className="rounded-md p-1 text-muted hover:text-fg focus-visible:outline-2 focus-visible:outline-sun"
                      aria-label={t('cleanup.preview')}
                      title={t('cleanup.preview')}
                    >
                      <Play className="size-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" onClick={apply} disabled={!summary.enabled} data-testid="cleanup-apply">
                  <Check className="size-4" /> {t('cleanup.apply', { count: summary.enabled })}
                </Button>
                <Button variant="ghost" onClick={() => setPlan(null)}>
                  {t('cleanup.discard')}
                </Button>
              </div>
              <p className="text-xs text-muted">{t('cleanup.undoHint')}</p>
            </>
          )}
        </div>
      )}
      <ChaptersSection />
    </section>
  )
}

function ChaptersSection() {
  const t = useT()
  const edit = useEdit()
  const words = useProject((p) => p.words)
  const autoCuts = useProject((p) => p.autoCuts)
  const language = useProject((p) => p.language)
  const saved = useProject((p) => p.chapters)
  const [minSec, setMinSec] = useState(30)
  const [useAi, setUseAi] = useState(false)
  const [busy, setBusy] = useState(false)
  const [kit, setKit] = useState<YouTubeKit | null>(null)
  const abort = useRef<AbortController | null>(null)
  const chapters = saved ?? []

  const live = () => {
    const removed = removedRanges(words, autoCuts)
    return { removed, kept: keptRanges(removed, edit.duration), live: captionWords(words, removed) }
  }

  const generate = async () => {
    const { kept, live: lw } = live()
    if (!lw.length) return
    const spaced = isSpaced(language)
    let found = detectChapters(lw, { minChapterSec: minSec, spaced, durationSec: edit.duration })
    let llmTitle: string | null = null
    if (useAi) {
      setBusy(true)
      abort.current = new AbortController()
      try {
        const res = await askModel(chapterTitlesPrompt(lw, found, { spaced, language: language ?? undefined }), { signal: abort.current.signal })
        if (!res) toast(t('chapters.noModel'), { kind: 'info' })
        else {
          const r = withLlmTitles(found, res.text)
          found = r.chapters
          if (!r.used) toast(t('chapters.llmIgnored'), { kind: 'info' })
          const tr = await askModel(youtubeTitlePrompt(joinText(lw, spaced), found), { signal: abort.current.signal, maxTokens: 40 })
          llmTitle = tr ? parseLlmTitle(tr.text) : null
        }
      } catch {
        toast(t('chapters.llmFailed'), { kind: 'error' })
      } finally {
        setBusy(false)
      }
    }
    const edited = toEditedChapters(found, lw, (s) => sourceToEditedTime(s, kept), edit.editedDuration)
    updateProject((p) => ({ ...p, chapters: edited }))
    // The kit's description uses edited-timeline chapters (what viewers see).
    setKit(
      youtubeKit(
        lw,
        edited.map((c, i) => ({ ...c, keywords: found[i]?.keywords ?? [], from: 0, to: 0 })),
        { spaced, llmTitle },
      ),
    )
  }

  const rename = (i: number, title: string) =>
    updateProject((p) => ({ ...p, chapters: (p.chapters ?? []).map((c, k) => (k === i ? { ...c, title: title.slice(0, 100) } : c)) }), { key: `chapter:${i}` })

  const issues = youtubeChapterIssues(chapters)
  const chapterText = chapters.map((c) => `${formatTimestamp(c.start)} ${c.title}`).join('\n')

  return (
    <div className="space-y-3 pt-4" data-testid="chapters-section">
      <SectionLabel>{t('chapters.title')}</SectionLabel>
      <p className="text-xs text-muted">{t('chapters.intro')}</p>
      <Slider label={t('chapters.minLen')} value={minSec} min={10} max={300} step={5} onChange={setMinSec} format={(v) => `${v}s`} />
      <Toggle label={t('chapters.ai')} hint={t('chapters.ai.hint')} checked={useAi} onChange={setUseAi} />
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => void generate()} disabled={!words.length || busy} data-testid="chapters-generate">
          {useAi ? <Sparkles className="size-4" /> : <ListTree className="size-4" />} {busy ? t('chapters.working') : t('chapters.generate')}
        </Button>
        {busy && (
          <Button variant="ghost" onClick={() => abort.current?.abort()}>
            {t('chapters.stop')}
          </Button>
        )}
      </div>
      {chapters.length > 0 && (
        <ol className="space-y-1.5" aria-label={t('chapters.title')} data-testid="chapters-list">
          {chapters.map((c, i) => (
            <li key={`${i}-${c.start}`} className="flex items-center gap-2">
              <button
                type="button"
                className="w-14 shrink-0 rounded-md text-left font-mono text-xs tabular-nums text-muted hover:text-fg focus-visible:outline-2 focus-visible:outline-sun"
                onClick={() => seek(c.start)}
                aria-label={t('chapters.jump', { time: formatTimestamp(c.start) })}
              >
                {formatTimestamp(c.start)}
              </button>
              <input
                value={c.title}
                maxLength={100}
                onChange={(e) => rename(i, e.target.value)}
                aria-label={t('chapters.rename', { n: i + 1 })}
                className="min-w-0 flex-1 rounded-lg border border-line bg-raised px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-sun"
              />
            </li>
          ))}
        </ol>
      )}
      {chapters.length > 0 && issues.length > 0 && (
        <p className="text-xs text-cut" role="status">
          {issues.map((k) => t(`chapters.issue.${k}` as MessageKey)).join(' ')}
        </p>
      )}
      {chapters.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" onClick={() => copy(chapterText, t('chapters.copied'))} data-testid="chapters-copy">
            <Copy className="size-4" /> {t('chapters.copy')}
          </Button>
        </div>
      )}
      {kit && (
        <div className="space-y-2 rounded-2xl border border-line bg-raised p-3 text-sm" data-testid="youtube-kit">
          <SectionLabel>{t('youtube.title')}</SectionLabel>
          <ul className="space-y-1">
            {kit.titles.map((x) => (
              <li key={x} className="flex items-center gap-2">
                <span className="min-w-0 flex-1">{x}</span>
                <button type="button" onClick={() => copy(x, t('chapters.copied'))} className="rounded-md p-1 text-muted hover:text-fg focus-visible:outline-2 focus-visible:outline-sun" aria-label={t('youtube.copyTitle')}>
                  <Copy className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted">{t('youtube.tags')}: {kit.tags.join(', ')}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="ghost"
              onClick={() => copy(kit.chapterText ? kit.description.replace(kit.chapterText, chapterText) : kit.description, t('chapters.copied'))}
              data-testid="youtube-copy-description"
            >
              <Copy className="size-4" /> {t('youtube.copyDescription')}
            </Button>
            <Button variant="ghost" onClick={() => copy(kit.tags.join(', '), t('chapters.copied'))}>
              <Copy className="size-4" /> {t('youtube.copyTags')}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
