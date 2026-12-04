import { ShieldAlert } from 'lucide-react'
import { useEdit } from '../app/useEdit'
import { seek } from '../app/player'
import { useT, type MessageKey } from '../i18n'
import { setUi, useProject } from '../state/store'
import { SectionLabel, Segmented, Toggle } from '../components/ui'
import { CENSOR_MODES, censorOf, maskWord } from './index'
import { setCensor, toggleWordCensor } from './actions'

/** Cuts panel → Profanity filter: on/off, bleep / mute / asterisks / both, and the censored words. */
export function CensorSection() {
  const t = useT()
  const censor = useProject((p) => p.censor)
  const words = useProject((p) => p.words)
  const edit = useEdit()
  const cs = censorOf({ censor })
  const list = words.filter((w) => edit.censored.has(w.id))
  return (
    <section className="space-y-3" data-testid="censor-section">
      <SectionLabel>{t('censor.title')}</SectionLabel>
      <Toggle label={t('censor.enable')} hint={t('censor.hint')} checked={cs.enabled} onChange={(enabled) => setCensor({ enabled })} />
      {cs.enabled && (
        <>
          <Segmented
            label={t('censor.mode')}
            value={cs.mode}
            onChange={(mode) => setCensor({ mode })}
            options={CENSOR_MODES.map((m) => ({ value: m, label: t(`censor.mode.${m}` as MessageKey), title: t(`censor.mode.${m}.d` as MessageKey) }))}
          />
          <p className="text-xs text-muted" data-testid="censor-count">
            {t('censor.count', { count: list.length })}
          </p>
          {list.length > 0 && (
            <div className="flex flex-wrap gap-1.5" data-testid="censor-list">
              {list.map((w) => (
                <span key={w.id} className="inline-flex items-center gap-1 rounded-full bg-cut/10 py-0.5 pl-2 pr-0.5 text-xs text-cut">
                  <button
                    type="button"
                    onClick={() => {
                      setUi({ selectedWordId: w.id })
                      seek(w.start + 0.001)
                    }}
                  >
                    {maskWord(w.text)}
                  </button>
                  <button
                    type="button"
                    className="grid size-5 place-items-center rounded-full hover:bg-cut/20"
                    aria-label={t('censor.allow', { word: maskWord(w.text) })}
                    title={t('censor.allow', { word: maskWord(w.text) })}
                    onClick={() => toggleWordCensor(w.id)}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          <p className="flex items-center gap-1.5 text-[11px] text-muted">
            <ShieldAlert className="size-3.5 shrink-0" aria-hidden /> {t('censor.wordHint')}
          </p>
        </>
      )}
    </section>
  )
}
