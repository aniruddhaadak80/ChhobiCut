import { Clock, Trash2 } from 'lucide-react'
import { useT, type MessageKey } from '../../i18n'
import {
  resolveOverlays,
  STICKER_ANIMATIONS,
  STICKER_PALETTE,
  type Overlays,
  type ProgressBarOverlay,
  type Sticker,
  type StickerAnimation,
  type TitleOverlay,
} from '../../captions/overlays'
import { seek } from '../../app/player'
import { formatTime } from '../../lib/media'
import { newId } from '../../state/project'
import { uiStore, updateProject, useProject } from '../../state/store'
import { ColorField, SectionLabel, Segmented, Slider, Toggle } from '../ui'

const TITLE_DURATIONS = [0, 3, 5, 10]

function patchOverlays(fn: (o: Overlays) => Overlays, key?: string) {
  updateProject((p) => ({ ...p, overlays: fn(resolveOverlays(p.overlays)) }), { key })
}

function addStickerAtPlayhead(content: string): void {
  const p0 = uiStore.get().time
  updateProject((p) => {
    const o = resolveOverlays(p.overlays)
    const dur = p.media?.duration ?? 0
    const start = Math.max(0, Math.min(p0, Math.max(0, dur - 0.2)))
    const n = o.stickers.length
    const sticker: Sticker = {
      id: newId(),
      content,
      x: 0.5 + ((n % 3) - 1) * 0.18,
      y: 0.32,
      size: 0.14,
      start,
      end: Math.min(dur || start + 2.5, start + 2.5),
      animation: 'pop',
    }
    return { ...p, overlays: { ...o, stickers: [...o.stickers, sticker] } }
  })
}

