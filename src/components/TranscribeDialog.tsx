import { useEffect, useRef, useState } from 'react'
import { Cpu, WandSparkles } from 'lucide-react'
import { MODEL_SIZE_MB, supportedLanguages, type EngineProgress, type ModelSize } from '../engine'
import { runTranscription } from '../app/actions'
import { friendlyErrorKey } from '../app/errors'
import { useT, type MessageKey } from '../i18n'
import { setUi, useUi } from '../state/store'
import { Button, Dialog, SectionLabel, Segmented, Toggle } from './ui'

const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator

export function TranscribeDialog() {
  const t = useT()
  const open = useUi((s) => s.dialog === 'transcribe')
  const [model, setModel] = useState<ModelSize>('base')
  const [language, setLanguage] = useState('')
  const [autoCut, setAutoCut] = useState(true)
  const [progress, setProgress] = useState<EngineProgress | null>(null)
  const [error, setError] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)
  const busy = progress !== null && progress.stage !== 'done'
  const preset = useUi((s) => s.transcribeLanguage)
  // A voice command ("add captions in Bengali") opens the dialog with the language chosen.
  // Adopt it while rendering (not in an effect), then clear the one-shot store value.
  const [adopted, setAdopted] = useState<string | undefined>(undefined)
  if (open && preset && preset !== adopted) {
    setAdopted(preset)
    setLanguage(preset)
  } else if (!preset && adopted !== undefined) {
    setAdopted(undefined)
  }
  useEffect(() => {
    if (open && preset) setUi({ transcribeLanguage: undefined })
  }, [open, preset])

  const close = () => {
    abort.current?.abort()
    setProgress(null)
    setError(null)
    setUi({ dialog: null })
  }

  const start = async () => {
    setError(null)
    abort.current = new AbortController()
    setProgress({ stage: 'download', progress: 0 })
    try {
      await runTranscription({ model, language, autoCut }, setProgress, abort.current.signal)
      setProgress(null)
      setUi({ dialog: null })
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        const key = friendlyErrorKey(e)
        setError(key ? t(key) : t('error.generic', { message: (e as Error).message }))
      }
      setProgress(null)
    }
  }

  const size = MODEL_SIZE_MB[model][hasWebGpu ? 'webgpu' : 'wasm']
  const stageKey = `transcribe.stage.${progress?.stage ?? 'load'}` as MessageKey

  return (
    <Dialog open={open} onClose={close} title={t('transcribe.title')}>
      {busy ? (
        <div className="py-4" aria-live="polite">
          <div className="mb-2 flex items-center justify-between text-sm">
            <span className="font-medium">{t(stageKey) ?? progress?.stage}</span>
            <span className="font-mono text-muted tabular-nums">{Math.round((progress?.progress ?? 0) * 100)}%</span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-raised">
            <div
              className="h-full rounded-full bg-gradient-to-r from-sun via-ember to-rose transition-[width] duration-300"
              style={{ width: `${Math.max(3, (progress?.progress ?? 0) * 100)}%` }}
            />
          </div>
          {progress?.detail && <p className="mt-2 truncate font-mono text-[11px] text-muted">{progress.detail}</p>}
          <div className="mt-6 flex justify-end">
            <Button variant="ghost" onClick={close}>
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <section>
            <SectionLabel>{t('transcribe.model')}</SectionLabel>
            <Segmented<ModelSize>
              label={t('transcribe.model')}
              value={model}
              onChange={setModel}
              options={(['tiny', 'base', 'small'] as const).map((m) => ({
                value: m,
                label: m[0].toUpperCase() + m.slice(1),
                title: t(`transcribe.model.${m}` as MessageKey),
              }))}
            />
            <p className="mt-2 text-xs text-muted">{t(`transcribe.model.${model}` as MessageKey)} · {t('transcribe.firstRun', { size })}</p>
          </section>
          <section>
            <SectionLabel>{t('transcribe.language')}</SectionLabel>
            <select
              aria-label={t('transcribe.language')}
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="h-10 w-full rounded-xl border border-line bg-raised px-3 text-sm"
            >
              <option value="">{t('transcribe.auto')}</option>
              {supportedLanguages.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name}
                </option>
              ))}
            </select>
          </section>
          <Toggle label={t('transcribe.autocut')} checked={autoCut} onChange={setAutoCut} />
          <p className="flex items-center gap-2 text-xs text-muted">
            <Cpu className="size-3.5" aria-hidden /> {t('transcribe.device')} {hasWebGpu ? '· WebGPU ✓' : '· WASM'}
          </p>
          {!hasWebGpu && (
            <p className="rounded-xl bg-sun/15 px-3 py-2 text-xs text-fg" data-testid="no-webgpu">
              {t('transcribe.noGpu')}
            </p>
          )}
          {error && (
            <p role="alert" className="rounded-xl bg-cut/10 px-3 py-2 text-sm text-cut" data-testid="transcribe-error">
              {error}
            </p>
          )}
          <Button variant="primary" size="lg" className="w-full" onClick={start} data-testid="transcribe-start">
            <WandSparkles className="size-4" /> {t('transcribe.start')}
          </Button>
        </div>
      )}
    </Dialog>
  )
}
