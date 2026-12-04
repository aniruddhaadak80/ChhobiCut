// DOM-free copy of the font helpers in ../captions/fonts (which also imports the @fontsource CSS),
// so the renderer can run inside the export worker. Kept identical by font-stack.test.ts.

/** Scripts the latin display fonts lack fall back to these. */
export const FALLBACK_STACK = '"Noto Sans Bengali", "Noto Sans Devanagari", "Geist Variable", system-ui, sans-serif'
export const EMOJI_STACK = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif'

/** Families the fallback stack loads from the app's own @font-face rules. */
export const FALLBACK_FAMILIES = ['Noto Sans Bengali', 'Noto Sans Devanagari', 'Geist Variable'] as const

export function fontString(family: string, weight: number, sizePx: number, italic = false): string {
  return `${italic ? 'italic ' : ''}${weight} ${Math.round(sizePx * 100) / 100}px "${family}", ${FALLBACK_STACK}`
}