export function OverlaysPanel() {
  const t = useT()
  const raw = useProject((p) => p.overlays)
  const duration = useProject((p) => p.media?.duration ?? 0)
  const o = resolveOverlays(raw)
  const setProgress = (patch: Partial<ProgressBarOverlay>, key?: string) => patchOverlays((x) => ({ ...x, progress: { ...x.progress, ...patch } }), key)
  const setTitle = (patch: Partial<TitleOverlay>, key?: string) => patchOverlays((x) => ({ ...x, title: { ...x.title, ...patch } }), key)
  const setSticker = (id: string, patch: Partial<Sticker>, key?: string) =>
    patchOverlays((x) => ({ ...x, stickers: x.stickers.map((s) => (s.id === id ? { ...s, ...patch } : s)) }), key)

  return (
    <div className="space-y-6" data-testid="overlays-panel">
      <section className="space-y-3">
        <SectionLabel>{t('overlay.stickers')}</SectionLabel>
        <p className="text-[11px] text-muted">{t('overlay.stickersHint')}</p>
        <div className="grid grid-cols-8 gap-1">
          {STICKER_PALETTE.map((e) => (
            <button
              key={e}
              type="button"
              aria-label={t('overlay.add', { emoji: e })}
              title={t('overlay.add', { emoji: e })}
              data-testid={`sticker-add-${e}`}
              onClick={() => addStickerAtPlayhead(e)}
              className="rounded-lg py-1 text-xl transition-transform hover:scale-110 hover:bg-raised"
            >
              {e}
            </button>
          ))}
        </div>
        {o.stickers.length === 0 ? (
          <p className="text-xs text-muted">{t('overlay.empty')}</p>
        ) : (
          <ul className="space-y-2" data-testid="sticker-list">
            {o.stickers.map((s) => (
              <li key={s.id} className="space-y-2 rounded-xl border border-line bg-raised/60 p-2.5">
                <div className="flex items-center gap-2">
                  <button type="button" className="text-2xl" onClick={() => seek(s.start + 0.01)} aria-label={formatTime(s.start)}>
                    {s.content}
                  </button>
                  <span className="font-mono text-[11px] text-muted">
                    {formatTime(s.start)} – {formatTime(s.end ?? duration)}
                  </span>
                  <div className="ml-auto flex items-center gap-1">
                    <button
                      type="button"
                      title={t('overlay.toPlayhead')}
                      aria-label={t('overlay.toPlayhead')}
                      className="grid size-7 place-items-center rounded-lg text-muted hover:bg-surface hover:text-fg"
                      onClick={() => {
                        const len = (s.end ?? duration) - s.start
                        const start = uiStore.get().time
                        setSticker(s.id, { start, end: s.end == null ? null : start + len })
                      }}
                    >
                      <Clock className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      title={t('overlay.remove')}
                      aria-label={t('overlay.remove')}
                      className="grid size-7 place-items-center rounded-lg text-muted hover:bg-cut/10 hover:text-cut"
                      onClick={() => patchOverlays((x) => ({ ...x, stickers: x.stickers.filter((y) => y.id !== s.id) }))}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </div>
                <label className="flex items-center justify-between gap-2 text-[13px] text-muted">
                  {t('overlay.anim')}
                  <select
                    value={s.animation}
                    onChange={(e) => setSticker(s.id, { animation: e.target.value as StickerAnimation })}
                    className="h-8 rounded-lg border border-line bg-surface px-2 text-xs text-fg"
                  >
                    {STICKER_ANIMATIONS.map((a) => (
                      <option key={a} value={a}>
                        {t(`overlay.anim.${a}` as MessageKey)}
                      </option>
                    ))}
                  </select>
                </label>
                <Slider label={t('overlay.size')} value={s.size} min={0.05} max={0.4} onChange={(v) => setSticker(s.id, { size: v }, `st-size-${s.id}`)} format={(v) => `${Math.round(v * 100)}%`} />
                <Slider
                  label={t('overlay.length')}
                  value={Math.min(10, (s.end ?? duration) - s.start)}
                  min={0.5}
                  max={10}
                  step={0.1}
                  onChange={(v) => setSticker(s.id, { end: s.start + v }, `st-len-${s.id}`)}
                  format={(v) => t('overlay.seconds', { n: v.toFixed(1) })}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <SectionLabel>{t('overlay.title')}</SectionLabel>
        <Toggle label={t('overlay.titleShow')} checked={o.title.enabled} onChange={(v) => setTitle({ enabled: v })} />
        <input
          type="text"
          value={o.title.text}
          maxLength={80}
          aria-label={t('overlay.titleText')}
          placeholder={t('overlay.titlePlaceholder')}
          data-testid="title-text"
          onChange={(e) => setTitle({ text: e.target.value, enabled: o.title.enabled || e.target.value.length > 0 }, 'title-text')}
          className="h-10 w-full rounded-xl border border-line bg-raised px-3 text-sm outline-none focus:ring-2 focus:ring-sun/60"
        />
        <Segmented<TitleOverlay['look']>
          label={t('overlay.look')}
          value={o.title.look}
          onChange={(v) => setTitle({ look: v })}
          options={[
            { value: 'pill', label: t('overlay.look.pill') },
            { value: 'banner', label: t('overlay.look.banner') },
            { value: 'outline', label: t('overlay.look.outline') },
          ]}
        />
        <ColorField label={t('brand.text')} value={o.title.color} fallback="#111111" onChange={(v) => setTitle({ color: v ?? '#111111' })} />
        <ColorField label={t('overlay.titleBg')} value={o.title.background} fallback="#FACC15" onChange={(v) => setTitle({ background: v ?? '#FACC15' })} />
        <Slider label={t('overlay.titleY')} value={o.title.y} min={0.08} max={0.9} onChange={(v) => setTitle({ y: v }, 'title-y')} format={(v) => `${Math.round(v * 100)}%`} />
        <Segmented<string>
          label={t('overlay.titleFor')}
          value={String(o.title.duration)}
          onChange={(v) => setTitle({ duration: Number(v) })}
          options={TITLE_DURATIONS.map((d) => ({ value: String(d), label: d === 0 ? t('overlay.whole') : t('overlay.seconds', { n: d }) }))}
        />
      </section>

      <section className="space-y-3">
        <SectionLabel>{t('overlay.progress')}</SectionLabel>
        <Toggle label={t('overlay.progressShow')} checked={o.progress.enabled} onChange={(v) => setProgress({ enabled: v })} />
        <Segmented<ProgressBarOverlay['position']>
          label={t('overlay.progress')}
          value={o.progress.position}
          onChange={(v) => setProgress({ position: v })}
          options={[
            { value: 'top', label: t('overlay.top') },
            { value: 'bottom', label: t('overlay.bottom') },
          ]}
        />
        <ColorField label={t('overlay.colour')} value={o.progress.color} fallback="#FACC15" onChange={(v) => setProgress({ color: v ?? '#FACC15' })} />
        <Slider
          label={t('overlay.thickness')}
          value={o.progress.thickness}
          min={0.003}
          max={0.025}
          step={0.001}
          onChange={(v) => setProgress({ thickness: v }, 'pb-thick')}
          format={(v) => `${(v * 100).toFixed(1)}%`}
        />
      </section>
    </div>
  )
}
