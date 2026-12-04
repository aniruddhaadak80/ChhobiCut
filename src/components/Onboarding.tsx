import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { X } from 'lucide-react'
import { useT, type MessageKey } from '../i18n'
import { useUi } from '../state/store'
import { Button, IconButton } from './ui'

/** Where each step points: elements carry a matching `data-tour` attribute. */
const STEPS = [
  { anchor: 'transcript', title: 'tour.1.title', body: 'tour.1.body' },
  { anchor: 'panels', title: 'tour.2.title', body: 'tour.2.body' },
  { anchor: 'export', title: 'tour.3.title', body: 'tour.3.body' },
] as const satisfies readonly { anchor: string; title: MessageKey; body: MessageKey }[]

export const TOUR_KEY = 'oc:tour'
const CARD_W = 300

function seen(): boolean {
  try {
    return localStorage.getItem(TOUR_KEY) === 'done'
  } catch {
    return true
  }
}

function markSeen(): void {
  try {
    localStorage.setItem(TOUR_KEY, 'done')
  } catch {
    /* private mode: the tour simply shows again next time */
  }
}

/** Visible anchor for a step, or null when it is hidden at this screen size. */
function findAnchor(name: string): HTMLElement | null {
  const all = document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`)
  for (const el of all) {
    const r = el.getBoundingClientRect()
    if (r.width > 0 && r.height > 0) return el
  }
  return null
}

function place(r: DOMRect): CSSProperties {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const gap = 12
  const clampX = (x: number) => Math.max(8, Math.min(vw - CARD_W - 8, x))
  if (vw - r.right >= CARD_W + gap * 2) return { left: r.right + gap, top: Math.max(8, Math.min(vh - 220, r.top + 16)) }
  if (r.left >= CARD_W + gap * 2) return { left: r.left - CARD_W - gap, top: Math.max(8, Math.min(vh - 220, r.top + 16)) }
  if (vh - r.bottom >= 200) return { left: clampX(r.right - CARD_W), top: r.bottom + gap }
  return { left: clampX(r.left + r.width / 2 - CARD_W / 2), bottom: Math.max(8, vh - r.top + gap) }
}

/**
 * First-run coach marks for the editor: three short, skippable steps that point at the
 * transcript, the design panels and Export. Shown once per browser.
 */
export function Onboarding() {
  const t = useT()
  const dialogOpen = useUi((s) => s.dialog !== null)
  const [step, setStep] = useState<number | null>(null)
  const [rect, setRect] = useState<DOMRect | null>(null)

  // Wait a beat so the editor has laid out and the first frame is on screen.
  useEffect(() => {
    if (seen()) return
    const id = setTimeout(() => setStep(0), 700)
    return () => clearTimeout(id)
  }, [])

  const finish = useCallback(() => {
    markSeen()
    setStep(null)
  }, [])

  const measure = useCallback(() => {
    if (step === null) return
    const el = findAnchor(STEPS[step].anchor)
    if (!el) {
      // Hidden at this size: skip ahead rather than point at nothing.
      if (step < STEPS.length - 1) setStep(step + 1)
      else finish()
      return
    }
    setRect(el.getBoundingClientRect())
  }, [step, finish])

  // Measure on the next frame and whenever the layout changes (resize, panel switches).
  useEffect(() => {
    if (step === null) return
    const raf = requestAnimationFrame(measure)
    const ro = new ResizeObserver(() => measure())
    ro.observe(document.body)
    window.addEventListener('resize', measure)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [step, measure])

  useEffect(() => {
    if (step === null) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !dialogOpen) finish()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [step, dialogOpen, finish])

  if (step === null || !rect || dialogOpen) return null
  const s = STEPS[step]
  const last = step === STEPS.length - 1

  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none fixed z-40 rounded-2xl ring-2 ring-sun shadow-[0_0_0_4px_rgba(250,204,21,0.25)] transition-all"
        style={{ left: rect.left + 2, top: rect.top + 2, width: Math.max(0, rect.width - 4), height: Math.max(0, rect.height - 4) }}
      />
      <div
        role="dialog"
        aria-modal="false"
        aria-labelledby="oc-tour-title"
        aria-describedby="oc-tour-body"
        data-testid="onboarding"
        className="fixed z-50 rounded-2xl border border-line bg-surface p-4 text-fg shadow-2xl animate-rise"
        style={{ width: CARD_W, ...place(rect) }}
      >
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <div className="font-mono text-[10px] uppercase tracking-wider text-muted">{t('tour.step', { n: step + 1, total: STEPS.length })}</div>
            <h2 id="oc-tour-title" className="mt-1 font-display text-base font-semibold">
              {t(s.title)}
            </h2>
          </div>
          <IconButton label={t('common.skip')} onClick={finish} className="-mr-2 -mt-2">
            <X className="size-4" />
          </IconButton>
        </div>
        <p id="oc-tour-body" className="mt-1.5 text-sm text-muted">
          {t(s.body)}
        </p>
        <div className="mt-4 flex items-center justify-between gap-2">
          <button type="button" onClick={finish} className="text-xs text-muted underline-offset-4 hover:text-fg hover:underline">
            {t('common.skip')}
          </button>
          <Button size="sm" variant="primary" onClick={() => (last ? finish() : setStep(step + 1))} data-testid="onboarding-next">
            {last ? t('common.gotIt') : t('common.next')}
          </Button>
        </div>
      </div>
    </>
  )
}
