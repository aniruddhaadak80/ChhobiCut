import { Keyboard, Languages, Monitor, Moon, Search, Sun } from 'lucide-react'
import { MOD, setPaletteOpen } from '../app/palette'
import { cycleTheme, useThemePref, type ThemePref } from '../app/theme'
import { getLocale, LOCALES, setLocale, useT, type Locale, type MessageKey } from '../i18n'
import { setUi } from '../state/store'
import { cx } from '../lib/cx'
import { IconButton } from './ui'

export const REPO_URL = 'https://github.com/aniruddhaadak80/ChhobiCut'

const THEME_ICON = { dark: Moon, light: Sun, system: Monitor } as const

/** Command palette trigger with its shortcut, sized for headers. */
export function PaletteButton({ className = 'inline-flex' }: { className?: string }) {
  const t = useT()
  return (
    <button
      type="button"
      onClick={() => setPaletteOpen(true)}
      aria-keyshortcuts="Control+K Meta+K"
      title={`${t('palette.title')} (${MOD}+K)`}
      data-testid="palette-trigger"
      className={cx(
        'h-9 items-center gap-2 whitespace-nowrap rounded-full border border-line bg-surface/60 pl-3 pr-1.5 text-[13px] text-muted transition-colors hover:border-line-strong hover:text-fg',
        className,
      )}
    >
      <Search className="size-3.5" aria-hidden />
      <span className="sr-only xl:not-sr-only">{t('palette.short')}</span>
      <kbd className="rounded-md border border-line bg-raised px-1.5 py-0.5 font-mono text-[10px] text-muted">{MOD} K</kbd>
    </button>
  )
}

/** Theme, language, shortcuts and GitHub — shared by landing and editor headers. */
export function TopControls({ showShortcuts = true, githubClassName }: { showShortcuts?: boolean; githubClassName?: string }) {
  const t = useT()
  const pref = useThemePref()
  const ThemeIcon = THEME_ICON[pref]
  const themeName = (p: ThemePref) => t(`theme.${p}` as MessageKey)
  return (
    <div className="flex items-center gap-0.5">
      <PaletteButton className="mr-1 hidden md:inline-flex" />
      <label className="relative inline-flex size-9 items-center justify-center rounded-full text-muted hover:bg-raised hover:text-fg" title={t('nav.language')}>
        <Languages className="size-4" />
        <select
          aria-label={t('nav.language')}
          value={getLocale()}
          onChange={(e) => setLocale(e.target.value as Locale)}
          className="absolute inset-0 cursor-pointer opacity-0"
        >
          {LOCALES.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>
      </label>
      <IconButton
        label={`${t('nav.theme')}: ${themeName(pref)}`}
        onClick={cycleTheme}
        data-testid="theme-toggle"
        data-theme-pref={pref}
      >
        <ThemeIcon className="size-4 transition-transform duration-300 [button:active_&]:rotate-45" />
      </IconButton>
      {showShortcuts && (
        <IconButton label={t('nav.shortcuts')} onClick={() => setUi({ dialog: 'shortcuts' })} className="hidden sm:inline-flex" aria-keyshortcuts="?">
          <Keyboard className="size-4" />
        </IconButton>
      )}
      <a
        href={REPO_URL}
        target="_blank"
        rel="noreferrer"
        aria-label={t('nav.github')}
        title={t('nav.github')}
        className={cx('inline-flex size-9 items-center justify-center rounded-full text-muted hover:bg-raised hover:text-fg', githubClassName)}
      >
        <GithubIcon className="size-4" />
      </a>
    </div>
  )
}

export function GithubIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.42c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.53-1.33-1.29-1.69-1.29-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.71 1.26 3.37.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.42-2.7 5.39-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
    </svg>
  )
}
