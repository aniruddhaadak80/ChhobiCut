import type { ComponentType } from 'react'
import { Bot, Cpu, Languages, Shapes, Zap } from 'lucide-react'
import { PRESETS } from '../../captions/presets'
import { useT, type MessageKey } from '../../i18n'
import { cx } from '../../lib/cx'
import { SectionHeading } from './CompareTable'

type Status = 'live' | 'partial' | 'soon'

interface Pillar {
  key: 'local' | 'agents' | 'indic' | 'lossless' | 'motion'
  icon: ComponentType<{ className?: string }>
  /** Honest status: what ships on main today, not what a branch promises. */
  status: Status
}

const PILLARS: Pillar[] = [
  { key: 'local', icon: Cpu, status: 'live' },
  { key: 'agents', icon: Bot, status: 'live' },
  { key: 'indic', icon: Languages, status: 'live' },
  { key: 'motion', icon: Shapes, status: 'partial' },
  { key: 'lossless', icon: Zap, status: 'soon' },
]

const DOT: Record<Status, string> = {
  live: 'bg-emerald-500',
  partial: 'bg-sun',
  soon: 'bg-faint',
}

/** What makes ChhobiCut different from the other open-source AI editors, with a status per promise. */
export function Pillars() {
  const t = useT()
  return (
    <section id="why" className="relative z-10 mx-auto max-w-7xl scroll-mt-20 px-5 pb-24" aria-labelledby="pillars-title">
      <SectionHeading id="pillars-title" kicker={t('pillars.kicker')} title={t('pillars.title')} lede={t('pillars.lede')} />
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" data-testid="pillars">
        {PILLARS.map(({ key, icon: Icon, status }, i) => (
          <li
            key={key}
            data-status={status}
            className={cx(
              'oc-lift relative flex flex-col overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface p-5',
              i === 0 && 'sm:col-span-2 lg:col-span-1',
            )}
          >
            <div className="grid size-10 place-items-center rounded-xl bg-raised text-fg">
              <Icon className="size-5" aria-hidden />
            </div>
            <h3 className="mt-4 text-base font-semibold">{t(`pillars.${key}` as MessageKey)}</h3>
            <p className="mt-1 flex-1 text-sm leading-relaxed text-muted">{t(`pillars.${key}.d` as MessageKey, { count: PRESETS.length })}</p>
            <p className="mt-4 inline-flex items-center gap-2 self-start rounded-full border border-line px-2.5 py-1 text-xs font-medium text-fg">
              <span className={cx('size-1.5 rounded-full', DOT[status])} aria-hidden />
              {t(`pillars.status.${status}` as MessageKey)}
            </p>
          </li>
        ))}
      </ul>
    </section>
  )
}
