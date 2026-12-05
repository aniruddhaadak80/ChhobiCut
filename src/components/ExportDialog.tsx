import { useEffect, useRef, useState } from 'react'
import { BadgeCheck, Download, FileText, Film, RefreshCcw, ShieldCheck } from 'lucide-react'
import {
  applyPreset,
  DEFAULT_EXPORT,
  exportSubtitles,
  exportVideo,
  type ExportFormat,
  type ExportOptions,
  type ExportPresetId,
  type ExportProgress,
  type SubtitleFormat,
} from '../export'
import { gifShortSide } from '../export/presets'
import { useT, type MessageKey } from '../i18n'
import { downloadBlob, formatBytes, safeFileName } from '../lib/media'
import { getMedia } from '../state/media'
import { getProject, setUi, useProject, useUi } from '../state/store'
import { outputSize } from '../render/frame'
import { activeSequence, usesNle } from '../nle/project'
import { pause } from '../app/player'
import { friendlyErrorKey } from '../app/errors'
import { cx } from '../lib/cx'
import { Button, Dialog, SectionLabel, Segmented, Slider, Toggle } from './ui'
import { Confetti } from './Confetti'
import { toast } from '../app/toast'
import { InteropSection } from '../interop/ui/InteropSection'
import { aiToolsFor } from '../trust/project-tools'
import type { ProvenanceManifest } from '../trust/provenance'

type Result = { url: string; blob: Blob; encoder: string; ms: number; format: ExportFormat; extension: string; provenance?: { manifest: ProvenanceManifest; embedded: boolean } }

/** Platform presets shown as cards (GIF and overlay are formats, picked below). */
const PLATFORM_PRESETS: ExportPresetId[] = ['social-30', 'social-60', 'square', 'landscape']
const FORMAT_LABEL: Record<ExportFormat, 'export.format.mp4' | 'export.format.gif' | 'export.format.overlay'> = {
  mp4: 'export.format.mp4',
  gif: 'export.format.gif',
  'webm-overlay': 'export.format.overlay',
}

