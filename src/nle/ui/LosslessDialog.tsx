import { useEffect, useId, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Magnet, Plus, Trash2 } from 'lucide-react'
import { toast } from '../../app/toast'
import { useT } from '../../i18n'
import { downloadBlob, formatTime, safeFileName } from '../../lib/media'
import { getMedia } from '../../state/media'
import { uiStore, useProject } from '../../state/store'
import { Button, Dialog } from '../../components/ui'
import {
  chaptersFor,
  chaptersToFfmetadata,
  chaptersToVtt,
  chaptersToYouTube,
  concatLossless,
  containerSupports,
  cutSegments,
  keyframeWarning,
  probeLossless,
  snapToKeyframe,
  type LosslessContainer,
  type LosslessProbe,
  type LosslessResult,
  type LosslessSegment,
} from '../lossless'
import { nid } from '../model'
import { setNleUi, useNleUi } from '../state'

const CONTAINERS: LosslessContainer[] = ['mp4', 'mov', 'mkv', 'webm']

/** LosslessCut-style segment list: cut / merge / remux without re-encoding, and export chapters. */
export function LosslessDialog() {
  const t = useT()
  const open = useNleUi((s) => s.dialog === 'lossless')
  const close = () => setNleUi({ dialog: null })
  return (
    <Dialog open={open} onClose={close} title={t('ll.title')} wide>
      {open && <LosslessBody />}
    </Dialog>
  )
}

