/** AI panel section: semantic search of the user's own clips + Auto B-roll proposals. */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Clapperboard, Loader2, Search, Trash2, Wand2 } from 'lucide-react'
import { useT } from '../i18n'
import { getProject, useProject } from '../state/store'
import { timelineOf } from '../nle/project'
import { nleUi } from '../nle/state'
import { formatTime } from '../lib/media'
import { proposeCall } from '../agent/store'
import { Button, SectionLabel, Toggle } from '../components/ui'
import { clearFootageIndex, indexLibrary, isLowEndDevice, prepareFootageContext, prepareForAgent, refreshIndexed, setFootageEnabled, setFootageModel, useFootage } from './library'
import { FOOTAGE_MODELS, findFootageModel } from './models'
import { searchFootage } from './search'
import { FOOTAGE_LIMITS, type FootageHit } from './types'

export function FootageSection({ disabled }: { disabled?: boolean }) {
  const t = useT()
  const enabled = useFootage((s) => s.enabled)
  const model = useFootage((s) => s.model)
  const job = useFootage((s) => s.job)
  const indexed = useFootage((s) => s.indexed)
  const error = useFootage((s) => s.error)
  const projectId = useProject((p) => p.id)
  const hasWords = useProject((p) => p.words.length > 0)
  const library = useProject((p) => timelineOf(p).media.filter((m) => m.kind !== 'audio').length)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<FootageHit[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)
  const info = findFootageModel(model) ?? FOOTAGE_MODELS[0]

  useEffect(() => {
    void refreshIndexed(getProject())
  }, [projectId, library, model])
  useEffect(() => () => abort.current?.abort(), [])

  const runIndex = async () => {
    const p = getProject()
    if (!p) return
    abort.current = new AbortController()
    try {
      await indexLibrary(p, { signal: abort.current.signal })
    } catch {
      /* error shown from the store */
    }
  }

  const search = async (e: FormEvent) => {
    e.preventDefault()
    const p = getProject()
    const q = query.trim().slice(0, FOOTAGE_LIMITS.maxQueryChars)
    if (!p || !q) return
    setBusy(true)
    setNote(null)
    try {
      const ctx = await prepareFootageContext(p, [q])
      setHits(ctx ? searchFootage(ctx, q, { topK: 8 }) : [])
    } catch (err) {
      setNote(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const place = async (h: FootageHit) => {
    const p = getProject()
    if (!p) return
    await prepareFootageContext(p, [query.trim()])
    proposeCall('find_footage', { query: query.trim().slice(0, FOOTAGE_LIMITS.maxQueryChars), place: true, at_sec: Math.round(nleUi.get().time * 100) / 100, length_sec: 3, top_k: 1, media_id: h.mediaId }, `${h.name} @ ${formatTime(h.t)}`)
    setNote(t('footage.proposed'))
  }

  const autoBroll = async () => {
    const p = getProject()
    if (!p) return
    setBusy(true)
    setNote(null)
    try {
      await prepareForAgent(p)
      proposeCall('auto_broll', {}, t('footage.autoBroll'))
      setNote(t('footage.proposed'))
    } catch (err) {
      setNote(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const pct = (x: number) => `${Math.round(x * 100)}%`
  const off = disabled || busy || job !== null

  return (
    <section className="space-y-3" data-testid="footage-section" aria-busy={busy || job !== null}>
      <SectionLabel>{t('footage.title')}</SectionLabel>
      <p className="text-xs text-muted">{t('footage.intro')}</p>
      <Toggle
        label={t('footage.optIn')}
        hint={t('footage.optInHint', { model: info.label, licence: info.licence, mb: info.sizeMB })}
        checked={enabled}
        onChange={setFootageEnabled}
      />
      {enabled && (
        <>
          <label className="block space-y-1 text-xs text-muted">
            <span>{t('footage.model')}</span>
            <select
              value={model}
              onChange={(e) => setFootageModel(e.target.value)}
              disabled={off}
              className="w-full rounded-lg border border-line bg-raised px-2 py-1.5 text-sm text-fg"
              data-testid="footage-model"
            >
              {FOOTAGE_MODELS.filter((m) => m.lowEnd || !isLowEndDevice()).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} · {m.licence} · ~{m.sizeMB} MB
                </option>
              ))}
            </select>
          </label>
          {isLowEndDevice() && <p className="text-xs text-muted">{t('footage.lowEnd')}</p>}
          {library === 0 ? (
            <p className="text-xs text-muted">{t('footage.empty')}</p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={runIndex} disabled={off} data-testid="footage-index">
                {job ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Clapperboard className="size-4" aria-hidden />}
                {job
                  ? job.download !== null
                    ? t('footage.downloading', { pct: pct(job.download) })
                    : t('footage.indexing', { done: job.done, total: job.total })
                  : t('footage.index', { count: library })}
              </Button>
              {job && (
                <Button size="sm" variant="ghost" onClick={() => abort.current?.abort()}>
                  ✕
                </Button>
              )}
              <span className="text-xs text-muted" role="status">
                {t('footage.indexed', { count: indexed })}
              </span>
              {indexed > 0 && !job && (
                <Button size="sm" variant="ghost" onClick={() => void clearFootageIndex()} aria-label={t('footage.clear')} title={t('footage.clear')}>
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              )}
            </div>
          )}
          {job && <progress className="h-1 w-full accent-sun" max={job.total || 1} value={job.done} aria-label={t('footage.indexing', { done: job.done, total: job.total })} />}
        </>
      )}
      {indexed > 0 && (
        <>
          <form className="flex gap-2" onSubmit={search} role="search">
            <label className="sr-only" htmlFor="footage-query">
              {t('footage.query')}
            </label>
            <input
              id="footage-query"
              value={query}
              maxLength={FOOTAGE_LIMITS.maxQueryChars}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('footage.placeholder')}
              className="min-w-0 flex-1 rounded-lg border border-line bg-raised px-2 py-1.5 text-sm text-fg"
              data-testid="footage-query"
            />
            <Button size="sm" type="submit" disabled={off || !query.trim()} aria-label={t('footage.search')}>
              {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Search className="size-4" aria-hidden />}
            </Button>
          </form>
          {hits && (
            <ul className="space-y-1" data-testid="footage-hits" aria-live="polite">
              {hits.length === 0 && <li className="text-xs text-muted">{t('footage.noHits')}</li>}
              {hits.map((h) => (
                <li key={`${h.mediaId}@${h.t}`} className="flex items-center justify-between gap-2 rounded-lg border border-line px-2 py-1 text-xs">
                  <span className="min-w-0 truncate">{t('footage.hit', { name: h.name, time: formatTime(h.t), score: h.score.toFixed(2) })}</span>
                  <Button size="sm" variant="ghost" onClick={() => void place(h)} disabled={off}>
                    {t('footage.place')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <Button size="sm" variant="primary" onClick={autoBroll} disabled={off || !hasWords} data-testid="footage-auto-broll">
            <Wand2 className="size-4" aria-hidden />
            {t('footage.autoBroll')}
          </Button>
          <p className="text-xs text-muted">{hasWords ? t('footage.autoBrollHint') : t('footage.needsWords')}</p>
        </>
      )}
      {(note || error) && (
        <p className={error && !note ? 'text-xs text-cut' : 'text-xs text-muted'} role="status">
          {note ?? error}
        </p>
      )}
    </section>
  )
}
