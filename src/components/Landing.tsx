import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, Loader2, Play, Upload } from 'lucide-react'
import { openFile, openSample } from '../app/actions'
import { friendlyErrorKey, isLikelyVideo, LARGE_FILE_BYTES } from '../app/errors'
import { PRESETS } from '../captions/presets'
import { useT } from '../i18n'
import { formatBytes } from '../lib/media'
import { DemoCanvas } from './DemoCanvas'
import { Logo, Wordmark } from './Logo'
import { REPO_URL, TopControls, GithubIcon } from './TopControls'
import { Button } from './ui'
import { cx } from '../lib/cx'
import { HeroDemo } from './landing/HeroDemo'
import { Dashboard } from './landing/Dashboard'
import { FeatureGrid } from './landing/FeatureGrid'
import { Pillars } from './landing/Pillars'
import { CompareTable, SectionHeading } from './landing/CompareTable'
import { Faq } from './landing/Faq'
import { Footer } from './landing/Footer'
import { COMPETITORS } from './landing/pricing'

const LANE_BRAND = { scale: 1.5, positionY: 0.6 }

export function Landing() {
  const t = useT()
  const [drag, setDrag] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [scrolled, setScrolled] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const handleRef = useRef<(f: File) => void>(() => undefined)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  // Accept drops anywhere on the page, with a full-window target while dragging.
  useEffect(() => {
    let depth = 0
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth++
      setDrag(true)
    }
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault()
    }
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0 || !e.relatedTarget) setDrag(false)
    }
    const drop = (e: DragEvent) => {
      e.preventDefault()
      depth = 0
      setDrag(false)
      const f = e.dataTransfer?.files?.[0]
      if (f) handleRef.current(f)
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
  }, [])

  const describe = (e: unknown) => {
    const key = friendlyErrorKey(e)
    return key ? t(key) : t('error.generic', { message: (e as Error)?.message ?? String(e) })
  }

  async function handle(f: File) {
    setNotice(null)
    if (!isLikelyVideo(f)) {
      setError(t('error.unsupportedFile'))
      return
    }
    if (f.size > LARGE_FILE_BYTES) setNotice(t('error.tooLarge', { size: formatBytes(f.size) }))
    setBusy(true)
    setError(null)
    try {
      await openFile(f)
    } catch (e) {
      setError(describe(e))
      setBusy(false)
    }
  }
  useEffect(() => {
    handleRef.current = (f) => void handle(f)
  })

  const startSample = async () => {
    setBusy(true)
    try {
      await openSample()
    } catch (e) {
      setError(describe(e))
      setBusy(false)
    }
  }

  const focusDrop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' })
    document.querySelector<HTMLElement>('[data-testid="dropzone"]')?.focus({ preventScroll: true })
  }

  const showError = (msg: string) => {
    setError(msg)
    focusDrop()
  }

  return (
    <div className="relative min-h-dvh overflow-x-clip">
      <a
        href="#main"
        className="sr-only z-[90] rounded-full bg-sun px-4 py-2 font-medium text-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        {t('nav.skip')}
      </a>
      {/* Ambient backdrop */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[1400px] overflow-hidden" aria-hidden>
        <div className="absolute -left-40 -top-40 size-[640px] rounded-full bg-sun/20 blur-[140px] dark:bg-sun/10" />
        <div className="absolute -right-40 top-40 size-[560px] rounded-full bg-rose/20 blur-[140px] dark:bg-rose/15" />
        <div className="absolute left-1/3 top-[700px] size-[520px] rounded-full bg-ember/15 blur-[160px] dark:bg-ember/10" />
        <div className="oc-grain" />
      </div>

      <header
        className={cx(
          'sticky top-0 z-40 transition-[background-color,border-color,backdrop-filter] duration-300',
          scrolled ? 'border-b border-line bg-bg/90 backdrop-blur-xl' : 'border-b border-transparent',
        )}
      >
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-5 py-3.5">
          <a href="#main" className="flex items-center gap-2.5" aria-label="ChhobiCut">
            <Logo size={32} />
            <Wordmark className="text-xl" />
          </a>
          <span className="ml-1 hidden rounded-full border border-line px-2 py-0.5 font-mono text-[10px] text-muted sm:inline">v0.1 · MIT</span>
          <nav aria-label={t('nav.sections')} className="ml-6 hidden items-center gap-1 text-sm lg:flex">
            {(['features', 'styles', 'compare', 'faq'] as const).map((id) => (
              <a key={id} href={`#${id}`} className="rounded-full px-3 py-1.5 text-muted transition-colors hover:bg-raised hover:text-fg">
                {t(`footer.${id}`)}
              </a>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <TopControls showShortcuts={false} githubClassName="sm:hidden" />
            <a
              href={REPO_URL}
              target="_blank"
              rel="noreferrer"
              className="hidden items-center gap-2 rounded-full bg-fg px-4 py-2 text-sm font-medium text-bg transition-transform hover:scale-[1.03] active:scale-[0.97] sm:inline-flex"
            >
              <GithubIcon className="size-4" /> {t('nav.github')}
            </a>
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="outline-none">
        <div className="relative z-10 mx-auto grid max-w-7xl items-center gap-12 px-5 pb-20 pt-8 lg:grid-cols-[1.15fr_0.85fr] lg:pt-14">
          <section aria-labelledby="hero-title">
            <div className="inline-flex items-center gap-2 rounded-full border border-line bg-surface/70 px-3 py-1 text-xs text-muted backdrop-blur">
              <span className="size-1.5 rounded-full bg-emerald-500 shadow-[0_0_8px] shadow-emerald-500" />
              {t('hero.eyebrow')}
            </div>
            <h1 id="hero-title" className="mt-5 font-display text-[clamp(2.8rem,7vw,5.6rem)] font-extrabold leading-[0.92] tracking-[-0.04em]">
              {t('hero.title.1')}
              <br />
              <span className="oc-gradient-text">{t('hero.title.2')}</span>
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted">{t('hero.subtitle')}</p>

            {/* Drop zone */}
            <div
              role="button"
              tabIndex={0}
              aria-busy={busy}
              data-testid="dropzone"
              onClick={() => !busy && inputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  inputRef.current?.click()
                }
              }}
              className={cx(
                'group relative mt-8 cursor-pointer overflow-hidden rounded-[28px] p-[1.5px] transition-transform duration-300 ease-[var(--ease-out)]',
                drag ? 'scale-[1.02]' : 'hover:scale-[1.01] active:scale-[0.995]',
              )}
              style={{ background: 'linear-gradient(120deg,#facc15,#f97316,#ec4899,#facc15)', backgroundSize: '200% 100%' }}
            >
              <div className="flex flex-col items-center gap-4 rounded-[27px] bg-surface px-6 py-8 sm:flex-row sm:py-7">
                <div
                  className={cx(
                    'grid size-14 shrink-0 place-items-center rounded-2xl bg-sun text-ink transition-transform duration-300 group-hover:-rotate-6',
                    drag && 'rotate-6 scale-110',
                  )}
                >
                  {busy ? <Loader2 className="size-6 animate-spin" /> : <Upload className="size-6 transition-transform duration-300 group-hover:-translate-y-0.5" />}
                </div>
                <div className="text-center sm:text-left">
                  <div className="font-display text-xl font-semibold">{busy ? t('hero.opening') : drag ? t('hero.dropActive') : t('hero.drop')}</div>
                  <div className="text-sm text-muted">
                    <span className="underline decoration-sun decoration-2 underline-offset-4">{t('hero.browse')}</span> · {t('hero.formats')}
                  </div>
                </div>
                <ArrowRight className="ml-auto hidden size-5 text-muted transition-transform group-hover:translate-x-1 sm:block" />
              </div>
              <input
                ref={inputRef}
                type="file"
                accept="video/*,.mp4,.mov,.webm,.mkv,.m4v"
                className="hidden"
                data-testid="file-input"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) void handle(f)
                }}
              />
            </div>
            <div aria-live="polite">
              {error && (
                <p role="alert" data-testid="landing-error" className="mt-3 animate-pop rounded-xl bg-cut/10 px-3 py-2 text-sm text-cut">
                  {error}
                </p>
              )}
              {notice && !error && <p className="mt-3 animate-pop rounded-xl bg-sun/15 px-3 py-2 text-sm text-fg">{notice}</p>}
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button variant="secondary" onClick={startSample} disabled={busy} data-testid="open-sample">
                <Play className="size-4 fill-current" /> {t('hero.sample')}
              </Button>
              <span className="text-xs text-muted">{t('hero.compare')}</span>
            </div>
            <TrustRow />
            <PriceStrip />
          </section>

          <section className="relative mx-auto" aria-label={t('hero.previewLabel')}>
            <HeroDemo />
          </section>
        </div>

        <Dashboard onError={showError} />
        <Pillars />
        <FeatureGrid />
        <HowItWorks />

        <section id="styles" className="relative z-10 scroll-mt-20 pb-24" aria-labelledby="styles-title">
          <div className="mx-auto flex max-w-7xl items-end justify-between gap-4 px-5">
            <SectionHeading id="styles-title" kicker={t('hero.stylesCount', { count: PRESETS.length })} title={t('hero.styles')} lede={t('hero.styles.lede')} />
          </div>
          {/* Focusable so keyboard users can scroll the gallery with the arrow keys. */}
          <div
            tabIndex={0}
            role="region"
            aria-label={t('hero.stylesCount', { count: PRESETS.length })}
            className="oc-scroll flex gap-4 overflow-x-auto px-5 pb-4 [mask-image:linear-gradient(90deg,transparent,#000_3%,#000_97%,transparent)]"
          >
            {PRESETS.map((s, i) => (
              <figure key={s.id} className="w-[180px] shrink-0">
                <div className="oc-lift overflow-hidden rounded-3xl ring-1 ring-line">
                  <DemoCanvas
                    style={s}
                    text="Make every word count"
                    width={180}
                    height={320}
                    hue={(i * 37 + 200) % 360}
                    brand={LANE_BRAND}
                    label={t('hero.stylePreview', { name: s.name })}
                  />
                </div>
                <figcaption className="mt-2 px-1 text-sm font-semibold">
                  {s.name} <span className="block truncate text-xs font-normal text-muted">{s.tagline}</span>
                </figcaption>
              </figure>
            ))}
          </div>
        </section>

        <CompareTable onStart={focusDrop} />
        <Faq />

        <section className="relative z-10 mx-auto max-w-7xl px-5 pb-24" aria-labelledby="cta-title">
          <div className="relative overflow-hidden rounded-[2rem] bg-[#0b0b12] px-6 py-14 text-center text-white sm:px-12">
            <div aria-hidden className="pointer-events-none absolute -left-20 -top-24 size-80 rounded-full bg-sun/25 blur-3xl" />
            <div aria-hidden className="pointer-events-none absolute -bottom-24 -right-16 size-80 rounded-full bg-rose/30 blur-3xl" />
            <h2 id="cta-title" className="relative font-display text-[clamp(2rem,5vw,3.25rem)] font-extrabold leading-[1] tracking-[-0.035em]">
              {t('cta.title')}
            </h2>
            <p className="relative mx-auto mt-4 max-w-lg text-white/80">{t('cta.body')}</p>
            <div className="relative mt-8 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={focusDrop}
                className="inline-flex h-12 items-center gap-2 rounded-full bg-sun px-6 text-[15px] font-semibold text-ink shadow-[var(--shadow-glow)] transition-transform hover:scale-[1.03] active:scale-[0.97]"
              >
                <Upload className="size-4" aria-hidden /> {t('cta.drop')}
              </button>
              <button
                type="button"
                onClick={startSample}
                disabled={busy}
                className="inline-flex h-12 items-center gap-2 rounded-full border border-white/25 px-6 text-[15px] font-medium text-white transition-colors hover:bg-white/10 disabled:opacity-50"
              >
                <Play className="size-4 fill-current" aria-hidden /> {t('hero.sample')}
              </button>
            </div>
          </div>
        </section>
      </main>

      <Footer />

      {drag && (
        <div className="pointer-events-none fixed inset-0 z-[60] grid animate-fade place-items-center bg-overlay p-6 backdrop-blur-md" data-testid="drop-overlay" aria-hidden>
          <div className="flex w-full max-w-2xl flex-col items-center gap-4 rounded-[2rem] border-2 border-dashed border-sun bg-surface/80 px-8 py-16 text-center shadow-2xl">
            <div className="grid size-16 animate-pop place-items-center rounded-2xl bg-sun text-ink">
              <Upload className="size-7" />
            </div>
            <div className="font-display text-3xl font-bold">{t('hero.dropActive')}</div>
            <div className="text-sm text-muted">{t('hero.formats')}</div>
          </div>
        </div>
      )}
    </div>
  )
}

