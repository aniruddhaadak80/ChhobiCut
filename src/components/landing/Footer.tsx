import { WifiOff } from 'lucide-react'
import { getLocale, useT } from '../../i18n'
import { Logo, Wordmark } from '../Logo'
import { REPO_URL } from '../TopControls'
import { GUIDE_IDS, hrefOf, ROUTES, routeById } from '../../seo/routes'

const LANGUAGE_HOMES = ROUTES.filter((r) => r.kind === 'home')
const LANGUAGE_NAMES = { en: 'English', bn: 'বাংলা', hi: 'हिन्दी' } as const

/**
 * `home` prefixes the in-page section links: '' on the landing itself, the landing's URL on the
 * guide pages (which have no #features etc. of their own).
 */
export function Footer({ home = '' }: { home?: string }) {
  const t = useT()
  const base = import.meta.env.BASE_URL
  const cols: { title: string; links: { label: string; href: string; external?: boolean }[] }[] = [
    {
      title: t('footer.product'),
      links: [
        { label: t('footer.features'), href: `${home}#features` },
        { label: t('footer.styles'), href: `${home}#styles` },
        { label: t('footer.compare'), href: `${home}#compare` },
        { label: t('footer.faq'), href: `${home}#faq` },
      ],
    },
    {
      title: t('seo.guides'),
      links: GUIDE_IDS.map((id) => {
        // The guide in the current interface language when it has been translated.
        const en = routeById(id)
        const r = ROUTES.find((x) => x.group === en.group && x.locale === getLocale()) ?? en
        return { label: r.name, href: hrefOf(r, base) }
      }),
    },
    {
      title: t('footer.resources'),
      links: [
        { label: 'GitHub', href: REPO_URL, external: true },
        { label: t('footer.selfHost'), href: `${REPO_URL}/blob/main/docs/SELF_HOSTING.md`, external: true },
        { label: t('footer.changelog'), href: `${REPO_URL}/blob/main/CHANGELOG.md`, external: true },
        { label: t('footer.issues'), href: `${REPO_URL}/issues`, external: true },
      ],
    },
    {
      title: t('footer.legal'),
      links: [
        { label: t('footer.license'), href: `${REPO_URL}/blob/main/LICENSE`, external: true },
        { label: t('footer.privacy'), href: `${home}#faq` },
        { label: t('footer.security'), href: `${REPO_URL}/blob/main/SECURITY.md`, external: true },
      ],
    },
  ]
  return (
    <footer className="relative z-10 border-t border-line bg-surface/40">
      <div className="mx-auto grid max-w-7xl gap-10 px-5 py-14 md:grid-cols-2 lg:grid-cols-[1.4fr_repeat(4,1fr)]">
        <div className="max-w-xs">
          <div className="flex items-center gap-2.5">
            <Logo size={28} />
            <Wordmark className="text-lg" />
          </div>
          <p className="mt-3 text-sm leading-relaxed text-muted">{t('footer.blurb')}</p>
          <p className="mt-2 text-xs text-muted">
            <a
              href="https://github.com/aniruddhaadak80/OpenCaptions"
              target="_blank"
              rel="noreferrer"
              className="underline decoration-line-strong underline-offset-4 hover:text-fg hover:decoration-sun"
            >
              {t('footer.engine')}
            </a>
          </p>
          <p className="mt-4 inline-flex items-center gap-2 text-xs text-muted">
            <WifiOff className="size-3.5" aria-hidden /> {t('footer.offline')}
          </p>
        </div>
        {cols.map((c) => (
          <nav key={c.title} aria-label={c.title}>
            <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">{c.title}</h2>
            <ul className="mt-3 space-y-2 text-sm">
              {c.links.map((l) => (
                <li key={l.label}>
                  <a
                    href={l.href}
                    {...(l.external ? { target: '_blank', rel: 'noreferrer' } : {})}
                    className="text-fg/85 underline-offset-4 transition-colors hover:text-fg hover:underline hover:decoration-sun"
                  >
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="border-t border-line">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-2 px-5 py-5 text-xs text-muted sm:flex-row">
          <span>
            © 2026 · {t('footer.made')}{' '}
            <a className="text-fg underline decoration-sun underline-offset-4" href="https://github.com/aniruddhaadak80" target="_blank" rel="noreferrer">
              Aniruddha Adak
            </a>
          </span>
          <nav aria-label={t('seo.languageNav')} className="flex items-center gap-3">
            {LANGUAGE_HOMES.map((r) => (
              <a key={r.id} href={hrefOf(r, base)} hrefLang={r.locale} lang={r.locale} className="text-fg underline-offset-4 hover:underline hover:decoration-sun">
                {LANGUAGE_NAMES[r.locale]}
              </a>
            ))}
          </nav>
          <span>{t('footer.noTracking')}</span>
        </div>
      </div>
    </footer>
  )
}
