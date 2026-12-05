/**
 * Named brand-kit presets: saved in localStorage and portable as JSON files
 * (`*.ockit.json`), optionally with the uploaded fonts embedded so a kit works on another device.
 */
import { DEFAULT_OVERLAYS, type ProgressBarOverlay, type TitleOverlay } from './overlays'
import { LIMITS } from '../security/limits'
import { DEFAULT_BRAND, type BrandKit, type SafeZoneId } from './types'

export const KIT_KIND = 'chhobicut/brand-kit'
export const KIT_VERSION = 1
const KITS_KEY = 'oc:brand-kits'

export interface KitFont {
  family: string
  fileName: string
  /** Base64 font bytes. */
  data: string
}

export interface NamedKit {
  id: string
  name: string
  /** Caption style to switch to when applied (optional). */
  styleId?: string
  brand: BrandKit
  /** Progress bar and title look (title text is not part of a kit). */
  progress?: ProgressBarOverlay
  title?: Omit<TitleOverlay, 'text'>
  savedAt: number
}

export interface KitFile {
  kind: typeof KIT_KIND
  version: number
  kits: (Omit<NamedKit, 'id' | 'savedAt'> & { fonts?: KitFont[] })[]
}

// ── validation ──────────────────────────────────────────────────────────

const COLOR_RE = /^(#[0-9a-f]{3,8}|(rgb|rgba|hsl|hsla)\([0-9.,%\s/deg-]{1,60}\)|[a-z]{3,20})$/i
const SAFE_ZONES: SafeZoneId[] = ['none', 'tiktok', 'reels', 'shorts']

const str = (v: unknown, max = 80): string | null => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null)
const color = (v: unknown): string | null => {
  const s = str(v, 64)
  return s && COLOR_RE.test(s) ? s : null
}
const num = (v: unknown, lo: number, hi: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback

/** Coerce untrusted input into a valid brand kit (unknown keys dropped, values clamped). */
export function sanitizeBrand(raw: unknown): BrandKit {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const brand: BrandKit = {
    fontFamily: str(r.fontFamily),
    textColor: color(r.textColor),
    activeColor: color(r.activeColor),
    emphasisColor: color(r.emphasisColor),
    positionY: num(r.positionY, 0.05, 0.95, DEFAULT_BRAND.positionY),
    scale: num(r.scale, 0.5, 1.8, DEFAULT_BRAND.scale),
    safeZone: SAFE_ZONES.includes(r.safeZone as SafeZoneId) ? (r.safeZone as SafeZoneId) : DEFAULT_BRAND.safeZone,
    showSafeZone: false,
  }
  if (typeof r.positionX === 'number') brand.positionX = num(r.positionX, 0.05, 0.95, 0.5)
  return brand
}

function sanitizeProgress(raw: unknown): ProgressBarOverlay | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const d = DEFAULT_OVERLAYS.progress
  return {
    enabled: r.enabled === true,
    position: r.position === 'top' ? 'top' : 'bottom',
    color: color(r.color) ?? d.color,
    track: r.track === '' ? '' : (color(r.track) ?? d.track),
    thickness: num(r.thickness, 0.002, 0.03, d.thickness),
  }
}

function sanitizeTitle(raw: unknown): Omit<TitleOverlay, 'text'> | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const d = DEFAULT_OVERLAYS.title
  return {
    enabled: r.enabled === true,
    look: r.look === 'banner' || r.look === 'outline' ? r.look : 'pill',
    y: num(r.y, 0.05, 0.95, d.y),
    color: color(r.color) ?? d.color,
    background: color(r.background) ?? d.background,
    duration: num(r.duration, 0, 600, d.duration),
  }
}

export type ParseResult = { ok: true; kits: KitFile['kits'] } | { ok: false; error: 'json' | 'kind' | 'empty' }

