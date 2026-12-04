import type { ComponentType } from 'react'
import { AudioLines, Clock, Download, Globe, Lock, Ratio, Sparkles, WifiOff } from 'lucide-react'
import { PRESETS } from '../../captions/presets'
import { useT, type MessageKey } from '../../i18n'
import { cx } from '../../lib/cx'
import { SectionHeading } from './CompareTable'

interface Item {
  icon: ComponentType<{ className?: string }>
  stat: string
  key: 'captions' | 'styles' | 'private' | 'cuts' | 'reframe' | 'ai' | 'export' | 'offline' | 'languages'
  wide?: boolean
}

/**
 * Bento grid of what you get, led by hard numbers instead of testimonials: every stat is
 * a fact about the app you can check in the source.
 */
export function FeatureGrid() {
  const t = useT()
  const items: Item[] = [
    { icon: AudioLines, stat: '99', key: 'captions', wide: true },
    { icon: Sparkles, stat: String(PRESETS.length), key: 'styles' },
    { icon: Lock, stat: '0 B', key: 'private' },
    { icon: Clock, stat: '1-click', key: 'cuts' },
    { icon: Ratio, stat: '5', key: 'reframe' },
    { icon: Sparkles, stat: '3', key: 'ai', wide: true },
    { icon: Download, stat: '7', key: 'export' },
    { icon: WifiOff, stat: 'PWA', key: 'offline' },
    { icon: Globe, stat: '3', key: 'languages', wide: true },
  ]
  return (
    <section id="features" className="relative z-10 mx-auto max-w-7xl scroll-mt-20 px-5 pb-24" aria-labelledby="features-title">
      <SectionHeading id="features-title" kicker={t('features.kicker')} title={t('features.title')} lede={t('features.lede')} />
      <ul className="grid auto-rows-fr gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="feature-grid">
        {items.map(({ icon: Icon, stat, key, wide }, i) => (
          <li
            key={key}
            className={cx(
              'oc-lift group relative flex flex-col overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface p-5',
              wide && 'lg:col-span-2',
            )}
            style={{ animationDelay: `${i * 50}ms` }}
          >
            {wide && (
              <div
                aria-hidden
                className="pointer-events-none absolute -right-16 -top-16 size-48 rounded-full bg-gradient-to-br from-sun/25 via-ember/15 to-rose/20 blur-2xl transition-opacity duration-500 group-hover:opacity-80"
              />
            )}
            <div className="relative flex items-start justify-between gap-3">
              <div className="grid size-10 place-items-center rounded-xl bg-raised text-fg">
                <Icon className="size-5" aria-hidden />
              </div>
              <div className="oc-gradient-text font-display text-3xl font-extrabold leading-none tracking-tight" aria-hidden>
                {stat}
              </div>
            </div>
            <h3 className="relative mt-5 text-base font-semibold">{t(`features.${key}` as MessageKey)}</h3>
            <p className="relative mt-1 text-sm leading-relaxed text-muted">{t(`features.${key}.d` as MessageKey, { count: PRESETS.length })}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}
