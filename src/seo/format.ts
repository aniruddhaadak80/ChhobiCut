import type { SeoLocale } from './routes'

const DATE_LOCALE: Record<SeoLocale, string> = { en: 'en-GB', bn: 'bn-IN', hi: 'hi-IN' }

/** An ISO date (YYYY-MM-DD) as a long, localised date, the same on the server and in the browser. */
export function formatDate(iso: string, locale: SeoLocale): string {
  return new Intl.DateTimeFormat(DATE_LOCALE[locale], { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`))
}
