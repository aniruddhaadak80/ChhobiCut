import { Eraser, Scissors } from 'lucide-react'
import { applyAutoCut, clearCuts } from '../../app/actions'
import { useEdit } from '../../app/useEdit'
import { useT } from '../../i18n'
import { formatTime } from '../../lib/media'
import { updateProject, useProject } from '../../state/store'
import type { CutSettings } from '../../state/project'
import { Button, SectionLabel, Slider, Toggle } from '../ui'
import { CensorSection } from '../../censor/CensorSection'
import { CleanupSection } from '../../cleanup/CleanupSection'

export function CutsPanel() {
  const t = useT()
  const s = useProject((p) => p.cutSettings)
  const hasWords = useProject((p) => p.words.length > 0)
  const cutWords = useProject((p) => p.words.filter((w) => w.cut).length)
  const edit = useEdit()
  const set = (patch: Partial<CutSettings>, key?: string) => updateProject((p) => ({ ...p, cutSettings: { ...p.cutSettings, ...patch } }), { key })
  const removed = edit.duration - edit.editedDuration
  const pct = edit.duration ? Math.round((removed / edit.duration) * 100) : 0

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-line bg-raised p-4">
        <div className="flex items-baseline justify-between">
          <span className="font-display text-3xl font-semibold tabular-nums">{formatTime(edit.editedDuration, true)}</span>
          <span className="text-sm text-muted tabular-nums">{t('cuts.of', { total: formatTime(edit.duration, true) })}</span>
        </div>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-cut/20">
          <div className="h-full rounded-full bg-sun transition-all" style={{ width: `${100 - pct}%` }} />
        </div>
        <p className="mt-2 text-xs text-muted" data-testid="cut-summary">
          {t('cuts.stats', { pct, count: edit.removed.length })}
          {cutWords ? ` · ${t('cuts.byHand', { count: cutWords })}` : ''}
        </p>
      </div>
      {!hasWords && <p className="text-sm text-muted">{t('cuts.needTranscript')}</p>}
      <section className="space-y-2">
        <SectionLabel>{t('cuts.auto')}</SectionLabel>
        <Toggle label={t('cuts.silences')} checked={s.silences} onChange={(v) => set({ silences: v })} />
        <Toggle label={t('cuts.fillers')} checked={s.fillers} onChange={(v) => set({ fillers: v })} />
      </section>
      <section className="space-y-4">
        <Slider label={t('cuts.minGap')} value={s.minGapSec} min={0.2} max={2} step={0.05} onChange={(v) => set({ minGapSec: v }, 'gap')} format={(v) => `${v.toFixed(2)}s`} />
        <Slider label={t('cuts.pad')} value={s.padSec} min={0} max={0.4} step={0.01} onChange={(v) => set({ padSec: v }, 'pad')} format={(v) => `${Math.round(v * 1000)}ms`} />
      </section>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={applyAutoCut} disabled={!hasWords} data-testid="apply-autocut">
          <Scissors className="size-4" /> {t('cuts.apply')}
        </Button>
        <Button variant="ghost" onClick={clearCuts}>
          <Eraser className="size-4" /> {t('cuts.clear')}
        </Button>
      </div>
      <CleanupSection />
      <CensorSection />
    </div>
  )
}
