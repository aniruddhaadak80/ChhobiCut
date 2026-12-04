import { Crosshair } from 'lucide-react'
import { useT } from '../../i18n'
import { ASPECTS, type AspectId, type Reframe } from '../../render/frame'
import { updateProject, useProject } from '../../state/store'
import { Button, SectionLabel, Segmented, Slider } from '../ui'
import { cx } from '../../lib/cx'

export function FormatPanel() {
  const t = useT()
  const r = useProject((p) => p.reframe)
  const set = (patch: Partial<Reframe>, key?: string) => updateProject((p) => ({ ...p, reframe: { ...p.reframe, ...patch } }), { key })
  return (
    <div className="space-y-6">
      <section>
        <SectionLabel>{t('format.aspect')}</SectionLabel>
        <div className="grid grid-cols-5 gap-2" role="radiogroup" aria-label={t('format.aspect')}>
          {ASPECTS.map((a) => {
            const ratio = a.ratio ?? 1.4
            const active = r.aspect === a.id
            return (
              <button
                key={a.id}
                type="button"
                role="radio"
                aria-checked={active}
                data-testid={`aspect-${a.id}`}
                onClick={() => set({ aspect: a.id as AspectId })}
                className={cx(
                  'flex flex-col items-center gap-2 rounded-xl border py-3 text-[11px] font-medium transition-all',
                  active ? 'border-sun bg-sun/10 text-fg' : 'border-line text-muted hover:text-fg',
                )}
              >
                <span
                  className={cx('rounded-[4px] border-2', active ? 'border-sun' : 'border-current', a.ratio === null && 'border-dashed')}
                  style={{ width: ratio >= 1 ? 30 : 30 * ratio, height: ratio >= 1 ? 30 / ratio : 30 }}
                />
                {a.label}
              </button>
            )
          })}
        </div>
      </section>
      <section className="space-y-3">
        <SectionLabel>{t('format.fit')}</SectionLabel>
        <Segmented
          label={t('format.fit')}
          value={r.fit}
          onChange={(v) => set({ fit: v })}
          options={[
            { value: 'fill', label: t('format.fill') },
            { value: 'blur', label: t('format.blur') },
          ]}
        />
      </section>
      <section className="space-y-4">
        <SectionLabel>{t('format.crop')}</SectionLabel>
        <Slider label={t('format.zoom')} value={r.zoom} min={1} max={3} onChange={(v) => set({ zoom: v }, 'zoom')} format={(v) => `${v.toFixed(2)}×`} />
        <Slider label={t('format.x')} value={r.x} min={0} max={1} onChange={(v) => set({ x: v }, 'x')} format={(v) => `${Math.round(v * 100)}%`} />
        <Slider label={t('format.y')} value={r.y} min={0} max={1} onChange={(v) => set({ y: v }, 'y')} format={(v) => `${Math.round(v * 100)}%`} />
        <div className="flex items-center justify-between">
          <p className="text-xs text-muted">{t('format.dragHint')}</p>
          <Button size="sm" variant="ghost" onClick={() => set({ x: 0.5, y: 0.5, zoom: 1 })}>
            <Crosshair className="size-3.5" /> {t('format.center')}
          </Button>
        </div>
      </section>
    </div>
  )
}