function LosslessBody() {
  const t = useT()
  const name = useProject((p) => p.name)
  const [file, setFile] = useState<{ blob: Blob; name: string } | null>(() => {
    const m = getMedia()
    return m ? { blob: m.blob, name } : null
  })
  const [probe, setProbe] = useState<LosslessProbe | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [segments, setSegments] = useState<LosslessSegment[]>([])
  const [mode, setMode] = useState<'merge' | 'separate'>('merge')
  const [container, setContainer] = useState<LosslessContainer>('mp4')
  const [busy, setBusy] = useState<number | null>(null)
  const [last, setLast] = useState<LosslessResult | null>(null)
  const pickRef = useRef<HTMLInputElement>(null)
  const abort = useRef<AbortController | null>(null)
  const ids = useId()

  useEffect(() => {
    if (!file) return
    let live = true
    probeLossless(file.blob)
      .then((p) => {
        if (!live) return
        setProbe(p)
        setContainer(p.suggested)
        setSegments((s) => (s.length ? s : [{ id: nid('mrk'), start: 0, end: Math.round(p.duration * 1000) / 1000, name: '' }]))
      })
      .catch((e: Error) => live && setError(e.message))
    return () => {
      live = false
    }
  }, [file])
  useEffect(() => () => abort.current?.abort(), [])

  // Source time of the main video under the playhead (the lossless cut works on the file itself).
  const playhead = () => uiStore.get().time
  const patch = (id: string, p: Partial<LosslessSegment>) => setSegments((s) => s.map((x) => (x.id === id ? { ...x, ...p } : x)))
  const dur = probe?.duration ?? 0
  const clampT = (v: number) => Math.max(0, Math.min(dur, Math.round(v * 1000) / 1000))

  const run = async () => {
    if (!file || !probe) return
    const list = segments.filter((s) => s.enabled !== false && s.end > s.start)
    if (!list.length) return
    const ctrl = new AbortController()
    abort.current = ctrl
    setBusy(0)
    try {
      const base = safeFileName(file.name.replace(/\.[^.]+$/, '') || 'video')
      if (mode === 'merge') {
        const r = await concatLossless(
          list.map((s) => ({ blob: file.blob, start: s.start, end: s.end })),
          { container, onProgress: setBusy, signal: ctrl.signal },
        )
        setLast(r)
        downloadBlob(r.blob, `${base}-lossless.${r.container}`)
        toast(t('ll.done', { count: 1 }), { kind: 'success' })
      } else {
        const rs = await cutSegments(file.blob, list, { container, onProgress: setBusy, signal: ctrl.signal })
        rs.forEach((r, i) => downloadBlob(r.blob, `${base}-${String(i + 1).padStart(2, '0')}${list[i].name ? `-${safeFileName(list[i].name ?? '')}` : ''}.${r.container}`))
        setLast(null)
        toast(t('ll.done', { count: rs.length }), { kind: 'success' })
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError((e as Error).message)
    } finally {
      setBusy(null)
      abort.current = null
    }
  }

  const chapters = (kind: 'vtt' | 'ffmeta' | 'youtube') => {
    const ch = chaptersFor(segments, last ?? undefined)
    const base = safeFileName(file?.name.replace(/\.[^.]+$/, '') || 'video')
    const [text, ext, mime] =
      kind === 'vtt' ? [chaptersToVtt(ch), 'chapters.vtt', 'text/vtt'] : kind === 'ffmeta' ? [chaptersToFfmetadata(ch), 'ffmetadata.txt', 'text/plain'] : [chaptersToYouTube(ch), 'youtube-chapters.txt', 'text/plain']
    downloadBlob(new Blob([text], { type: mime }), `${base}.${ext}`)
  }

  return (
    <div className="space-y-4 text-sm" data-testid="lossless-dialog">
      <p className="text-muted">{t('ll.subtitle')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-muted">{t('ll.source')}</span>
        <span className="max-w-64 truncate rounded-full bg-raised px-3 py-1 font-mono text-xs" data-testid="lossless-file">
          {file?.name ?? '—'}
        </span>
        <Button size="sm" variant="ghost" onClick={() => pickRef.current?.click()}>
          {t('ll.pickFile')}
        </Button>
        <input
          ref={pickRef}
          type="file"
          accept="video/*,audio/*"
          className="hidden"
          data-testid="lossless-input"
          aria-label={t('ll.pickFile')}
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) {
              setSegments([])
              setLast(null)
              setProbe(null)
              setError(null)
              setFile({ blob: f, name: f.name })
            }
          }}
        />
      </div>
      {error && (
        <p role="alert" className="rounded-lg bg-cut/10 px-3 py-2 text-xs text-cut">
          {error}
        </p>
      )}
      {!probe && !error && <p className="text-xs text-muted">{t('ll.probing')}</p>}
      {probe && (
        <>
          <p className="font-mono text-xs text-muted" data-testid="lossless-info" data-keyframes={probe.keyframes.length}>
            {t('ll.info', { codecs: [probe.videoCodec, probe.audioCodec].filter(Boolean).join(' + ') || '?', keyframes: probe.keyframes.length, duration: formatTime(probe.duration, true) })}
          </p>
          <div className="flex items-center justify-between">
            <h3 className="font-semibold">{t('ll.segments')}</h3>
            <Button
              size="sm"
              onClick={() => {
                const at = clampT(playhead())
                setSegments((s) => [...s, { id: nid('mrk'), start: at, end: clampT(at + 5), name: '' }])
              }}
              data-testid="lossless-add"
            >
              <Plus className="size-3.5" />
              {t('ll.addSegment')}
            </Button>
          </div>
          {!segments.length && <p className="text-xs text-muted">{t('ll.noSegments')}</p>}
          <ol className="max-h-72 space-y-2 overflow-y-auto pr-1">
            {segments.map((s, i) => {
              const warn = keyframeWarning(probe.keyframes, s)
              return (
                <li key={s.id} className="rounded-xl border border-line bg-raised/50 p-2.5" data-testid="lossless-segment">
                  <div className="flex flex-wrap items-end gap-2">
                    <input
                      type="checkbox"
                      checked={s.enabled !== false}
                      onChange={(e) => patch(s.id, { enabled: e.target.checked })}
                      aria-label={t('ll.enabled')}
                      className="mb-2 size-4 accent-sun"
                    />
                    <span className="mb-1.5 w-5 font-mono text-xs text-muted">{i + 1}</span>
                    <NumField id={`${ids}-s${i}`} label={t('ll.start')} value={s.start} onChange={(v) => patch(s.id, { start: clampT(v) })} testId="lossless-start" />
                    <NumField id={`${ids}-e${i}`} label={t('ll.end')} value={s.end} onChange={(v) => patch(s.id, { end: clampT(v) })} testId="lossless-end" />
                    <div className="flex min-w-32 flex-1 flex-col gap-1">
                      <label htmlFor={`${ids}-n${i}`} className="text-[11px] text-muted">
                        {t('ll.name')}
                      </label>
                      <input id={`${ids}-n${i}`} value={s.name ?? ''} maxLength={200} onChange={(e) => patch(s.id, { name: e.target.value })} className="h-8 rounded-lg border border-line bg-surface px-2 text-xs" />
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => patch(s.id, { start: clampT(playhead()) })}>
                      {t('ll.setStart')}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => patch(s.id, { end: clampT(playhead()) })}>
                      {t('ll.setEnd')}
                    </Button>
                    <button type="button" aria-label={t('ll.remove')} title={t('ll.remove')} className="mb-0.5 grid size-8 place-items-center rounded-lg text-muted hover:bg-raised hover:text-cut" onClick={() => setSegments((x) => x.filter((y) => y.id !== s.id))}>
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                  {warn ? (
                    <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-amber-700 dark:text-amber-300" data-testid="lossless-warning">
                      <AlertTriangle className="size-3.5" aria-hidden />
                      {t('ll.warnKeyframe', { shift: warn.shift.toFixed(2), at: warn.actualStart.toFixed(2) })}
                      <button type="button" className="inline-flex items-center gap-1 rounded-full bg-raised px-2 py-0.5 font-medium text-fg hover:bg-line" onClick={() => patch(s.id, { start: snapToKeyframe(probe.keyframes, s.start) })} data-testid="lossless-snap">
                        <Magnet className="size-3" aria-hidden />
                        {t('ll.snap')}
                      </button>
                    </p>
                  ) : (
                    probe.keyframes.length > 0 && (
                      <p className="mt-2 flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-300" data-testid="lossless-ok">
                        <CheckCircle2 className="size-3.5" aria-hidden />
                        {t('ll.onKeyframe')}
                      </p>
                    )
                  )}
                </li>
              )
            })}
          </ol>
          <div className="flex flex-wrap items-center gap-3">
            <fieldset className="flex items-center gap-2">
              <legend className="sr-only">{t('ll.mode')}</legend>
              {(['merge', 'separate'] as const).map((m) => (
                <label key={m} className="flex items-center gap-1.5 text-xs">
                  <input type="radio" name={`${ids}-mode`} checked={mode === m} onChange={() => setMode(m)} className="accent-sun" />
                  {t(m === 'merge' ? 'll.mode.merge' : 'll.mode.separate')}
                </label>
              ))}
            </fieldset>
            <label className="flex items-center gap-1.5 text-xs" htmlFor={`${ids}-c`}>
              {t('ll.container')}
            </label>
            <select id={`${ids}-c`} value={container} onChange={(e) => setContainer(e.target.value as LosslessContainer)} className="h-8 rounded-lg border border-line bg-raised px-2 text-xs" data-testid="lossless-container">
              {CONTAINERS.filter((c) => containerSupports(c, probe.videoCodec, probe.audioCodec)).map((c) => (
                <option key={c} value={c}>
                  {c.toUpperCase()}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
            <Button variant="primary" onClick={run} disabled={busy !== null || !segments.some((s) => s.enabled !== false && s.end > s.start)} data-testid="lossless-export">
              {busy !== null ? `${t('ll.exporting')} ${Math.round(busy * 100)}%` : t('ll.export')}
            </Button>
            <span className="ml-auto text-xs text-muted">{t('ll.chapters')}</span>
            <Button size="sm" variant="ghost" onClick={() => chapters('vtt')} data-testid="lossless-chapters-vtt">
              {t('ll.chapters.vtt')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => chapters('ffmeta')}>
              {t('ll.chapters.ffmeta')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => chapters('youtube')}>
              {t('ll.chapters.youtube')}
            </Button>
          </div>
        </>
      )}
    </div>
  )
}

function NumField({ id, label, value, onChange, testId }: { id: string; label: string; value: number; onChange: (v: number) => void; testId: string }) {
  return (
    <div className="flex w-24 flex-col gap-1">
      <label htmlFor={id} className="text-[11px] text-muted">
        {label}
      </label>
      <input
        id={id}
        type="number"
        step={0.01}
        min={0}
        value={value}
        data-testid={testId}
        onChange={(e) => {
          const v = Number(e.target.value)
          if (Number.isFinite(v)) onChange(v)
        }}
        className="h-8 rounded-lg border border-line bg-surface px-2 font-mono text-xs"
      />
    </div>
  )
}
