import { PRESETS, searchStyles } from '../../../src/captions/presets'
import type { CaptionStyle, StyleCategory } from '../../../src/captions/types'

export interface StyleSummary {
  id: string
  name: string
  tagline: string
  category?: StyleCategory
  font: string
  wordAnimation: string
  tags: string[]
}

export function summarize(s: CaptionStyle): StyleSummary {
  return {
    id: s.id,
    name: s.name,
    tagline: s.tagline,
    category: s.category,
    font: s.font.family,
    wordAnimation: s.animation.word,
    tags: [...(s.tags ?? [])],
  }
}

/** Every built-in caption style (the same ones as the web app), optionally filtered. */
export function listStyles(opts: { query?: string; category?: StyleCategory } = {}): StyleSummary[] {
  return searchStyles(PRESETS, opts.query ?? '', { category: opts.category ?? 'all' }).map(summarize)
}

export class UnknownStyleError extends Error {
  constructor(id: string) {
    super(`Unknown style "${id}". Run \`chhobicut styles\` to list them.`)
    this.name = 'UnknownStyleError'
  }
}

/** Strict lookup (getPreset silently falls back to the default; agents should hear about typos). */
export function resolveStyle(id: string | undefined): CaptionStyle {
  const s = PRESETS.find((p) => p.id === (id ?? 'hormozi'))
  if (!s) throw new UnknownStyleError(id ?? '')
  return s
}
