import { CircleAlert, CircleCheck, Info, X } from 'lucide-react'
import { dismissToast, holdToasts, useToasts } from '../app/toast'
import { useT } from '../i18n'
import { cx } from '../lib/cx'

const ICON = { info: Info, success: CircleCheck, error: CircleAlert } as const

/** Bottom-centre toast stack. Polite for info/success, assertive for errors. */
export function Toaster() {
  const t = useT()
  const toasts = useToasts()
  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-[70] flex flex-col items-center gap-2 px-3 max-lg:bottom-20"
      onPointerEnter={() => holdToasts(true)}
      onPointerLeave={() => holdToasts(false)}
      onFocus={() => holdToasts(true)}
      onBlur={() => holdToasts(false)}
      data-testid="toaster"
    >
      <div role="status" aria-live="polite" className="flex w-full flex-col items-center gap-2">
        {toasts
          .filter((x) => x.kind !== 'error')
          .map((x) => (
            <ToastCard key={x.id} toast={x} closeLabel={t('common.close')} />
          ))}
      </div>
      <div role="alert" aria-live="assertive" className="flex w-full flex-col items-center gap-2">
        {toasts
          .filter((x) => x.kind === 'error')
          .map((x) => (
            <ToastCard key={x.id} toast={x} closeLabel={t('common.close')} />
          ))}
      </div>
    </div>
  )
}

function ToastCard({ toast, closeLabel }: { toast: ReturnType<typeof useToasts>[number]; closeLabel: string }) {
  const Icon = ICON[toast.kind]
  return (
    <div
      data-testid="toast"
      data-kind={toast.kind}
      className="pointer-events-auto flex max-w-[min(28rem,100%)] animate-toast items-center gap-3 rounded-2xl border border-line bg-surface py-2.5 pl-3.5 pr-1.5 text-sm text-fg shadow-[var(--shadow-pop)]"
    >
      <Icon className={cx('size-4 shrink-0', toast.kind === 'success' ? 'text-ok' : toast.kind === 'error' ? 'text-cut' : 'text-muted')} aria-hidden />
      <span className="min-w-0 flex-1">{toast.message}</span>
      {toast.action && (
        <button
          type="button"
          className="shrink-0 rounded-full px-3 py-1 text-[13px] font-semibold text-fg underline decoration-sun decoration-2 underline-offset-4 hover:bg-raised"
          onClick={() => {
            toast.action?.run()
            dismissToast(toast.id)
          }}
        >
          {toast.action.label}
        </button>
      )}
      <button
        type="button"
        aria-label={closeLabel}
        className="grid size-8 shrink-0 place-items-center rounded-full text-muted hover:bg-raised hover:text-fg"
        onClick={() => dismissToast(toast.id)}
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </div>
  )
}
