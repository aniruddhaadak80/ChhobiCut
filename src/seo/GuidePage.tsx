import { useRef, useState } from 'react'
import { ArrowRight, ChevronRight, Loader2, Monitor, Moon, Play, Plus, Sun, Upload } from 'lucide-react'
import { openFile, openSample } from '../app/actions'
import { friendlyErrorKey, isLikelyVideo } from '../app/errors'
import { cycleTheme, useThemePref, type ThemePref } from '../app/theme'
import { Footer } from '../components/landing/Footer'
import { SectionHeading } from '../components/landing/CompareTable'
import { Logo, Wordmark } from '../components/Logo'
import { GithubIcon, REPO_URL } from '../components/TopControls'
import { Button, IconButton } from '../components/ui'
import { useT, type MessageKey } from '../i18n'
import { formatDate } from './format'
import { GUIDES } from './guides'
import type { Guide } from './guides/types'
import { alternatesOf, hrefOf, ROUTES, routeById, type SeoLocale, type SeoRoute } from './routes'

const THEME_ICON = { dark: Moon, light: Sun, system: Monitor } as const
const LANGUAGE_NAMES: Record<SeoLocale, string> = { en: 'English', bn: 'বাংলা', hi: 'हिन्दी' }

/** The home page in the guide's language (the English one when it has none). */
function homeFor(locale: SeoLocale): SeoRoute {
  return ROUTES.find((r) => r.kind === 'home' && r.locale === locale) ?? routeById('home')
}

/** A guide route in `locale` when translated, else the English one. */
function localized(id: string, locale: SeoLocale): SeoRoute {
  const en = routeById(id)
  return ROUTES.find((r) => r.group === en.group && r.locale === locale) ?? en
}

/**
 * One guide page (alternative pages, language pages, tools). Rendered to static HTML at build time
 * and again in the browser, where its buttons open a video straight into the editor.
 */
