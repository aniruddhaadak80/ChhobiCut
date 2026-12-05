import { useId, useState } from 'react'
import { BarChart3, Clock, Hash, Highlighter, Keyboard, MessageSquareQuote, PanelTop, Rows3, Sparkle, Trash2, Type, type LucideIcon } from 'lucide-react'
import { useT, type MessageKey } from '../../i18n'
import { seek } from '../../app/player'
import { useEdit } from '../../app/useEdit'
import { editedToSourceTime, sourceToEditedTime } from '../../engine/cutlist'
import { formatTime } from '../../lib/media'
import { useProject, useUi } from '../../state/store'
import { ColorField, SectionLabel, Segmented, Slider } from '../../components/ui'
import { cx } from '../../lib/cx'
import { addItem, removeItem, updateItem } from '../actions'
import { freeY, MOTION_FONTS, newItem, parseSeries, seriesToText } from '../defaults'
import { getPack } from '../packs'
import { motionOf, TEMPLATE_KINDS, type DigitSystem, type Grouping, type MotionItem, type TemplateKind } from '../types'

const ICONS: Record<TemplateKind, LucideIcon> = {
  'title-card': PanelTop,
  'lower-third': Rows3,
  callout: MessageSquareQuote,
  'progress-steps': Clock,
  'word-pop': Sparkle,
  typewriter: Keyboard,
  highlight: Highlighter,
  counter: Hash,
  'stat-card': Type,
  'chart-race': BarChart3,
}

const inputCls = 'w-full rounded-xl border border-line bg-raised px-3 py-2 text-sm text-fg placeholder:text-muted focus-visible:outline-2 focus-visible:outline-sun'

