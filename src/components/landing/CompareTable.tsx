import type { ReactNode } from 'react'
import { ArrowRight, Check, X as XIcon } from 'lucide-react'
import { useT, type MessageKey } from '../../i18n'
import { cx } from '../../lib/cx'
import { COMPETITORS, PRICES_CHECKED } from './pricing'

/** Feature-by-feature comparison with dated public prices (see ./pricing.ts). */
export function CompareTable({ onStart }: { onStart: () => void }) {
  const t = useT()
  const mark = (good: boolean, label: string) => (
    <span className={cx('inline-flex items-center gap-1.5 font-medium', good ? 'text-ok' : 'text-cut')}>
      {good ? <Check className="size-4 shrink-0" aria-hidden /> : <XIcon className="size-4 shrink-0" aria-hidden />}
      {label}
    </span>
  )
  const yes = t('compare.yes')
  const no = t('compare.no')
  const rows: { label: string; them: ReactNode[]; us: ReactNode }[] = [
    {
      label: t('compare.price'),
      them: COMPETITORS.map((c) => (
        <span key={c.name} className="whitespace-nowrap">
          <span className="font-semibold text-fg">{t('compare.from', { price: c.from })}</span>
          {c.monthly && <span className="block text-xs text-muted">{t('compare.monthly', { price: c.monthly })}</span>}
        </span>
      )),
      us: <strong className="font-display text-base">{t('compare.free')}</strong>,
    },
    {
      label: t('compare.freePlan'),
      them: COMPETITORS.map((c) => mark(false, t(`compare.freeTier.${c.free}` as MessageKey))),
      us: mark(true, t('compare.freeTier.us')),
    },
    { label: t('compare.upload'), them: COMPETITORS.map(() => mark(false, yes)), us: mark(true, no) },
    { label: t('compare.account'), them: COMPETITORS.map(() => mark(false, yes)), us: mark(true, no) },
    { label: t('compare.offline'), them: COMPETITORS.map(() => mark(false, no)), us: mark(true, yes) },
    { label: t('compare.open'), them: COMPETITORS.map(() => mark(false, no)), us: mark(true, t('compare.mit')) },
  ]
  return (
    <section id="compare" className="relative z-10 mx-auto max-w-7xl scroll-mt-20 px-5 pb-24" aria-labelledby="compare-title">
      <SectionHeading id="compare-title" kicker={t('compare.kicker')} title={t('compare.title')} lede={t('compare.lede')} />
      <div
        className="oc-scroll overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface"
        tabIndex={0}
        role="region"
        aria-labelledby="compare-title"
      >
        <table className="w-full min-w-[760px] text-left text-sm" data-testid="compare-table">
          <caption className="sr-only">{t('compare.caption', { date: PRICES_CHECKED })}</caption>
          <thead>
            <tr className="border-b border-line text-xs uppercase tracking-wider text-muted">
              <th scope="col" className="sticky left-0 z-10 bg-surface px-4 py-3.5 font-semibold">
                {t('compare.feature')}
              </th>
              {COMPETITORS.map((c) => (
                <th key={c.name} scope="col" className="px-4 py-3.5 font-semibold normal-case tracking-normal text-fg">
                  {c.name}
                </th>
              ))}
              <th scope="col" className="bg-sun/15 px-4 py-3.5 font-semibold normal-case tracking-normal text-fg">
                ChhobiCut
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className="border-b border-line transition-colors last:border-0 hover:bg-raised/40">
                <th scope="row" className="sticky left-0 z-10 bg-surface px-4 py-3.5 font-medium">
                  {r.label}
                </th>
                {r.them.map((cell, i) => (
                  <td key={i} className="px-4 py-3.5 text-muted">
                    {cell}
                  </td>
                ))}
                <td className="bg-sun/10 px-4 py-3.5">{r.us}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-xs text-muted">
          {t('compare.note', { date: PRICES_CHECKED })}{' '}
          {COMPETITORS.map((c, i) => (
            <span key={c.name}>
              <a href={c.url} target="_blank" rel="noreferrer" className="underline decoration-line-strong underline-offset-2 hover:text-fg">
                {c.name}
              </a>
              {i < COMPETITORS.length - 1 ? ', ' : '.'}
            </span>
          ))}
        </p>
        <button
          type="button"
          onClick={onStart}
          className="inline-flex h-11 items-center gap-2 rounded-full bg-sun px-5 text-sm font-semibold text-ink shadow-[var(--shadow-glow)] transition-transform hover:scale-[1.03] active:scale-[0.97]"
        >
          {t('compare.cta')} <ArrowRight className="size-4" aria-hidden />
        </button>
      </div>
    </section>
  )
}

export function SectionHeading({ id, kicker, title, lede, center }: { id: string; kicker?: string; title: string; lede?: string; center?: boolean }) {
  return (
    <div className={cx('mb-8 max-w-2xl', center && 'mx-auto text-center')}>
      {kicker && <p className="mb-2 font-mono text-xs font-medium uppercase tracking-[0.18em] text-muted">{kicker}</p>}
      <h2 id={id} className="font-display text-[clamp(1.9rem,4vw,2.75rem)] font-bold leading-[1.05] tracking-[-0.03em]">
        {title}
      </h2>
      {lede && <p className="mt-3 text-base leading-relaxed text-muted">{lede}</p>}
    </div>
  )
}
