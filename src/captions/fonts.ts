// Self-hosted fonts (precached by the service worker, so captions render offline).
import '@fontsource/montserrat/latin-800.css'
import '@fontsource/montserrat/latin-900.css'
import '@fontsource/poppins/latin-600.css'
import '@fontsource/poppins/latin-700.css'
import '@fontsource/poppins/latin-800.css'
import '@fontsource/anton/latin-400.css'
import '@fontsource/bebas-neue/latin-400.css'
import '@fontsource/archivo-black/latin-400.css'
import '@fontsource/luckiest-guy/latin-400.css'
import '@fontsource/bangers/latin-400.css'
import '@fontsource/permanent-marker/latin-400.css'
import '@fontsource/space-grotesk/latin-700.css'
import '@fontsource/dm-serif-display/latin-400.css'
import '@fontsource/instrument-serif/latin-400.css'
import '@fontsource/instrument-serif/latin-400-italic.css'
import '@fontsource/caveat/latin-700.css'
import '@fontsource/noto-sans-bengali/bengali-700.css'
import '@fontsource/noto-sans-devanagari/devanagari-700.css'
import '@fontsource-variable/geist'
import '@fontsource-variable/bricolage-grotesque'
import '@fontsource-variable/geist-mono'
import { restoreCustomFonts } from './custom-fonts'

/** Scripts the latin display fonts lack fall back to these. */
export const FALLBACK_STACK = '"Noto Sans Bengali", "Noto Sans Devanagari", "Geist Variable", system-ui, sans-serif'
export const EMOJI_STACK = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif'

export function fontString(family: string, weight: number, sizePx: number, italic = false): string {
  return `${italic ? 'italic ' : ''}${weight} ${Math.round(sizePx * 100) / 100}px "${family}", ${FALLBACK_STACK}`
}

/** Resolve once the given family/weight is ready for canvas use. */
export async function ensureFont(family: string, weight: number, sample = 'Aa'): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return
  try {
    await document.fonts.load(`${weight} 48px "${family}"`, sample)
  } catch {
    /* fall back silently */
  }
}

// Re-register fonts the user uploaded in earlier sessions (stored in IndexedDB).
if (typeof window !== 'undefined' && typeof indexedDB !== 'undefined') void restoreCustomFonts()
