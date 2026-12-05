/** AI panel section: on-device dubbing / voiceover with a consent gate. */
import { useEffect, useMemo, useState } from 'react'
import { AudioLines, Download, Loader2, X } from 'lucide-react'
import { pickTranslationModel, TRANSLATION_TARGETS } from '../ai/translate'
import type { EngineProgress } from '../engine/types'
import { useT } from '../i18n'
import { useProject } from '../state/store'
import { Button, SectionLabel, Slider, Toggle } from '../components/ui'
import { dubProject } from './actions'
import { consentGaps, type DubConsent } from './consent'
import { encodeWavMono } from './fit'
import { isLoopbackUrl } from './ollama'
import { dubSrt, type DubResult } from './pipeline'
import { DUB_LANGS, voicesFor } from './voices'

const LABELS = new Map(TRANSLATION_TARGETS.map((l) => [l.code, l.label]))
const langLabel = (c: string) => LABELS.get(c) ?? (c === 'ro' ? 'Română' : c)

function wavUrl(x: Float32Array, sr: number): string {
  return URL.createObjectURL(new Blob([encodeWavMono(x, sr) as BlobPart], { type: 'audio/wav' }))
}

export function DubSection({ disabled }: { disabled?: boolean }) {
  const t = useT()
  const hasWords = useProject((p) => p.words.length > 0)
  const language = (useProject((p) => p.language ?? 'en') || 'en').split('-')[0]
  const name = useProject((p) => p.name) || 'video'
  const [target, setTarget] = useState(DUB_LANGS.includes('bn') && language !== 'bn' ? 'bn' : 'en')
  const voices = voicesFor(target)
  const [voiceId, setVoiceId] = useState<string>('')
  const voice = voices.find((v) => v.id === voiceId) ?? voices[0] ?? null
  const [duck, setDuck] = useState(0.15)
  const [useOllama, setUseOllama] = useState(false)
  const [ollamaUrl, setOllamaUrl] = useState('http://localhost:11434')
  const [ollamaModel, setOllamaModel] = useState('qwen2.5:3b')
  const [consent, setConsent] = useState<DubConsent>({ rights: false, disclose: false, nonCommercial: false })
  const [job, setJob] = useState<{ abort: AbortController; progress: EngineProgress | null } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<(DubResult & { mixUrl: string; voiceUrl: string; srtUrl: string }) | null>(null)

  useEffect(
    () => () => {
      if (result) [result.mixUrl, result.voiceUrl, result.srtUrl].forEach((u) => URL.revokeObjectURL(u))
    },
    [result],
  )

  const needsTranslation = target !== language
  const translator = needsTranslation ? pickTranslationModel(language, target) : null
  const ollamaOk = useOllama && isLoopbackUrl(ollamaUrl) && ollamaModel.trim().length > 0
  const canTranslate = !needsTranslation || ollamaOk || (!useOllama && !!translator)
  const gaps = voice ? consentGaps(consent, voice) : ['rights']
  const busy = job !== null
  const ready = hasWords && !!voice && canTranslate && gaps.length === 0 && !busy && !disabled

  const stageText = useMemo(() => {
    const p = job?.progress
    const stageKey = p?.stage === 'translate' ? 'dub.stage.translate' : p?.stage === 'speak' ? 'dub.stage.speak' : p?.stage === 'mix' ? 'dub.stage.mix' : 'dub.stage.download'
    return t('dub.running', { stage: t(stageKey), pct: p ? `${Math.round(p.progress * 100)}%` : '' })
  }, [job, t])

  const start = async () => {
    if (!voice) return
    const abort = new AbortController()
    setError(null)
    setResult(null)
    setJob({ abort, progress: null })
    try {
      const r = await dubProject({
        target,
        voice,
        consent,
        duck,
        ollama: useOllama ? { url: ollamaUrl.trim(), model: ollamaModel.trim() } : null,
        signal: abort.signal,
        onProgress: (progress) => setJob((j) => (j ? { ...j, progress } : j)),
      })
      setResult({
        ...r,
        mixUrl: wavUrl(r.mix, r.sampleRate),
        voiceUrl: wavUrl(r.track, r.sampleRate),
        srtUrl: URL.createObjectURL(new Blob([dubSrt(r.lines)], { type: 'application/x-subrip' })),
      })
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError((e as Error).message)
    } finally {
      setJob(null)
    }
  }

  const check = (key: keyof DubConsent, label: string) => (
    <label className="flex items-start gap-2 text-xs">
      <input
        type="checkbox"
        className="mt-0.5 size-4 accent-sun"
        checked={!!consent[key]}
        onChange={(e) => setConsent((c) => ({ ...c, [key]: e.target.checked }))}
        data-testid={`dub-consent-${key}`}
      />
      <span>{label}</span>
    </label>
  )

  const base = `${name.replace(/\.[^.]+$/, '')}.${target}`
  return (
    <section className="space-y-3" data-testid="dub-section">
      <SectionLabel>{t('dub.title')}</SectionLabel>
      <p className="text-xs text-muted">{t('dub.intro')}</p>
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1 text-xs text-muted">
          <span>{t('dub.target')}</span>
          <select
            value={target}
            onChange={(e) => {
              setTarget(e.target.value)
              setVoiceId('')
            }}
            className="w-full rounded-lg border border-line bg-raised px-2 py-1.5 text-sm text-fg"
            data-testid="dub-target"
          >
            {DUB_LANGS.map((c) => (
              <option key={c} value={c}>
                {langLabel(c)}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs text-muted">
          <span>{t('dub.voice')}</span>
          <select
            value={voice?.id ?? ''}
            onChange={(e) => setVoiceId(e.target.value)}
            className="w-full rounded-lg border border-line bg-raised px-2 py-1.5 text-sm text-fg"
            data-testid="dub-voice"
          >
            {voices.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="text-xs text-muted">{voice ? t('dub.voiceInfo', { licence: voice.licence, mb: voice.sizeMB }) : t('dub.noVoice')}</p>
      {needsTranslation && !useOllama && !translator && <p className="text-xs text-cut">{t('dub.noTranslator')}</p>}
      <Slider label={t('dub.duck')} value={duck} min={0} max={1} step={0.05} onChange={setDuck} format={(v) => `${Math.round(v * 100)}%`} />
      {needsTranslation && (
        <Toggle label={t('dub.ollama')} hint={t('dub.ollama.hint')} checked={useOllama} onChange={setUseOllama} />
      )}
      {needsTranslation && useOllama && (
        <div className="grid grid-cols-2 gap-2">
          <input
            aria-label={t('dub.ollama.url')}
            value={ollamaUrl}
            onChange={(e) => setOllamaUrl(e.target.value)}
            aria-invalid={!isLoopbackUrl(ollamaUrl)}
            className="rounded-lg border border-line bg-raised px-2 py-1.5 font-mono text-xs"
          />
          <input
            aria-label={t('dub.ollama.model')}
            value={ollamaModel}
            onChange={(e) => setOllamaModel(e.target.value)}
            className="rounded-lg border border-line bg-raised px-2 py-1.5 font-mono text-xs"
          />
        </div>
      )}
      <fieldset className="space-y-2 rounded-xl border border-line p-3">
        <legend className="px-1 text-xs font-semibold">{t('dub.consent.title')}</legend>
        {check('rights', t('dub.consent.rights'))}
        {check('disclose', t('dub.consent.disclose'))}
        {voice?.nonCommercial && check('nonCommercial', t('dub.consent.nc', { licence: voice.licence }))}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button disabled={!ready} onClick={start} data-testid="dub-run">
          <AudioLines className="size-4" /> {t('dub.run')}
        </Button>
      </div>
      {job && (
        <div className="flex items-center gap-3 rounded-xl border border-line px-3 py-2 text-xs" role="status" data-testid="dub-progress">
          <Loader2 className="size-4 animate-spin text-sun" />
          <span className="flex-1 text-muted">{stageText}</span>
          <button type="button" className="text-muted hover:text-fg" onClick={() => job.abort.abort()} aria-label={t('common.cancel')}>
            <X className="size-4" />
          </button>
        </div>
      )}
      {error && <p className="rounded-lg bg-cut/10 px-3 py-2 text-xs text-cut">{error}</p>}
      {result && (
        <div className="space-y-2 rounded-xl border border-line p-3" data-testid="dub-result">
          <p className="text-xs">{t('dub.done', { lines: result.lines.length, fast: result.lines.filter((l) => l.rate > 1).length })}</p>
          <audio controls src={result.mixUrl} aria-label={t('dub.preview')} className="w-full" />
          <div className="flex flex-wrap gap-3 text-xs">
            <a className="inline-flex items-center gap-1 underline" href={result.mixUrl} download={`${base}.dub.wav`}>
              <Download className="size-3.5" /> {t('dub.downloadMix')}
            </a>
            <a className="inline-flex items-center gap-1 underline" href={result.voiceUrl} download={`${base}.voice.wav`}>
              <Download className="size-3.5" /> {t('dub.downloadVoice')}
            </a>
            <a className="inline-flex items-center gap-1 underline" href={result.srtUrl} download={`${base}.dub.srt`}>
              <Download className="size-3.5" /> {t('dub.downloadSrt')}
            </a>
          </div>
        </div>
      )}
    </section>
  )
}
