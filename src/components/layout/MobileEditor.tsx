import { useEffect, useId, useRef, useState, type ReactNode, type PointerEvent as RPointerEvent } from 'react'
import { AudioLines, Captions, Crop, Film, Palette, Scissors, Sparkles, Type, WandSparkles, X } from 'lucide-react'
import { useT, type MessageKey } from '../../i18n'
import { cx } from '../../lib/cx'
import { setUi, type UiState } from '../../state/store'

type Panel = UiState['panel']
const TABS: { id: Panel; icon: typeof Type }[] = [
  { id: 'style', icon: Type },
  { id: 'brand', icon: Palette },
  { id: 'format', icon: Crop },
  { id: 'cuts', icon: Scissors },
  { id: 'ai', icon: Sparkles },
  { id: 'audio', icon: AudioLines },
  { id: 'broll', icon: Film },
  { id: 'motion', icon: WandSparkles },
]

type Snap = 'peek' | 'full'

/**
 * Phone layout below the preview: the transcript fills the space, a bottom tab bar opens
 * each design panel in a non-modal bottom sheet. The preview stays visible above the
 * sheet so changes show live. Drag the handle to expand or swipe it down to close.
 */
export function MobileEditor({ transcript, panelBody }: { transcript: ReactNode; panelBody: (p: Panel) => ReactNode }) {
  const t = useT()
  const [open, setOpen] = useState<Panel | null>(null)
  const [snap, setSnap] = useState<Snap>('peek')
  const [dragY, setDragY] = useState(0)
  const drag = useRef<{ y0: number; t0: number } | null>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  const titleId = useId()

  const show = (p: Panel) => {
    if (open === p) return close()
    setUi({ panel: p })
    setOpen(p)
  }
  function close() {
    setOpen(null)
    setSnap('peek')
    setDragY(0)
  }

  // Focus the sheet when it opens; Escape closes it.
  useEffect(() => {
    if (!open) return
    sheetRef.current?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        setOpen(null)
        setSnap('peek')
        document.querySelector<HTMLElement>(`[data-testid="sheet-tab-${open}"]`)?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const onHandleDown = (e: RPointerEvent<HTMLDivElement>) => {
    drag.current = { y0: e.clientY, t0: e.timeStamp }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onHandleMove = (e: RPointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    setDragY(e.clientY - drag.current.y0)
  }
  const onHandleUp = (e: RPointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    const dy = e.clientY - drag.current.y0
    const v = dy / Math.max(1, e.timeStamp - drag.current.t0)
    drag.current = null
    setDragY(0)
    if (Math.abs(dy) < 6) setSnap((s) => (s === 'peek' ? 'full' : 'peek'))
    else if (dy > 0) {
      if (snap === 'full' && dy < 220 && v < 0.8) setSnap('peek')
      else close()
    } else setSnap('full')
  }

  return (
    <section className="relative flex min-h-0 flex-1 flex-col border-t border-line" aria-label={t('editor.panels')}>
      <div className="oc-scroll min-h-0 flex-1 overflow-y-auto" data-tour="transcript">
        {transcript}
      </div>

      {open && (
        <div
          ref={sheetRef}
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          tabIndex={-1}
          data-testid="bottom-sheet"
          data-snap={snap}
          className={cx(
            'z-30 flex flex-col rounded-t-[1.5rem] border border-b-0 border-line bg-surface shadow-[0_-20px_60px_-20px_rgb(0_0_0/0.5)] outline-none',
            'animate-sheet',
            'inset-x-0 bottom-[calc(3.75rem+env(safe-area-inset-bottom))]',
            snap === 'full' ? 'fixed top-[22dvh]' : 'absolute top-0',
          )}
          style={{
            transform: dragY ? `translateY(${Math.max(-40, dragY)}px)` : undefined,
            transition: dragY ? 'none' : 'transform 0.25s var(--ease-out)',
          }}
        >
          <div
            className="flex cursor-grab touch-none flex-col items-center pt-2 active:cursor-grabbing"
            onPointerDown={onHandleDown}
            onPointerMove={onHandleMove}
            onPointerUp={onHandleUp}
            onPointerCancel={onHandleUp}
            data-testid="sheet-handle"
          >
            <span className="h-1.5 w-10 rounded-full bg-line-strong" aria-hidden />
            <div className="flex w-full items-center gap-2 px-4 pb-2 pt-2">
              <h2 id={titleId} className="font-display text-base font-semibold">
                {t(`editor.panel.${open}` as MessageKey)}
              </h2>
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => setSnap((s) => (s === 'peek' ? 'full' : 'peek'))}
                className="ml-auto rounded-full px-3 py-1 text-xs font-medium text-muted hover:bg-raised hover:text-fg"
                aria-expanded={snap === 'full'}
              >
                {snap === 'full' ? t('sheet.collapse') : t('sheet.expand')}
              </button>
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={close}
                aria-label={t('common.close')}
                className="grid size-9 place-items-center rounded-full text-muted hover:bg-raised hover:text-fg"
                data-testid="sheet-close"
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>
          </div>
          <div className="oc-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-6">{panelBody(open)}</div>
        </div>
      )}

      <nav
        className="relative z-40 grid shrink-0 grid-cols-9 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
        aria-label={t('editor.panels')}
        data-tour="panels"
      >
        <TabButton active={open === null} onClick={close} label={t('editor.transcript')} icon={Captions} testId="sheet-tab-transcript" />
        {TABS.map(({ id, icon }) => (
          <TabButton
            key={id}
            active={open === id}
            onClick={() => show(id)}
            label={t(`editor.panel.${id}` as MessageKey)}
            icon={icon}
            testId={`sheet-tab-${id}`}
            expanded={open === id}
          />
        ))}
      </nav>
    </section>
  )
}

function TabButton({
  active,
  onClick,
  label,
  icon: Icon,
  testId,
  expanded,
}: {
  active: boolean
  onClick: () => void
  label: string
  icon: typeof Type
  testId: string
  expanded?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-expanded={expanded}
      data-testid={testId}
      className={cx('relative flex h-[3.75rem] flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors', active ? 'text-fg' : 'text-muted')}
    >
      <span className={cx('grid h-7 w-10 max-w-full place-items-center rounded-full transition-all duration-200', active ? 'scale-100 bg-sun/20' : 'scale-90')}>
        <Icon className="size-[18px]" aria-hidden />
      </span>
      <span className="max-w-full truncate px-0.5">{label}</span>
    </button>
  )
}
