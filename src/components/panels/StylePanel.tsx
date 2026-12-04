import { useMemo, useState, useSyncExternalStore } from 'react'
import { Check, Search, Star } from 'lucide-react'
import { useT, type MessageKey } from '../../i18n'
import { PRESETS, STYLE_CATEGORIES, searchStyles } from '../../captions/presets'
import { getFavorites, subscribeFavorites, toggleFavorite } from '../../captions/favorites'
import type { StyleCategory } from '../../captions/types'
import { updateProject, useProject } from '../../state/store'
import { DemoCanvas } from '../DemoCanvas'
import { Segmented } from '../ui'
import { OverlaysPanel } from './OverlaysPanel'
import { useStyleTab } from './style-tab'
import { cx } from '../../lib/cx'

const THUMB_BRAND = { positionY: 0.4, scale: 1.35 }
const HUES = [260, 20, 200, 300, 160, 330, 280, 30, 120, 350, 50, 0, 90, 140]

type Filter = StyleCategory | 'favorites' | 'all'

export function StylePanel() {
  const t = useT()
  const [tab, setTab] = useStyleTab()
  return (
    <div className="space-y-4">
      <Segmented
        label={t('editor.captionStyle')}
        value={tab}
        onChange={setTab}
        options={[
          { value: 'styles', label: t('styles.tab.styles') },
          { value: 'overlays', label: t('styles.tab.overlays') },
        ]}
      />
      {tab === 'styles' ? <StyleGallery /> : <OverlaysPanel />}
    </div>
  )
}

function StyleGallery() {
  const t = useT()
  const styleId = useProject((p) => p.styleId)
  const favorites = useSyncExternalStore(subscribeFavorites, getFavorites, getFavorites)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  // Thumbnails sit still until hovered or focused: 30+ animated canvases next to the live
  // preview cost a lot of main-thread time on phones and low-end laptops.
  const [live, setLive] = useState<string | null>(null)
  const shown = useMemo(() => searchStyles(PRESETS, query, { category: filter, favorites }), [query, filter, favorites])
  const chips: { id: Filter; label: string }[] = [
    { id: 'all', label: t('styles.all') },
    { id: 'favorites', label: `★ ${t('styles.favorites')}` },
    ...STYLE_CATEGORIES.map((c) => ({ id: c as Filter, label: t(`styles.cat.${c}` as MessageKey) })),
  ]

  return (
    <div className="space-y-3">
      <label className="relative block">
        <span className="sr-only">{t('styles.search')}</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('styles.searchPlaceholder', { count: PRESETS.length })}
          data-testid="style-search"
          className="h-10 w-full rounded-xl border border-line bg-raised pl-9 pr-3 text-sm outline-none focus:ring-2 focus:ring-sun/60"
        />
      </label>
      <div className="oc-scroll -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="group" aria-label={t('styles.search')}>
        {chips.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={filter === c.id}
            data-testid={`style-filter-${c.id}`}
            onClick={() => setFilter(c.id)}
            className={cx(
              'shrink-0 rounded-full px-3 py-1 text-xs font-medium transition-colors',
              filter === c.id ? 'bg-sun text-ink' : 'bg-raised text-muted hover:text-fg',
            )}
          >
            {c.label}
          </button>
        ))}
      </div>
      <div className="text-[11px] text-muted" aria-live="polite">
        {t('styles.count', { count: shown.length })}
      </div>
      {shown.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-sm text-muted" data-testid="style-empty">
          {filter === 'favorites' && !query ? t('styles.noFavorites') : t('styles.none')}
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label={t('editor.captionStyle')}>
          {shown.map((s) => {
            const active = s.id === styleId
            const fav = favorites.has(s.id)
            const i = PRESETS.indexOf(s)
            return (
              <div key={s.id} className="relative">
                <button
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-testid={`style-${s.id}`}
                  onClick={() => updateProject((p) => ({ ...p, styleId: s.id }))}
                  onPointerEnter={() => setLive(s.id)}
                  onPointerLeave={() => setLive((v) => (v === s.id ? null : v))}
                  onFocus={() => setLive(s.id)}
                  onBlur={() => setLive((v) => (v === s.id ? null : v))}
                  className={cx(
                    'group relative block w-full overflow-hidden rounded-2xl text-left transition-all',
                    active ? 'ring-2 ring-sun shadow-[0_10px_30px_-10px_rgba(250,204,21,0.6)]' : 'ring-1 ring-line hover:ring-fg/30',
                  )}
                >
                  <DemoCanvas
                    style={s}
                    text="This changes everything"
                    width={150}
                    height={168}
                    hue={HUES[i % HUES.length]}
                    brand={THUMB_BRAND}
                    className="block w-full h-auto"
                    paused={live !== s.id}
                    label={t('hero.stylePreview', { name: s.name })}
                  />
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent px-2.5 pb-2 pt-6">
                    <div className="flex items-center gap-1 text-[13px] font-semibold text-white">
                      {s.name}
                      {active && <Check className="size-3.5 text-sun" />}
                    </div>
                    <div className="truncate text-[10px] text-white/60">{s.tagline}</div>
                  </div>
                </button>
                <button
                  type="button"
                  aria-pressed={fav}
                  aria-label={t(fav ? 'styles.unfavorite' : 'styles.favorite', { name: s.name })}
                  title={t(fav ? 'styles.unfavorite' : 'styles.favorite', { name: s.name })}
                  data-testid={`fav-${s.id}`}
                  onClick={() => toggleFavorite(s.id)}
                  className={cx(
                    'absolute right-1.5 top-1.5 grid size-7 place-items-center rounded-full bg-black/45 backdrop-blur transition-colors hover:bg-black/70',
                    fav ? 'text-sun' : 'text-white/70',
                  )}
                >
                  <Star className={cx('size-3.5', fav && 'fill-current')} />
                </button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