export function ExportDialog() {
  const t = useT()
  const open = useUi((s) => s.dialog === 'export')
  const name = useProject((p) => p.name)
  const media = useProject((p) => p.media)
  const aspect = useProject((p) => p.reframe.aspect)
  // A multi-track sequence with its own frame shape exports at that shape.
  const seqAspect = useProject((p) => (usesNle(p) ? activeSequence(p).aspect : null))
  const hasWords = useProject((p) => p.words.length > 0)
  const [opts, setOpts] = useState<ExportOptions>({ ...DEFAULT_EXPORT, provenance: true, aiBadge: false })
  const aiTools = useProject((p) => aiToolsFor(p).filter((x) => x.kind === 'ai-model').map((x) => x.model ?? x.tool).join(', '))
  const [preset, setPreset] = useState<ExportPresetId | null>(null)
  const format: ExportFormat = opts.format ?? 'mp4'
  /** Any manual change to a preset's settings turns it into a custom export. */
  const change = (patch: Partial<ExportOptions>) => {
    setPreset(null)
    setOpts((o) => ({ ...o, ...patch }))
  }
  const pickPreset = (id: ExportPresetId) => {
    setPreset(id)
    setOpts((o) => applyPreset({ ...o, format: 'mp4' }, id))
  }
  const pickFormat = (f: ExportFormat) => {
    // GIF and overlay keep the chosen aspect but are their own kind of export.
    if (f !== 'mp4') setPreset(null)
    setOpts((o) => ({ ...o, format: f }))
  }
  const [progress, setProgress] = useState<ExportProgress | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [celebrate, setCelebrate] = useState(0)
  const abort = useRef<AbortController | null>(null)
  /** Start time of the running export, for the elapsed clock and the ETA fallback. */
  const [startedAt, setStartedAt] = useState(0)
  const [now, setNow] = useState(0)
  const running = progress != null
  useEffect(() => {
    if (!running) return
    const id = setInterval(() => setNow(performance.now()), 500)
    return () => clearInterval(id)
  }, [running])

  useEffect(() => () => {
    if (result) URL.revokeObjectURL(result.url)
  }, [result])

  const close = () => {
    abort.current?.abort()
    setProgress(null)
    setError(null)
    setUi({ dialog: null })
  }

  const start = async () => {
    const p = getProject()
    const m = getMedia()
    if (!p || !m) return
    pause()
    setError(null)
    setResult(null)
    abort.current = new AbortController()
    setProgress({ phase: 'prepare', progress: 0 })
    const t0 = performance.now()
    setStartedAt(t0)
    setNow(t0)
    try {
      const { blob, encoder, format: f, extension, provenance } = await exportVideo(p, m.blob, { ...opts, aiBadgeText: t('trust.badge.text') }, setProgress, abort.current.signal)
      setResult({ blob, encoder, format: f, extension, provenance, url: URL.createObjectURL(blob), ms: performance.now() - t0 })
      setCelebrate((n) => n + 1)
      toast(t('export.toast', { size: formatBytes(blob.size), s: ((performance.now() - t0) / 1000).toFixed(1) }), { kind: 'success' })
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        const key = friendlyErrorKey(e)
        setError(key ? t(key) : t('error.generic', { message: (e as Error).message }))
      }
    } finally {
      setProgress(null)
    }
  }

  const subs = (format: SubtitleFormat) => {
    const p = getProject()
    if (!p) return
    const { text, mime } = exportSubtitles(p, format)
    downloadBlob(new Blob([text], { type: mime }), `${safeFileName(p.name)}.${format}`)
  }

  const size = media ? outputSize(seqAspect ?? opts.aspect ?? aspect, media.width, media.height, format === 'gif' ? gifShortSide(opts.quality) : opts.resolution) : null
  const formatName = t(FORMAT_LABEL[format])
  const overall = progress
    ? progress.phase === 'prepare'
      ? 0.01
      : progress.phase === 'audio'
        ? 0.02 + progress.progress * 0.05
        : progress.phase === 'video'
          ? 0.07 + progress.progress * 0.88
          : 0.95 + progress.progress * 0.05
    : 0
  const elapsed = running ? Math.max(0, (now - startedAt) / 1000) : 0
  // Prefer the encoder's own ETA; otherwise extrapolate once there is enough signal.
  const eta = progress?.eta ?? (overall > 0.08 && elapsed > 1.5 ? (elapsed / overall) * (1 - overall) : null)

  return (
    <Dialog open={open} onClose={close} title={t('export.title')} wide>
      {progress ? (
        <div className="py-6" aria-live="polite" data-testid="export-progress">
          <div className="mb-3 flex items-end justify-between">
            <div>
              <div className="font-display text-4xl font-semibold tabular-nums">{Math.round(overall * 100)}%</div>
              <div className="text-sm text-muted">{progress.detail ?? t(`export.phase.${progress.phase}` as MessageKey)}</div>
            </div>
            <div className="text-right font-mono text-xs text-muted tabular-nums" data-testid="export-eta">
              {eta != null ? <div className="text-sm text-fg">{t('export.left', { s: Math.max(1, Math.ceil(eta)) })}</div> : <div>{t('export.estimating')}</div>}
              <div>{t('export.elapsed', { s: Math.floor(elapsed) })}</div>
              {progress.fps != null && <div>{progress.fps.toFixed(0)} fps</div>}
            </div>
          </div>
          <div
            className="h-3 overflow-hidden rounded-full bg-raised"
            role="progressbar"
            aria-label={t('export.title')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(overall * 100)}
          >
            <div
              className="h-full rounded-full bg-[linear-gradient(90deg,#facc15,#f97316,#ec4899,#facc15)] bg-[length:200%_100%] animate-shimmer transition-[width] duration-200"
              style={{ width: `${Math.max(2, overall * 100)}%` }}
            />
          </div>
          <div className="mt-6 flex justify-end">
            <Button variant="ghost" onClick={() => abort.current?.abort()}>
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      ) : result ? (
        <div className="space-y-4" data-testid="export-done">
          <Confetti fire={celebrate} />
          <div className="flex items-center gap-3">
            <div className="grid size-10 place-items-center rounded-full bg-emerald-500/15 text-emerald-500">
              <ShieldCheck className="size-5" />
            </div>
            <div>
              <div className="font-semibold">{t('export.done')}</div>
              <div className="text-xs text-muted">
                {formatBytes(result.blob.size)} · {(result.ms / 1000).toFixed(1)}s · {t('export.via', { encoder: result.encoder === 'webcodecs' ? 'WebCodecs' : 'ffmpeg.wasm' })}
              </div>
            </div>
          </div>
          {result.format === 'gif' ? (
            <img src={result.url} alt={t('export.done')} className="mx-auto max-h-[46vh] rounded-2xl bg-black" />
          ) : (
            <video
              src={result.url}
              controls
              playsInline
              onLoadedMetadata={(e) => (e.currentTarget.currentTime = Math.min(4.5, e.currentTarget.duration / 2))}
              className={cx('mx-auto max-h-[46vh] rounded-2xl', result.format === 'webm-overlay' ? 'bg-[repeating-conic-gradient(#3333_0_25%,transparent_0_50%)] bg-[length:24px_24px]' : 'bg-black')}
            />
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" size="lg" onClick={() => downloadBlob(result.blob, `${safeFileName(name)}.${result.extension}`)} data-testid="download-mp4">
              <Download className="size-4" /> {t('export.download', { format: result.extension.toUpperCase() })}
            </Button>
            {result.provenance && (
              <Button
                size="lg"
                onClick={() => downloadBlob(new Blob([JSON.stringify(result.provenance!.manifest, null, 2)], { type: 'application/json' }), `${safeFileName(name)}.${result.extension}.c2pa.json`)}
                data-testid="download-manifest"
              >
                <BadgeCheck className="size-4" /> {t('trust.downloadManifest')}
              </Button>
            )}
            <Button size="lg" variant="ghost" onClick={() => setResult(null)} data-testid="export-again">
              <RefreshCcw className="size-4" /> {t('export.again')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid gap-6 sm:grid-cols-[1fr_auto]">
          <div className="space-y-5">
            <section className="space-y-3">
              <SectionLabel>{t('export.preset')}</SectionLabel>
              <div role="radiogroup" aria-label={t('export.preset')} className="grid grid-cols-2 gap-2" data-testid="export-presets">
                {PLATFORM_PRESETS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={preset === id}
                    data-testid={`export-preset-${id}`}
                    onClick={() => pickPreset(id)}
                    className={cx(
                      'rounded-xl border px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-sun',
                      preset === id ? 'border-sun bg-sun/10' : 'border-line hover:bg-raised',
                    )}
                  >
                    <div className="text-sm font-medium">{t(`export.preset.${id}` as MessageKey)}</div>
                    <div className="font-mono text-[11px] text-muted">{t(`export.preset.${id}.d` as MessageKey)}</div>
                  </button>
                ))}
              </div>
            </section>
            <section className="space-y-3">
              <SectionLabel>
                <Film className="mr-1 inline size-3.5" /> {t('export.format')}
              </SectionLabel>
              <Segmented
                label={t('export.format')}
                value={format}
                onChange={pickFormat}
                options={(['mp4', 'gif', 'webm-overlay'] as const).map((f) => ({ value: f, label: t(FORMAT_LABEL[f]) }))}
              />
              <p className="text-xs text-muted" data-testid="export-format-hint">
                {t(`${FORMAT_LABEL[format]}.d` as MessageKey)}
              </p>
              {format !== 'gif' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="mb-1.5 text-[13px] text-muted">{t('export.resolution')}</div>
                    <Segmented
                      label={t('export.resolution')}
                      value={String(opts.resolution) as '720' | '1080'}
                      onChange={(v) => change({ resolution: Number(v) as 720 | 1080 })}
                      options={[
                        { value: '720', label: '720p' },
                        { value: '1080', label: '1080p' },
                      ]}
                    />
                  </div>
                  <div>
                    <div className="mb-1.5 text-[13px] text-muted">{t('export.fps')}</div>
                    <Segmented
                      label={t('export.fps')}
                      value={String(opts.fps) as '24' | '30' | '60'}
                      onChange={(v) => change({ fps: Number(v) as 24 | 30 | 60 })}
                      options={[
                        { value: '24', label: '24' },
                        { value: '30', label: '30' },
                        { value: '60', label: '60' },
                      ]}
                    />
                  </div>
                </div>
              )}
              <div data-testid="export-quality">
                <Slider
                  label={t('export.quality')}
                  value={opts.quality ?? 0.5}
                  min={0}
                  max={1}
                  step={0.05}
                  onChange={(v) => change({ quality: v })}
                  format={(v) => `${Math.round(v * 100)}%`}
                />
                <div className="mt-1 flex justify-between text-[11px] text-muted">
                  <span>{t('export.quality.small')}</span>
                  <span>{t('export.quality.best')}</span>
                </div>
                {format === 'gif' && <p className="mt-1 text-[11px] text-muted">{t('export.sizeGif')}</p>}
              </div>
              {format !== 'webm-overlay' && <Toggle label={t('export.burn')} checked={opts.captions} onChange={(v) => change({ captions: v })} />}
              <div data-testid="export-trust">
                <Toggle
                  label={t('trust.credentials')}
                  hint={aiTools ? t('trust.aiUsed', { tools: aiTools }) : t('trust.noAi')}
                  checked={opts.provenance !== false}
                  onChange={(v) => setOpts((o) => ({ ...o, provenance: v }))}
                />
                {format !== 'webm-overlay' && (
                  <Toggle label={t('trust.badge')} hint={t('trust.badge.d')} checked={!!opts.aiBadge} onChange={(v) => setOpts((o) => ({ ...o, aiBadge: v }))} />
                )}
              </div>
              {format !== 'gif' && (
                <div>
                  <div className="mb-1.5 text-[13px] text-muted">{t('export.encoder')}</div>
                  <Segmented
                    label={t('export.encoder')}
                    value={opts.engine}
                    onChange={(v) => setOpts((o) => ({ ...o, engine: v }))}
                    options={[
                      { value: 'auto', label: t('export.encoder.auto') },
                      { value: 'webcodecs', label: 'WebCodecs' },
                      { value: 'ffmpeg', label: 'ffmpeg.wasm' },
                    ]}
                  />
                </div>
              )}
            </section>
            {error && (
              <p role="alert" className="rounded-xl bg-cut/10 px-3 py-2 text-sm text-cut">
                {error}
              </p>
            )}
            <Button variant="primary" size="lg" className="w-full" onClick={start} disabled={!media} data-testid="export-start">
              <Download className="size-4" /> {t('export.start', { format: formatName })} {size && <span className="font-mono text-xs opacity-70">{size.width}×{size.height}</span>}
            </Button>
            <p className="text-center text-xs text-muted">{t('export.noWatermark')}</p>
          </div>
          <section className="space-y-5 sm:w-52 sm:border-l sm:border-line sm:pl-6">
            <div>
            <SectionLabel>
              <FileText className="mr-1 inline size-3.5" /> {t('export.subtitles')}
            </SectionLabel>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-1">
              {(['srt', 'vtt', 'ass', 'json'] as const).map((f) => (
                <Button key={f} size="sm" onClick={() => subs(f)} disabled={!hasWords} data-testid={`export-${f}`}>
                  .{f.toUpperCase()}
                </Button>
              ))}
            </div>
            </div>
            <InteropSection fps={opts.fps} />
          </section>
        </div>
      )}
    </Dialog>
  )
}
