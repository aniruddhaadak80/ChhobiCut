/**
 * Register the app's caption fonts (the same @fontsource files the browser uses) with
 * @napi-rs/canvas, so a style renders with its real typeface in Node.
 */
import { readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { FALLBACK_FAMILIES } from '../../../src/render/font-stack'

type Fonts = { registerFromPath(path: string, alias?: string): unknown; families: { family: string }[] }

/** Family name → @fontsource package. Variable families live under @fontsource-variable. */
export function fontPackage(family: string): string {
  const variable = / Variable$/.test(family)
  const slug = family.replace(/ Variable$/, '').toLowerCase().replace(/\s+/g, '-')
  return variable ? `@fontsource-variable/${slug}` : `@fontsource/${slug}`
}

const registered = new Set<string>()
const require = createRequire(import.meta.url)

/** Scripts registered per family: the latin display fonts plus Bengali/Devanagari fallbacks. */
const SUBSETS = /-(latin|latin-ext|bengali|devanagari)-/

/** Register `families` (plus the Bengali/Devanagari/Geist fallbacks). Unknown families are skipped. */
export function registerFonts(fonts: Fonts, families: readonly string[]): string[] {
  const ok: string[] = []
  for (const family of [...new Set([...families, ...FALLBACK_FAMILIES])]) {
    if (registered.has(family)) {
      ok.push(family)
      continue
    }
    let dir: string
    try {
      dir = join(dirname(require.resolve(`${fontPackage(family)}/package.json`)), 'files')
    } catch {
      continue
    }
    const files = readdirSync(dir).filter((f) => f.endsWith('.woff2') && SUBSETS.test(f))
    for (const f of files) fonts.registerFromPath(join(dir, f), family)
    if (files.length) {
      registered.add(family)
      ok.push(family)
    }
  }
  return ok
}

/** True when a colour emoji font is installed (otherwise styles render without emoji instead of tofu). */
export function hasEmojiFont(fonts: Fonts): boolean {
  return fonts.families.some((f) => /color emoji|segoe ui emoji|twemoji|emojione/i.test(f.family))
}
