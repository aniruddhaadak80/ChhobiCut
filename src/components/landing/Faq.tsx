import { Plus } from 'lucide-react'
import { useT, type MessageKey } from '../../i18n'
import { SectionHeading } from './CompareTable'

const QUESTIONS = [1, 2, 3, 4, 5, 6, 7] as const

/** Native <details> accordion: keyboard and screen-reader friendly with no script. */
export function Faq() {
  const t = useT()
  return (
    <section id="faq" className="relative z-10 mx-auto max-w-3xl scroll-mt-20 px-5 pb-24" aria-labelledby="faq-title">
      <SectionHeading id="faq-title" kicker={t('faq.kicker')} title={t('faq.title')} center />
      <div className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface" data-testid="faq">
        {QUESTIONS.map((n) => (
          <details key={n} className="oc-faq group" name="oc-faq">
            <summary className="flex cursor-pointer items-center gap-4 px-5 py-4 text-left font-medium transition-colors hover:bg-raised/50">
              <span className="flex-1">{t(`faq.${n}.q` as MessageKey)}</span>
              <span className="oc-faq-chevron grid size-7 shrink-0 place-items-center rounded-full bg-raised text-muted transition-transform duration-300">
                <Plus className="size-4" aria-hidden />
              </span>
            </summary>
            <div className="oc-faq-body px-5 pb-5 text-sm leading-relaxed text-muted">{t(`faq.${n}.a` as MessageKey)}</div>
          </details>
        ))}
      </div>
    </section>
  )
}
