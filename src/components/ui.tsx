import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { cx } from '../lib/cx'
import { useT } from '../i18n'


type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <button
      type="button"
      {...props}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-full font-medium transition-all select-none',
        'disabled:opacity-40 disabled:pointer-events-none active:scale-[0.97]',
        size === 'sm' && 'h-8 px-3 text-[13px]',
        size === 'md' && 'h-10 px-4 text-sm',
        size === 'lg' && 'h-12 px-6 text-[15px]',
        variant === 'primary' &&
          'bg-sun text-ink shadow-[0_0_0_1px_rgba(0,0,0,0.08),0_8px_30px_-6px_rgba(250,204,21,0.55)] hover:brightness-105',
        variant === 'secondary' && 'bg-raised text-fg border border-line hover:border-fg/25',
        variant === 'ghost' && 'text-muted hover:text-fg hover:bg-raised',
        variant === 'danger' && 'bg-cut/10 text-cut hover:bg-cut/20',
        className,
      )}
    />
  )
}

export function IconButton({
  label,
  active,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      {...props}
      className={cx(
        'inline-flex size-9 items-center justify-center rounded-full transition-colors',
        'text-muted hover:text-fg hover:bg-raised disabled:opacity-35 disabled:pointer-events-none',
        active && 'bg-raised text-fg',
        className,
      )}
    >
      {children}
    </button>
  )
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
}: {
  value: T
  options: { value: T; label: ReactNode; title?: string }[]
  onChange: (v: T) => void
  label: string
  className?: string
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cx('flex rounded-full bg-raised p-1 border border-line', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={cx(
            'flex-1 rounded-full px-3 py-1.5 text-[13px] font-medium transition-all whitespace-nowrap',
            o.value === value ? 'bg-surface text-fg shadow-sm dark:bg-white/10' : 'text-muted hover:text-fg',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Slider({
  label,
  value,
  min,
  max,
  step = 0.01,
  onChange,
  format,
}: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  onChange: (v: number) => void
  format?: (v: number) => string
}) {
  const id = useId()
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[13px]">
        <label htmlFor={id} className="text-muted">
          {label}
        </label>
        <span className="font-mono text-xs text-fg tabular-nums">{format ? format(value) : value.toFixed(2)}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full h-1.5 cursor-pointer"
      />
    </div>
  )
}

export function Toggle({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  const id = useId()
  return (
    <label htmlFor={id} className="flex items-start justify-between gap-4 cursor-pointer py-1">
      <span>
        <span className="text-sm">{label}</span>
        {hint && <span className="block text-xs text-muted mt-0.5">{hint}</span>}
      </span>
      <span className="relative mt-0.5 shrink-0">
        <input id={id} type="checkbox" role="switch" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span className="block h-6 w-10 rounded-full bg-raised border border-line transition-colors peer-checked:bg-sun peer-checked:border-sun peer-focus-visible:ring-2 peer-focus-visible:ring-sun" />
        <span className="absolute top-1 left-1 size-4 rounded-full bg-fg/70 transition-all peer-checked:translate-x-4 peer-checked:bg-ink" />
      </span>
    </label>
  )
}

export function ColorField({ label, value, fallback, onChange }: { label: string; value: string | null; fallback: string; onChange: (v: string | null) => void }) {
  const t = useT()
  const id = useId()
  const shown = value ?? fallback
  return (
    <div className="flex items-center justify-between gap-3">
      <label htmlFor={id} className="text-[13px] text-muted">
        {label}
      </label>
      <div className="flex items-center gap-2">
        {value && (
          <button type="button" className="text-[11px] text-muted hover:text-fg" onClick={() => onChange(null)} aria-label={`${t('common.reset')} ${label}`}>
            {t('common.reset')}
          </button>
        )}
        <span className="relative size-8 rounded-full border border-line overflow-hidden shadow-inner" style={{ background: shown }}>
          <input
            id={id}
            type="color"
            value={/^#[0-9a-f]{6}$/i.test(shown) ? shown : '#ffffff'}
            onChange={(e) => onChange(e.target.value)}
            className="absolute inset-0 opacity-0 cursor-pointer"
          />
        </span>
      </div>
    </div>
  )
}

export function Dialog({
  open,
  onClose,
  title,
  children,
  wide,
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  wide?: boolean
}) {
  const t = useT()
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal?.()
    if (!open && d.open) d.close?.()
  }, [open])
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-labelledby={titleId}
      className={cx(
        'm-auto w-[calc(100%-2rem)] rounded-3xl bg-surface text-fg border border-line p-0 shadow-2xl',
        'backdrop:bg-black/60 backdrop:backdrop-blur-sm open:animate-rise',
        wide ? 'max-w-2xl' : 'max-w-md',
      )}
    >
      {open && (
        <div className="p-6">
          <div className="flex items-center justify-between mb-5">
            <h2 id={titleId} className="font-display text-xl font-semibold tracking-tight">
              {title}
            </h2>
            <IconButton label={t('common.close')} onClick={onClose}>
              <X className="size-4" />
            </IconButton>
          </div>
          {children}
        </div>
      )}
    </dialog>
  )
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="inline-flex min-w-6 h-6 items-center justify-center rounded-md border border-line bg-raised px-1.5 font-mono text-[11px] text-muted">{children}</kbd>
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted mb-3">{children}</div>
}