/** Parse a kit file (a whole file, a single kit, or a bare brand object). */
export function parseKitFile(text: string): ParseResult {
  let raw: unknown
  if (typeof text !== 'string' || text.length > LIMITS.kitChars) return { ok: false, error: 'json' }
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: 'json' }
  }
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'kind' }
  const r = raw as Record<string, unknown>
  let list: unknown[]
  if (r.kind === KIT_KIND && Array.isArray(r.kits)) list = r.kits
  else if (r.kind === KIT_KIND && r.brand) list = [r]
  else if ('brand' in r) list = [r]
  else if ('positionY' in r || 'fontFamily' in r || 'scale' in r) list = [{ name: 'Imported kit', brand: r }]
  else return { ok: false, error: 'kind' }
  const kits = list.slice(0, 50).flatMap((item, i) => {
    if (!item || typeof item !== 'object') return []
    const k = item as Record<string, unknown>
    const fonts = Array.isArray(k.fonts)
      ? k.fonts.flatMap((f) => {
          const ff = (f ?? {}) as Record<string, unknown>
          const family = str(ff.family)
          const data = typeof ff.data === 'string' && /^[A-Za-z0-9+/=\s]+$/.test(ff.data) ? ff.data : null
          return family && data ? [{ family, fileName: str(ff.fileName, 200) ?? `${family}.ttf`, data }] : []
        })
      : undefined
    return [
      {
        name: str(k.name, 60) ?? `Kit ${i + 1}`,
        styleId: str(k.styleId, 40) ?? undefined,
        brand: sanitizeBrand(k.brand),
        progress: sanitizeProgress(k.progress),
        title: sanitizeTitle(k.title),
        ...(fonts?.length ? { fonts } : {}),
      },
    ]
  })
  return kits.length ? { ok: true, kits } : { ok: false, error: 'empty' }
}

export function kitFile(kits: KitFile['kits']): KitFile {
  return { kind: KIT_KIND, version: KIT_VERSION, kits }
}

/** A safe download name for a kit. */
export function kitFileName(name: string): string {
  const slug = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40)
  return `${slug || 'brand-kit'}.ockit.json`
}

// ── saved kits (localStorage) ───────────────────────────────────────────

const listeners = new Set<() => void>()
let cache: NamedKit[] | null = null

function read(): NamedKit[] {
  if (cache) return cache
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KITS_KEY) : null
    const list = raw ? (JSON.parse(raw) as unknown[]) : []
    cache = Array.isArray(list)
      ? list.flatMap((k) => {
          const r = (k ?? {}) as Record<string, unknown>
          const id = str(r.id)
          if (!id) return []
          return [
            {
              id,
              name: str(r.name, 60) ?? 'Kit',
              styleId: str(r.styleId, 40) ?? undefined,
              brand: sanitizeBrand(r.brand),
              progress: sanitizeProgress(r.progress),
              title: sanitizeTitle(r.title),
              savedAt: typeof r.savedAt === 'number' ? r.savedAt : 0,
            },
          ]
        })
      : []
  } catch {
    cache = []
  }
  return cache
}

function write(kits: NamedKit[]): void {
  cache = kits
  try {
    localStorage.setItem(KITS_KEY, JSON.stringify(kits))
  } catch {
    /* ignore quota / private mode */
  }
  listeners.forEach((l) => l())
}

export function listKits(): NamedKit[] {
  return read()
}

export function subscribeKits(l: () => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

export function saveKit(kit: Omit<NamedKit, 'id' | 'savedAt'> & { id?: string }): NamedKit {
  const kits = read()
  const sameName = kits.find((k) => k.name.toLowerCase() === kit.name.toLowerCase())
  const id = kit.id ?? sameName?.id ?? `kit-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const next: NamedKit = { ...kit, id, brand: { ...kit.brand, showSafeZone: false }, savedAt: Date.now() }
  write([next, ...kits.filter((k) => k.id !== id)].slice(0, 40))
  return next
}

export function deleteKit(id: string): void {
  write(read().filter((k) => k.id !== id))
}

/** Test hook: forget the in-memory cache. */
export function _resetKitCache(): void {
  cache = null
}