export function GraphicsTab() {
  const t = useT()
  const motion = useProject((p) => p.motion)
  const m = motionOf({ motion })
  const edit = useEdit()
  const time = useUi((s) => s.time)
  const playhead = sourceToEditedTime(time, edit.kept) ?? 0
  const [selected, setSelected] = useState<string | null>(null)
  const sel = m.items.find((i) => i.id === selected) ?? null
  const pack = m.packId ? getPack(m.packId) : undefined

  const add = (kind: TemplateKind) => {
    const font = MOTION_FONTS.find((f) => f.family === pack?.font) ?? MOTION_FONTS[0]
    const item = newItem(kind, Math.min(playhead, Math.max(0, edit.editedDuration - 0.5)), pack?.palette, font)
    if (kind === 'progress-steps') {
      item.start = 0
      item.duration = Math.max(1, edit.editedDuration || item.duration)
    } else item.y = freeY(m.items, kind, item.start, item.duration, item.y)
    addItem(item)
    setSelected(item.id)
  }

  return (
    <div className="space-y-5">
      <section className="space-y-2">
        <SectionLabel>{t('motion.graphics.title')}</SectionLabel>
        <p className="text-[11px] text-muted">{t('motion.graphics.hint')}</p>
        <div className="grid grid-cols-2 gap-1.5">
          {TEMPLATE_KINDS.map((k) => {
            const Icon = ICONS[k]
            const name = t(`motion.kind.${k}` as MessageKey)
            return (
              <button
                key={k}
                type="button"
                data-testid={`motion-add-${k}`}
                aria-label={t('motion.graphics.add', { name })}
                onClick={() => add(k)}
                className="flex items-center gap-2 rounded-xl border border-line bg-raised/50 px-2.5 py-2 text-left text-[13px] hover:border-fg/30 focus-visible:outline-2 focus-visible:outline-sun"
              >
                <Icon className="size-4 shrink-0 text-sun" aria-hidden />
                <span className="truncate">{name}</span>
              </button>
            )
          })}
        </div>
      </section>

      <section className="space-y-2">
        {m.items.length === 0 ? (
          <p className="text-xs text-muted">{t('motion.graphics.empty')}</p>
        ) : (
          <ul className="space-y-1" data-testid="motion-items">
            {m.items.map((i) => {
              const name = t(`motion.kind.${i.kind}` as MessageKey)
              return (
                <li key={i.id} className={cx('flex items-center gap-1 rounded-xl border px-1', i.id === selected ? 'border-sun' : 'border-line')}>
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-2 px-1.5 py-1.5 text-left text-[13px]"
                    aria-pressed={i.id === selected}
                    aria-label={t('motion.graphics.seek', { name })}
                    onClick={() => {
                      setSelected(i.id === selected ? null : i.id)
                      seek(editedToSourceTime(i.start + Math.min(0.8, i.duration / 2), edit.kept))
                    }}
                  >
                    <span className="font-mono text-[11px] tabular-nums text-muted">{formatTime(i.start)}</span>
                    <span className="shrink-0 font-medium">{name}</span>
                    <span className="truncate text-muted">{i.text.replace(/\*/g, '')}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={t('motion.graphics.remove', { name })}
                    onClick={() => removeItem(i.id)}
                    className="rounded-lg p-1.5 text-muted hover:bg-raised hover:text-cut"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {sel && <ItemEditor key={sel.id} item={sel} max={Math.max(1, edit.editedDuration)} />}
    </div>
  )
}

function TextField({ label, value, onChange, multiline, testId }: { label: string; value: string; onChange: (v: string) => void; multiline?: boolean; testId?: string }) {
  const id = useId()
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-[13px] text-muted">
        {label}
      </label>
      {multiline ? (
        <textarea id={id} rows={4} className={cx(inputCls, 'font-mono text-xs')} value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId} />
      ) : (
        <input id={id} type="text" className={inputCls} value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId} />
      )}
    </div>
  )
}

function NumberField({ label, value, onChange, step = 1 }: { label: string; value: number; onChange: (v: number) => void; step?: number }) {
  const id = useId()
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-[13px] text-muted">
        {label}
      </label>
      <input
        id={id}
        type="number"
        step={step}
        className={inputCls}
        value={Number.isFinite(value) ? value : 0}
        onChange={(e) => {
          const v = Number(e.target.value)
          if (Number.isFinite(v)) onChange(v)
        }}
      />
    </div>
  )
}

function ItemEditor({ item, max }: { item: MotionItem; max: number }) {
  const t = useT()
  const set = (patch: Partial<MotionItem>, key?: string) => updateItem(item.id, patch, key ?? `motion-${item.id}`)
  const numeric = item.kind === 'counter' || item.kind === 'stat-card' || item.kind === 'chart-race'
  // The editor is keyed by item id, so this local draft resets when another item is selected.
  const [seriesText, setSeriesText] = useState(() => seriesToText(item.series ?? []))
  const fontId = useId()
  return (
    <section className="space-y-3 rounded-2xl border border-line p-3" data-testid="motion-editor">
      <SectionLabel>{t(`motion.kind.${item.kind}` as MessageKey)}</SectionLabel>
      {item.kind !== 'progress-steps' && <TextField label={t('motion.field.text')} value={item.text} onChange={(v) => set({ text: v })} testId="motion-text" />}
      {['title-card', 'lower-third', 'callout', 'counter', 'stat-card', 'chart-race'].includes(item.kind) && (
        <TextField label={t('motion.field.subtext')} value={item.subtext} onChange={(v) => set({ subtext: v })} />
      )}
      {item.kind === 'progress-steps' && (
        <TextField label={t('motion.field.steps')} value={(item.steps ?? []).join(', ')} onChange={(v) => set({ steps: v.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 8) })} />
      )}
      {item.kind === 'chart-race' && (
        <TextField
          label={t('motion.field.series')}
          value={seriesText}
          multiline
          onChange={(v) => {
            setSeriesText(v)
            const s = parseSeries(v)
            if (s.length) set({ series: s })
          }}
        />
      )}
      {numeric && item.kind !== 'chart-race' && (
        <div className="grid grid-cols-2 gap-2">
          <NumberField label={t('motion.field.value')} value={item.value ?? 0} onChange={(v) => set({ value: v })} step={1} />
          <NumberField label={t('motion.field.from')} value={item.from ?? 0} onChange={(v) => set({ from: v })} />
          <TextField label={t('motion.field.prefix')} value={item.prefix ?? ''} onChange={(v) => set({ prefix: v.slice(0, 4) })} />
          <TextField label={t('motion.field.suffix')} value={item.suffix ?? ''} onChange={(v) => set({ suffix: v.slice(0, 8) })} />
          <NumberField label={t('motion.field.decimals')} value={item.decimals ?? 0} onChange={(v) => set({ decimals: Math.max(0, Math.min(3, Math.round(v))) })} />
          {item.kind === 'stat-card' && <NumberField label={t('motion.field.delta')} value={item.delta ?? 0} onChange={(v) => set({ delta: v })} step={0.1} />}
        </div>
      )}
      {numeric && (
        <>
          <Segmented<DigitSystem>
            label={t('motion.field.digits')}
            value={item.digits ?? 'latin'}
            onChange={(v) => set({ digits: v })}
            options={(['latin', 'bengali', 'devanagari'] as const).map((v) => ({ value: v, label: t(`motion.digits.${v}`) }))}
          />
          <Segmented<Grouping>
            label={t('motion.field.grouping')}
            value={item.grouping ?? 'intl'}
            onChange={(v) => set({ grouping: v })}
            options={(['intl', 'indian', 'none'] as const).map((v) => ({ value: v, label: t(`motion.grouping.${v}`) }))}
          />
        </>
      )}
      <Slider label={t('motion.field.start')} value={item.start} min={0} max={max} step={0.05} onChange={(v) => set({ start: v })} format={(v) => formatTime(v, true)} />
      <Slider label={t('motion.field.duration')} value={item.duration} min={0.5} max={Math.max(1, Math.min(60, max))} step={0.1} onChange={(v) => set({ duration: v })} format={(v) => `${v.toFixed(1)} s`} />
      <Slider label={t('motion.field.x')} value={item.x} min={0} max={1} onChange={(v) => set({ x: v })} format={(v) => `${Math.round(v * 100)}%`} />
      <Slider label={t('motion.field.y')} value={item.y} min={0} max={1} onChange={(v) => set({ y: v })} format={(v) => `${Math.round(v * 100)}%`} />
      <Slider label={t('motion.field.scale')} value={item.scale} min={0.4} max={2.5} onChange={(v) => set({ scale: v })} format={(v) => `${v.toFixed(2)}×`} />
      {item.kind === 'callout' && (
        <>
          <Slider label={t('motion.field.targetX')} value={item.target?.x ?? 0.65} min={0} max={1} onChange={(v) => set({ target: { x: v, y: item.target?.y ?? 0.5 } })} format={(v) => `${Math.round(v * 100)}%`} />
          <Slider label={t('motion.field.targetY')} value={item.target?.y ?? 0.5} min={0} max={1} onChange={(v) => set({ target: { y: v, x: item.target?.x ?? 0.65 } })} format={(v) => `${Math.round(v * 100)}%`} />
        </>
      )}
      <div className="space-y-1">
        <label htmlFor={fontId} className="text-[13px] text-muted">
          {t('motion.field.font')}
        </label>
        <select
          id={fontId}
          className={inputCls}
          value={item.font.family}
          onChange={(e) => {
            const f = MOTION_FONTS.find((x) => x.family === e.target.value)
            if (f) set({ font: { ...item.font, family: f.family, weight: f.weight } })
          }}
        >
          {MOTION_FONTS.map((f) => (
            <option key={f.family} value={f.family}>
              {f.label}
            </option>
          ))}
        </select>
      </div>
      <ColorField label={t('motion.field.primary')} value={item.colors.primary} fallback="#111111" onChange={(v) => set({ colors: { ...item.colors, primary: v ?? '#111111' } })} />
      <ColorField label={t('motion.field.accent')} value={item.colors.accent} fallback="#FACC15" onChange={(v) => set({ colors: { ...item.colors, accent: v ?? '#FACC15' } })} />
      <ColorField label={t('motion.field.textColor')} value={item.colors.text} fallback="#FFFFFF" onChange={(v) => set({ colors: { ...item.colors, text: v ?? '#FFFFFF' } })} />
    </section>
  )
}
