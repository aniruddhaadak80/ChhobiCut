import { ArrowRight, Check, RotateCcw, X } from 'lucide-react'
import { useT, type MessageKey } from '../../i18n'
import { cx } from '../../lib/cx'
import { Button } from '../../components/ui'
import { clock, type StatChange } from '../diff'
import { keepProposal, rejectProposal, revertProposal, type Proposal } from '../store'
import type { TimeRange } from '../../engine/types'

function fmtValue(c: StatChange, v: string | number): string {
  if (c.key === 'length' && typeof v === 'number') return clock(v)
  return String(v)
}

/** Kept parts of the source as a thin bar: what stays (filled) and what is cut (gaps). */
function KeptBar({ kept, label }: { kept: TimeRange[]; label: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-12 shrink-0 text-[10px] uppercase tracking-wide text-muted">{label}</span>
      <div className="relative h-2 flex-1 overflow-hidden rounded-full bg-cut/25" aria-hidden="true">
        {kept.map((r, i) => (
          <span key={i} className="absolute inset-y-0 bg-ok" style={{ left: `${r.start * 100}%`, width: `${Math.max(0.3, (r.end - r.start) * 100)}%` }} />
        ))}
      </div>
    </div>
  )
}

/** One proposed edit in the Needs-review queue: what changes, why, and keep / reject / revert. */
export function ProposalCard({ p }: { p: Proposal }) {
  const t = useT()
  const title = t(`agent.tool.${p.tool}` as MessageKey)
  const dimmed = p.status === 'rejected' || p.status === 'reverted'
  const showBars = p.before && p.after && p.changes.some((c) => c.key === 'length' || c.key === 'cuts')
  return (
    <article
      className={cx(
        'rounded-2xl border p-3 text-sm transition-colors',
        p.status === 'pending' ? 'border-sun/50' : 'border-line',
        // Rejected / reverted cards step back with a dashed outline on the plain surface instead of
        // opacity: opacity-60 dropped muted text to ~3.5:1 (WCAG AA needs 4.5:1).
        dimmed ? 'border-dashed bg-surface' : 'bg-raised',
      )}
      aria-label={title}
      data-testid="agent-proposal"
      data-tool={p.tool}
      data-status={p.status}
    >
      <header className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h4 className="font-semibold leading-tight">{title}</h4>
          <p className="mt-0.5 text-[11px] text-muted">
            <span className={cx('rounded-full px-1.5 py-0.5 font-medium', dimmed ? 'bg-raised' : 'bg-surface')}>{t(`agent.role.${p.role}` as MessageKey)}</span>{' '}
            {t('agent.review.by', { who: p.by === 'rules' ? t('agent.settings.rules') : p.by })}
          </p>
        </div>
        {p.status !== 'pending' && (
          <span
            className={cx(
              'shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium',
              p.status === 'kept' ? 'bg-ok/15 text-ok' : p.status === 'failed' ? 'bg-cut/15 text-cut' : 'bg-raised text-muted',
            )}
          >
            {t(`agent.review.${p.status}` as MessageKey)}
          </span>
        )}
      </header>
      {p.reason && <p className="mt-2 text-xs text-muted">{p.reason}</p>}
      {p.error && <p className="mt-2 rounded-lg bg-cut/10 px-2 py-1 text-xs text-cut">{p.error}</p>}
      {p.changes.length > 0 && (
        <dl className="mt-2 space-y-1 text-xs">
          {p.changes.map((c) => (
            <div key={c.key} className="flex items-center gap-2">
              <dt className="w-24 shrink-0 text-muted">{t(`agent.stat.${c.key}` as MessageKey)}</dt>
              <dd className="flex min-w-0 flex-1 items-center gap-1.5 font-mono text-[11px]">
                <span className="truncate text-muted line-through decoration-muted/50">{fmtValue(c, c.from)}</span>
                <ArrowRight className="size-3 shrink-0 text-muted" aria-label={t('agent.review.to')} />
                <span className="truncate font-semibold">{fmtValue(c, c.to)}</span>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {showBars && (
        <div className="mt-2 space-y-1">
          <KeptBar kept={p.before!.kept} label={t('agent.review.before')} />
          <KeptBar kept={p.after!.kept} label={t('agent.review.after')} />
        </div>
      )}
      {p.status === 'pending' && (
        <div className="mt-3 flex gap-2">
          <Button size="sm" variant="primary" onClick={() => keepProposal(p.id)} data-testid="agent-keep">
            <Check className="size-3.5" /> {t('agent.review.keep')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => rejectProposal(p.id)} data-testid="agent-reject">
            <X className="size-3.5" /> {t('agent.review.reject')}
          </Button>
        </div>
      )}
      {p.status === 'kept' && (
        <div className="mt-3">
          <Button size="sm" variant="ghost" onClick={() => revertProposal(p.id)} data-testid="agent-revert">
            <RotateCcw className="size-3.5" /> {t('agent.review.revert')}
          </Button>
        </div>
      )}
    </article>
  )
}