function PriceStrip() {
  const t = useT()
  const [submagic, opus] = COMPETITORS
  const rows = [
    { name: submagic.name, price: t('compare.from', { price: submagic.from }), mark: t('price.cloud') },
    { name: opus.name, price: t('compare.from', { price: opus.from }), mark: t('price.cloud') },
    { name: 'ChhobiCut', price: t('price.free'), mark: t('price.us'), us: true },
  ]
  return (
    <div className="mt-8 grid max-w-xl grid-cols-3 overflow-hidden rounded-2xl border border-line text-[11px] sm:text-xs" data-testid="price-strip">
      {rows.map((r) => (
        <div key={r.name} className={cx('min-w-0 px-2.5 py-3 sm:px-3', r.us ? 'bg-sun text-ink' : 'bg-surface/60 text-muted')}>
          <div className={cx('font-semibold', r.us ? 'text-ink' : 'text-fg')}>{r.name}</div>
          <div className={cx('mt-0.5 font-display text-sm font-bold leading-tight sm:text-base', !r.us && 'line-through decoration-cut/70')}>{r.price}</div>
          <div className={cx('mt-0.5', r.us ? 'text-ink/80' : 'text-muted')}>{r.mark}</div>
        </div>
      ))}
    </div>
  )
}

function TrustRow() {
  const t = useT()
  const items = [t('hero.trust.upload'), t('hero.trust.signup'), t('hero.trust.watermark'), t('hero.trust.offline')]
  return (
    <ul className="mt-5 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted" aria-label={t('hero.feature.private')}>
      {items.map((label) => (
        <li key={label} className="inline-flex items-center gap-1.5">
          <Check className="size-3.5 text-ok" aria-hidden /> {label}
        </li>
      ))}
    </ul>
  )
}

function HowItWorks() {
  const t = useT()
  const steps = [1, 2, 3] as const
  return (
    <section className="relative z-10 mx-auto max-w-7xl px-5 pb-24" aria-labelledby="how-title">
      <SectionHeading id="how-title" kicker={t('how.kicker')} title={t('hero.howTitle')} />
      <ol className="grid gap-4 sm:grid-cols-3">
        {steps.map((n) => (
          <li key={n} className="oc-lift relative flex gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-5">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-sun font-display text-base font-bold text-ink" aria-hidden>
              {n}
            </span>
            <div>
              <h3 className="font-semibold">{t(`hero.how.${n}`)}</h3>
              <p className="mt-1 text-sm text-muted">{t(`hero.how.${n}.d`)}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}
