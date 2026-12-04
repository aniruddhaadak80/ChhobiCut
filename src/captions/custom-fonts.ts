/**
 * Fonts the user uploads (TTF / OTF / WOFF / WOFF2). They never leave the device: the bytes live in
 * IndexedDB and are registered as @font-face rules backed by blob URLs. Because they are real
 * @font-face rules, the exporter's `collectFontSpecs` picks them up and the export worker loads the
 * same file, so the preview and the export render identically.
 */
import { createStore as createIdb, del, entries, set } from 'idb-keyval'

export type FontFormat = 'truetype' | 'opentype' | 'woff' | 'woff2'

export interface CustomFont {
  family: string
  fileName: string
  format: FontFormat
  data: ArrayBuffer
  addedAt: number
}

export const MAX_FONT_BYTES = 15 * 1024 * 1024

/** Detect a font file from its first four bytes. */
export function sniffFontFormat(bytes: Uint8Array): FontFormat | null {
  if (bytes.length < 4) return null
  const tag = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3])
  if (tag === 'wOF2') return 'woff2'
  if (tag === 'wOFF') return 'woff'
  if (tag === 'OTTO') return 'opentype'
  if (tag === 'true' || (bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0)) return 'truetype'
  return null
}

/** A readable family name from a file name: "MyBrand-Bold_v2.woff2" → "MyBrand Bold v2". */
export function familyFromFileName(name: string): string {
  const base = name
    .replace(/\.[^.]+$/, '')
    .replace(/[-_.]+/g, ' ')
    .replace(/[^\p{L}\p{N} ]+/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48)
  return base || 'Custom font'
}

/** Pick a family name that does not clash with built-in or already-uploaded fonts. */
export function uniqueFamily(name: string, taken: Iterable<string>): string {
  const used = new Set(Array.from(taken, (f) => f.toLowerCase()))
  if (!used.has(name.toLowerCase())) return name
  for (let i = 2; i < 100; i++) {
    const next = `${name} ${i}`
    if (!used.has(next.toLowerCase())) return next
  }
  return `${name} ${Date.now().toString(36)}`
}

/** CSS for one uploaded font. A weight range means every style weight uses the file as-is. */
export function fontFaceCss(family: string, url: string, format: FontFormat): string {
  const safe = family.replace(/["\\]/g, '')
  return `@font-face{font-family:"${safe}";src:url("${url}") format("${format}");font-weight:100 900;font-style:normal;font-display:block;}`
}

// ── registry (in-memory list + DOM registration) ───────────────────────

const db = typeof indexedDB !== 'undefined' ? createIdb('chhobicut-fonts', 'fonts') : undefined
let fonts: CustomFont[] = []
const urls = new Map<string, string>()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export function subscribeCustomFonts(l: () => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

export function getCustomFonts(): readonly CustomFont[] {
  return fonts
}

export function isCustomFamily(family: string | null | undefined): boolean {
  return !!family && fonts.some((f) => f.family === family)
}

function register(font: CustomFont): void {
  if (typeof document === 'undefined' || urls.has(font.family)) return
  const mime = font.format === 'woff2' ? 'font/woff2' : font.format === 'woff' ? 'font/woff' : font.format === 'opentype' ? 'font/otf' : 'font/ttf'
  const url = URL.createObjectURL(new Blob([font.data], { type: mime }))
  urls.set(font.family, url)
  const el = document.createElement('style')
  el.dataset.ocFont = font.family
  el.textContent = fontFaceCss(font.family, url, font.format)
  document.head.appendChild(el)
}

function unregister(family: string): void {
  const url = urls.get(family)
  if (url) URL.revokeObjectURL(url)
  urls.delete(family)
  if (typeof document === 'undefined') return
  for (const el of Array.from(document.querySelectorAll<HTMLStyleElement>('style[data-oc-font]'))) if (el.dataset.ocFont === family) el.remove()
}

/** Load every stored font (call once at startup). */
export async function restoreCustomFonts(): Promise<void> {
  if (!db) return
  try {
    const all = (await entries<string, CustomFont>(db)).map(([, f]) => f).sort((a, b) => a.addedAt - b.addedAt)
    for (const f of all) if (!fonts.some((x) => x.family === f.family)) {
      register(f)
      fonts = [...fonts, f]
    }
    emit()
  } catch {
    /* storage unavailable: uploads still work for this session */
  }
}

export class FontUploadError extends Error {
  constructor(public code: 'format' | 'size' | 'parse') {
    super(code === 'format' ? 'Not a TTF, OTF, WOFF or WOFF2 font' : code === 'size' ? 'Font file is larger than 15 MB' : 'The font could not be read')
    this.name = 'FontUploadError'
  }
}

/**
 * Add a font from raw bytes. Validates the format, checks the browser can parse it, stores it and
 * registers it. Resolves with the family name to use.
 */
export async function addCustomFont(fileName: string, data: ArrayBuffer, reserved: Iterable<string> = [], familyHint?: string): Promise<CustomFont> {
  if (data.byteLength > MAX_FONT_BYTES) throw new FontUploadError('size')
  const format = sniffFontFormat(new Uint8Array(data, 0, Math.min(4, data.byteLength)))
  if (!format) throw new FontUploadError('format')
  const existing = fonts.find((f) => f.family === familyHint && f.data.byteLength === data.byteLength)
  if (existing) return existing
  const family = uniqueFamily(familyHint?.trim() || familyFromFileName(fileName), [...reserved, ...fonts.map((f) => f.family)])
  if (typeof FontFace !== 'undefined') {
    try {
      await new FontFace(family, data.slice(0)).load()
    } catch {
      throw new FontUploadError('parse')
    }
  }
  const font: CustomFont = { family, fileName, format, data, addedAt: Date.now() }
  register(font)
  fonts = [...fonts, font]
  emit()
  if (db) await set(family, font, db).catch(() => undefined)
  if (typeof document !== 'undefined' && document.fonts) await document.fonts.load(`400 48px "${family}"`).catch(() => undefined)
  return font
}

export async function removeCustomFont(family: string): Promise<void> {
  unregister(family)
  fonts = fonts.filter((f) => f.family !== family)
  emit()
  if (db) await del(family, db).catch(() => undefined)
}

// ── base64 helpers for brand-kit files ─────────────────────────────────

export function bytesToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

export function base64ToBytes(b64: string): ArrayBuffer {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out.buffer
}
