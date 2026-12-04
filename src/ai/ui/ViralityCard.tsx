import { cx } from '../../lib/cx'
import { useT } from '../../i18n'
import type { Clip } from '../clips'
import { COMPONENT_LABEL, formatHookReason, scoreBand, scoreRows } from '../reason'

const BAR: Record<string, string> = { good: 'bg-emerald-500', ok: 'bg-sun', weak: 'bg-cut', na: 'bg-line' }

/** Virality score breakdown: each signal's value, its weight, and the points it adds to the score. */
export function ViralityCard({ clip }: { clip: Clip }) {
  const t = useT()
  const rows = scoreRows(clip.breakdown)
  const hook = clip.reasonParts?.find((p) => p.kind === 'strong' && p.hook)
  const llm = clip.reasonParts?.find((p) => p.kind === 'llm')
  return (
    <div className="mt-3 space-y-2 rounded-xl border border-line bg-raised/60 p-3 text-xs" data-testid="ai-virality">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-semibold">{t('ai.score.title')}</span>
        <span className="text-muted">
          {t(scoreBand(clip.score))} · <span className="font-mono tabular-nums text-fg">{clip.score}</span>/100
        </span>
      </div>
      <ul className="space-y-1.5">
        {rows.map((r) => (
          <li key={r.comp} className="grid grid-cols-[6.5rem_1fr_3.2rem] items-center gap-2" data-testid={`ai-virality-${r.comp}`}>
            <span className="truncate text-muted" title={t(COMPONENT_LABEL[r.comp])}>
              {t(COMPONENT_LABEL[r.comp])}
            </span>
            <span
              className="h-1.5 overflow-hidden rounded-full bg-line/60"
              role="meter"
              aria-label={t(COMPONENT_LABEL[r.comp])}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={r.value == null ? 0 : Math.round(r.value * 100)}
            >
              <span className={cx('block h-full rounded-full', BAR[r.tone])} style={{ width: `${r.value == null ? 0 : Math.round(r.value * 100)}%` }} />
            </span>
            <span className="text-right font-mono tabular-nums text-muted">{r.value == null ? t('ai.score.na') : `+${r.points.toFixed(1)}`}</span>
          </li>
        ))}
      </ul>
      <p className="text-[11px] text-muted">
        {t('ai.score.weights', { list: rows.filter((r) => r.weight > 0).map((r) => `${t(COMPONENT_LABEL[r.comp])} ${Math.round(r.weight * 100)}%`).join(' · ') })}
      </p>
      {hook && hook.kind === 'strong' && hook.hook && <p className="text-[11px]">{t('ai.score.hookFired', { why: formatHookReason(t, hook.hook) })}</p>}
      {llm && llm.kind === 'llm' && <p className="text-[11px]">{t('ai.reason.llm', { n: llm.rating })}</p>}
    </div>
  )
}