export function GuidePage({ route }: { route: SeoRoute }) {
  const guide: Guide | undefined = GUIDES[route.id]
  const t = useT()
  const base = import.meta.env.BASE_URL
  const home = hrefOf(homeFor(route.locale), base)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  if (!guide) throw new Error(`no guide content for ${route.id}`)

  const describe = (e: unknown) => {
    const key = friendlyErrorKey(e)
    return key ? t(key) : t('error.generic', { message: (e as Error)?.message ?? String(e) })
  }
  const run = async (open: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await open()
    } catch (e) {
      setError(describe(e))
      setBusy(false)
    }
  }
  const handleFile = (f: File) => {
    if (!isLikelyVideo(f)) {
      setError(t('error.unsupportedFile'))
      return
    }
    void run(() => openFile(f))
  }
  const choose = () => inputRef.current?.click()
  const sample = () => void run(() => openSample())

  const translations = alternatesOf(route).filter((r) => r.id !== route.id)

  return (
    <div className="relative min-h-dvh overflow-x-clip" data-testid="guide-page" data-route={route.id}>
      <a
        href="#main"
        className="sr-only z-[90] rounded-full bg-sun px-4 py-2 font-medium text-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        {t('nav.skip')}
      </a>
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[900px] overflow-hidden" aria-hidden>
        <div className="absolute -left-40 -top-40 size-[640px] rounded-full bg-sun/20 blur-[140px] dark:bg-sun/10" />
        <div className="absolute -right-40 top-40 size-[560px] rounded-full bg-rose/20 blur-[140px] dark:bg-rose/15" />
        <div className="oc-grain" />
      </div>

      <header className="sticky top-0 z-40 border-b border-line bg-bg/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-5 py-3.5">
          <a href={home} className="flex items-center gap-2.5" aria-label={`ChhobiCut, ${t('nav.home')}`}>
            <Logo size={32} />
            <Wordmark className="text-xl" />
          </a>
          <div className="ml-auto flex items-center gap-1.5">
            {translations.map((r) => (
              <a
                key={r.id}
                href={hrefOf(r, base)}
                hrefLang={r.locale}
                lang={r.locale}
                className="rounded-full px-3 py-1.5 text-sm text-muted transition-colors hover:bg-raised hover:text-fg"
                data-testid="guide-translation"
              >
                <span className="sr-only">{t('seo.readIn')} </span>
                {LANGUAGE_NAMES[r.locale]}
              </a>
            ))}
            <ThemeButton />
            <a
              href={REPO_URL}
              target="_blank"
              rel="noreferrer"
              aria-label={t('nav.github')}
              title={t('nav.github')}
              className="inline-flex size-9 items-center justify-center rounded-full text-muted hover:bg-raised hover:text-fg"
            >
              <GithubIcon className="size-4" />
            </a>
            <a
              href={home}
              className="ml-1 hidden items-center gap-2 rounded-full bg-fg px-4 py-2 text-sm font-medium text-bg transition-transform hover:scale-[1.03] active:scale-[0.97] sm:inline-flex"
            >
              {t('seo.openApp')} <ArrowRight className="size-4" aria-hidden />
            </a>
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="relative z-10 outline-none">
        <div className="mx-auto max-w-4xl px-5 pb-16 pt-8 lg:pt-12">
          <nav aria-label={t('seo.breadcrumb')} className="mb-6 text-sm text-muted">
            <ol className="flex flex-wrap items-center gap-1.5">
              <li>
                <a href={home} className="underline-offset-4 hover:text-fg hover:underline">
                  ChhobiCut
                </a>
              </li>
              <li aria-hidden>
                <ChevronRight className="size-3.5" />
              </li>
              <li>
                <span aria-current="page" className="text-fg">
                  {route.name}
                </span>
              </li>
            </ol>
          </nav>

          <p className="font-mono text-xs font-medium uppercase tracking-[0.18em] text-muted">
            {guide.kicker} ·{' '}
            <time dateTime={route.updated}>{t('seo.updated', { date: formatDate(route.updated, route.locale) })}</time>
          </p>
          <h1 className="mt-4 font-display text-[clamp(2.4rem,6vw,4.25rem)] font-extrabold leading-[0.98] tracking-[-0.04em]">{guide.h1}</h1>
          <p className="mt-5 max-w-2xl text-lg leading-relaxed text-muted">{guide.lede}</p>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={choose}
              disabled={busy}
              aria-busy={busy}
              data-testid="guide-choose"
              className="inline-flex h-12 items-center gap-2 rounded-full bg-sun px-6 text-[15px] font-semibold text-ink shadow-[var(--shadow-glow)] transition-transform hover:scale-[1.03] active:scale-[0.97] disabled:opacity-60"
            >
              {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Upload className="size-4" aria-hidden />}
              {busy ? t('hero.opening') : t('cta.drop')}
            </button>
            <Button size="lg" onClick={sample} disabled={busy} data-testid="guide-sample">
              <Play className="size-4 fill-current" aria-hidden /> {t('hero.sample')}
            </Button>
            <input
              ref={inputRef}
              type="file"
              accept="video/*,.mp4,.mov,.webm,.mkv,.m4v"
              className="hidden"
              tabIndex={-1}
              aria-hidden
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) handleFile(f)
              }}
            />
          </div>
          <p className="mt-3 text-sm text-muted">{t('hero.formats')}</p>
          <div aria-live="polite">
            {error && (
              <p role="alert" className="mt-3 animate-pop rounded-xl bg-cut/10 px-3 py-2 text-sm text-cut">
                {error}
              </p>
            )}
          </div>

          <div className="mt-10 space-y-4 text-base leading-relaxed">
            {guide.intro.map((p) => (
              <p key={p}>{p}</p>
            ))}
          </div>
        </div>

        <section className="mx-auto max-w-7xl px-5 pb-20" aria-labelledby="steps-title">
          <SectionHeading id="steps-title" kicker={t('seo.steps')} title={guide.stepsTitle} />
          <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {guide.steps.map((s, i) => (
              <li key={s.title} className="oc-lift relative flex gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-5">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-sun font-display text-base font-bold text-ink" aria-hidden>
                  {i + 1}
                </span>
                <div>
                  <h3 className="font-semibold">{s.title}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-muted">{s.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        {guide.comparison && <Comparison guide={guide} locale={route.locale} />}

        <div className="mx-auto max-w-3xl space-y-14 px-5 pb-20">
          {guide.sections.map((s, i) => (
            <section key={s.title} aria-labelledby={`section-${i}`}>
              <h2 id={`section-${i}`} className="font-display text-[clamp(1.6rem,3.2vw,2.2rem)] font-bold leading-[1.1] tracking-[-0.03em]">
                {s.title}
              </h2>
              {s.paras.map((p) => (
                <p key={p} className="mt-4 leading-relaxed text-muted">
                  {p}
                </p>
              ))}
              {s.bullets && (
                <ul className="mt-4 list-disc space-y-2 pl-6 leading-relaxed text-muted marker:text-sun">
                  {s.bullets.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>

        <section className="mx-auto max-w-3xl px-5 pb-20" aria-labelledby="guide-faq-title">
          <SectionHeading id="guide-faq-title" kicker={t('faq.kicker')} title={guide.faqTitle} />
          <div className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface" data-testid="guide-faq">
            {guide.faq.map((f) => (
              <details key={f.q} className="oc-faq group" name="oc-guide-faq">
                <summary className="flex cursor-pointer items-center gap-4 px-5 py-4 text-left font-medium transition-colors hover:bg-raised/50">
                  <span className="flex-1">{f.q}</span>
                  <span className="oc-faq-chevron grid size-7 shrink-0 place-items-center rounded-full bg-raised text-muted transition-transform duration-300">
                    <Plus className="size-4" aria-hidden />
                  </span>
                </summary>
                <div className="oc-faq-body px-5 pb-5 text-sm leading-relaxed text-muted">{f.a}</div>
              </details>
            ))}
          </div>
        </section>

        <section className="mx-auto max-w-7xl px-5 pb-20" aria-labelledby="related-title">
          <SectionHeading id="related-title" title={t('seo.related')} />
          <ul className="grid gap-4 sm:grid-cols-3">
            {guide.related.map((id) => {
              const r = localized(id, route.locale)
              return (
                <li key={id}>
                  <a
                    href={hrefOf(r, base)}
                    className="oc-lift group flex h-full flex-col justify-between gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-5"
                  >
                    <span className="font-semibold">{r.name}</span>
                    <span className="text-sm text-muted">{r.ogTitle}</span>
                    <ArrowRight className="size-4 text-muted transition-transform group-hover:translate-x-1" aria-hidden />
                  </a>
                </li>
              )
            })}
          </ul>
        </section>

        <section className="mx-auto max-w-7xl px-5 pb-24" aria-labelledby="cta-title">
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
                onClick={choose}
                disabled={busy}
                className="inline-flex h-12 items-center gap-2 rounded-full bg-sun px-6 text-[15px] font-semibold text-ink shadow-[var(--shadow-glow)] transition-transform hover:scale-[1.03] active:scale-[0.97]"
              >
                <Upload className="size-4" aria-hidden /> {t('cta.drop')}
              </button>
              <a
                href={home}
                className="inline-flex h-12 items-center gap-2 rounded-full border border-white/25 px-6 text-[15px] font-medium text-white transition-colors hover:bg-white/10"
              >
                {t('seo.openApp')} <ArrowRight className="size-4" aria-hidden />
              </a>
            </div>
          </div>
        </section>
      </main>

      <Footer home={home} />
    </div>
  )
}

function Comparison({ guide, locale }: { guide: Guide; locale: SeoLocale }) {
  const t = useT()
  const c = guide.comparison!
  return (
    <section className="mx-auto max-w-5xl px-5 pb-20" aria-labelledby="compare-title">
      <SectionHeading id="compare-title" kicker={t('compare.kicker')} title={c.title} lede={c.lede} />
      <div className="oc-scroll overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface" tabIndex={0} role="region" aria-labelledby="compare-title">
        <table className="w-full min-w-[640px] text-left text-sm" data-testid="guide-compare">
          <caption className="sr-only">{t('compare.caption', { date: formatDate(c.checked, locale) })}</caption>
          <thead>
            <tr className="border-b border-line text-xs uppercase tracking-wider text-muted">
              <th scope="col" className="px-4 py-3.5 font-semibold">
                {t('compare.feature')}
              </th>
              <th scope="col" className="px-4 py-3.5 font-semibold normal-case tracking-normal text-fg">
                {c.them}
              </th>
              <th scope="col" className="bg-sun/15 px-4 py-3.5 font-semibold normal-case tracking-normal text-fg">
                ChhobiCut
              </th>
            </tr>
          </thead>
          <tbody>
            {c.rows.map((r) => (
              <tr key={r.label} className="border-b border-line last:border-0">
                <th scope="row" className="px-4 py-3.5 align-top font-medium">
                  {r.label}
                </th>
                <td className="px-4 py-3.5 align-top text-muted">{r.them}</td>
                <td className="bg-sun/10 px-4 py-3.5 align-top font-medium">{r.us}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-muted">
        {t('seo.sources', { date: formatDate(c.checked, locale) })}{' '}
        {c.sources.map((s, i) => (
          <span key={s.url}>
            {i > 0 && ', '}
            <a href={s.url} target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-fg">
              {s.label}
            </a>
          </span>
        ))}
      </p>
    </section>
  )
}

function ThemeButton() {
  const t = useT()
  const pref = useThemePref()
  const Icon = THEME_ICON[pref]
  return (
    <IconButton label={`${t('nav.theme')}: ${t(`theme.${pref as ThemePref}` as MessageKey)}`} onClick={cycleTheme} data-testid="theme-toggle">
      <Icon className="size-4" />
    </IconButton>
  )
}

