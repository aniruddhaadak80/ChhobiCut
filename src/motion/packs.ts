/**
 * Style packs: one click sets the caption style, motion graphics, cut transitions, colour grade,
 * finishing look and music mood together. Packs are declarative data (validated by `PackSchema`)
 * and every recipe is an original ChhobiCut implementation.
 */
import { z } from 'zod'
import { isKeyword } from '../captions/keywords'
import { PRESETS } from '../captions/presets'
import type { BedId } from '../audio/settings'
import { sourceToEditedTime } from '../engine/cutlist'
import type { TimeRange } from '../engine/types'
import { MOTION_FONTS, newItem, type Palette } from './defaults'
import { graphemes } from './text'
import { DEFAULT_GRADE, DEFAULT_LOOK, LOG_PROFILES, TEMPLATE_KINDS, TRANSITION_KINDS, type Grade, type Look, type MotionItem, type MotionSettings, type TemplateKind } from './types'

/** Where a pack places a graphic. */
export type GraphicAnchor = 'intro' | 'outro' | 'keywords' | 'numbers' | 'chapters' | 'speaker'

export interface GraphicRecipe {
  kind: TemplateKind
  at: GraphicAnchor
  /** Cap on how many items this recipe adds. */
  max?: number
  y?: number
  x?: number
  scale?: number
  duration?: number
}

export type MusicMood = BedId | 'none'

export interface StylePack {
  id: string
  name: string
  tagline: string
  /** Caption style preset id. */
  captionStyle: string
  /** Caption block vertical position. */
  captionY?: number
  palette: Palette
  font: string
  graphics: GraphicRecipe[]
  progressBar?: { color: string; position: 'top' | 'bottom' }
  look: Partial<Look> & { transition: Look['transition'] }
  grade: Partial<Omit<Grade, 'lut' | 'enabled'>>
  music: { mood: MusicMood; volumeDb: number }
  /** Gallery swatch: two colours. */
  swatch: [string, string]
  tags: string[]
}

const color = z.string().min(1).max(64)
const pt = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)])
const wheel = z.object({ x: z.number().min(-1).max(1), y: z.number().min(-1).max(1), l: z.number().min(-1).max(1) })

export const PackSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(2).max(40),
  tagline: z.string().min(4).max(90),
  captionStyle: z.string().refine((id) => PRESETS.some((p) => p.id === id), 'unknown caption style'),
  captionY: z.number().min(0.1).max(0.95).optional(),
  palette: z.object({ primary: color, accent: color, text: color }),
  font: z.string().refine((f) => MOTION_FONTS.some((m) => m.family === f), 'font is not bundled'),
  graphics: z
    .array(
      z.object({
        kind: z.enum(TEMPLATE_KINDS as [TemplateKind, ...TemplateKind[]]),
        at: z.enum(['intro', 'outro', 'keywords', 'numbers', 'chapters', 'speaker']),
        max: z.number().int().min(1).max(20).optional(),
        x: z.number().min(0).max(1).optional(),
        y: z.number().min(0).max(1).optional(),
        scale: z.number().min(0.3).max(3).optional(),
        duration: z.number().min(0.5).max(30).optional(),
      }),
    )
    .min(1),
  progressBar: z.object({ color, position: z.enum(['top', 'bottom']) }).optional(),
  look: z.object({
    transition: z.object({ kind: z.enum(TRANSITION_KINDS as [Look['transition']['kind'], ...Look['transition']['kind'][]]), duration: z.number().min(0.05).max(2) }),
    vignette: z.number().min(0).max(1).optional(),
    grain: z.number().min(0).max(1).optional(),
    letterbox: z.number().min(0).max(0.2).optional(),
    wash: z.string().max(64).optional(),
    scanlines: z.number().min(0).max(1).optional(),
  }),
  grade: z.object({
    log: z.enum(LOG_PROFILES as [Grade['log'], ...Grade['log'][]]).optional(),
    exposure: z.number().min(-2).max(2).optional(),
    contrast: z.number().min(-1).max(1).optional(),
    saturation: z.number().min(0).max(2).optional(),
    temperature: z.number().min(-1).max(1).optional(),
    tint: z.number().min(-1).max(1).optional(),
    lift: wheel.optional(),
    gamma: wheel.optional(),
    gain: wheel.optional(),
    curves: z.object({ master: z.array(pt), r: z.array(pt), g: z.array(pt), b: z.array(pt) }).optional(),
    lutStrength: z.number().min(0).max(1).optional(),
  }),
  music: z.object({ mood: z.enum(['lofi', 'upbeat', 'ambient', 'none']), volumeDb: z.number().min(-40).max(0) }),
  swatch: z.tuple([color, color]),
  tags: z.array(z.string()).min(1),
})

const S = (x: number, y: number) => [x, y] as [number, number]
const ID: [number, number][] = [S(0, 0), S(1, 1)]
const curves = (master: [number, number][], r = ID, g = ID, b = ID) => ({ master, r, g, b })

export const STYLE_PACKS: StylePack[] = [
  {
    id: 'clean-os',
    name: 'Clean OS',
    tagline: 'Bright, airy product-launch talking head with glassy cards',
    captionStyle: 'minimal',
    captionY: 0.78,
    palette: { primary: 'rgba(255,255,255,0.92)', accent: '#0A84FF', text: '#111111' },
    font: 'Geist Variable',
    graphics: [
      { kind: 'title-card', at: 'intro', y: 0.3 },
      { kind: 'callout', at: 'keywords', max: 2 },
      { kind: 'stat-card', at: 'numbers', max: 2, y: 0.32 },
    ],
    look: { transition: { kind: 'zoom', duration: 0.3 }, vignette: 0.05 },
    grade: { exposure: 0.15, contrast: 0.05, saturation: 0.95, temperature: -0.05, curves: curves([S(0, 0.03), S(0.5, 0.53), S(1, 1)]) },
    music: { mood: 'upbeat', volumeDb: -22 },
    swatch: ['#F5F5F7', '#0A84FF'],
    tags: ['apple', 'product', 'clean', 'tech'],
  },
  {
    id: 'caption-news',
    name: 'Caption News',
    tagline: 'Big chunky captions, keyword on a yellow block, source tags',
    captionStyle: 'headline',
    captionY: 0.68,
    palette: { primary: '#111111', accent: '#FFD400', text: '#FFFFFF' },
    font: 'Archivo Black',
    graphics: [
      { kind: 'lower-third', at: 'speaker', y: 0.12, x: 0.05 },
      { kind: 'highlight', at: 'keywords', max: 3, y: 0.38 },
      { kind: 'counter', at: 'numbers', max: 2, y: 0.38 },
    ],
    progressBar: { color: '#FFD400', position: 'top' },
    look: { transition: { kind: 'whip', duration: 0.25 } },
    grade: { contrast: 0.15, saturation: 1.1 },
    music: { mood: 'upbeat', volumeDb: -20 },
    swatch: ['#111111', '#FFD400'],
    tags: ['news', 'bold', 'yellow', 'explainer'],
  },
  {
    id: 'swiss-grid',
    name: 'Swiss Grid',
    tagline: 'Strict grid poster: black, white and one red',
    captionStyle: 'classic-box',
    captionY: 0.8,
    palette: { primary: '#FFFFFF', accent: '#E30613', text: '#111111' },
    font: 'Space Grotesk',
    graphics: [
      { kind: 'title-card', at: 'intro', y: 0.22 },
      { kind: 'progress-steps', at: 'chapters', y: 0.05 },
      { kind: 'stat-card', at: 'numbers', max: 2, y: 0.3 },
    ],
    look: { transition: { kind: 'dip', duration: 0.2 } },
    grade: { contrast: 0.2, saturation: 0.6, curves: curves([S(0, 0), S(0.25, 0.2), S(0.75, 0.82), S(1, 1)]) },
    music: { mood: 'ambient', volumeDb: -24 },
    swatch: ['#FFFFFF', '#E30613'],
    tags: ['grid', 'design', 'minimal', 'poster'],
  },
  {
    id: 'tactile-paper',
    name: 'Tactile Paper',
    tagline: 'Warm printed-paper feel: grain, marker highlights, stop-motion type',
    captionStyle: 'marker',
    captionY: 0.74,
    palette: { primary: '#F4ECDD', accent: '#FFB703', text: '#2B2118' },
    font: 'Caveat',
    graphics: [
      { kind: 'typewriter', at: 'intro', y: 0.28 },
      { kind: 'highlight', at: 'keywords', max: 3, y: 0.3 },
    ],
    look: { transition: { kind: 'dip', duration: 0.35 }, grain: 0.55, vignette: 0.3, wash: 'rgba(244,224,190,0.10)' },
    grade: { temperature: 0.35, saturation: 0.8, contrast: -0.05, lift: { x: 0.15, y: 0.05, l: 0.04 } },
    music: { mood: 'lofi', volumeDb: -20 },
    swatch: ['#F4ECDD', '#FFB703'],
    tags: ['paper', 'warm', 'handmade', 'craft'],
  },
  {
    id: 'kinetic-doc',
    name: 'Kinetic Doc',
    tagline: 'Black-and-white archive doc with one red accent and popping words',
    captionStyle: 'stamp',
    captionY: 0.7,
    palette: { primary: '#000000', accent: '#FF2D2D', text: '#FFFFFF' },
    font: 'Anton',
    graphics: [
      { kind: 'word-pop', at: 'keywords', max: 4, y: 0.35 },
      { kind: 'title-card', at: 'intro', y: 0.4 },
      { kind: 'counter', at: 'numbers', max: 2, y: 0.36 },
    ],
    look: { transition: { kind: 'flash', duration: 0.2 }, grain: 0.4, vignette: 0.45 },
    grade: { saturation: 0, contrast: 0.3, curves: curves([S(0, 0.02), S(0.3, 0.22), S(0.7, 0.8), S(1, 0.97)]) },
    music: { mood: 'ambient', volumeDb: -18 },
    swatch: ['#000000', '#FF2D2D'],
    tags: ['documentary', 'black and white', 'archive', 'kinetic'],
  },
  {
    id: 'hologram-hud',
    name: 'Hologram HUD',
    tagline: 'Cyan wireframe scan: target callouts, scanlines and glitch cuts',
    captionStyle: 'cyber',
    captionY: 0.76,
    palette: { primary: 'rgba(0,20,30,0.75)', accent: '#00E5FF', text: '#E0FBFF' },
    font: 'Geist Mono Variable',
    graphics: [
      { kind: 'callout', at: 'keywords', max: 3 },
      { kind: 'typewriter', at: 'intro', y: 0.25 },
      { kind: 'stat-card', at: 'numbers', max: 2, y: 0.3 },
    ],
    look: { transition: { kind: 'glitch', duration: 0.3 }, scanlines: 0.6, vignette: 0.4, wash: 'rgba(0,229,255,0.07)' },
    grade: { temperature: -0.45, saturation: 0.7, contrast: 0.15, gain: { x: -0.2, y: -0.2, l: 0 } },
    music: { mood: 'ambient', volumeDb: -20 },
    swatch: ['#001820', '#00E5FF'],
    tags: ['sci-fi', 'hud', 'tech', 'glitch'],
  },
  {
    id: 'whiteboard',
    name: 'Whiteboard',
    tagline: 'Marker-board explainer: handwritten steps and highlights',
    captionStyle: 'handwritten',
    captionY: 0.82,
    palette: { primary: '#FFFFFF', accent: '#2563EB', text: '#1F2937' },
    font: 'Permanent Marker',
    graphics: [
      { kind: 'title-card', at: 'intro', y: 0.25 },
      { kind: 'progress-steps', at: 'chapters', y: 0.04 },
      { kind: 'highlight', at: 'keywords', max: 3, y: 0.28 },
    ],
    look: { transition: { kind: 'blur', duration: 0.3 } },
    grade: { exposure: 0.2, saturation: 0.9, temperature: -0.05 },
    music: { mood: 'lofi', volumeDb: -24 },
    swatch: ['#FFFFFF', '#2563EB'],
    tags: ['explainer', 'education', 'teacher', 'tutorial'],
  },
  {
    id: 'data-story',
    name: 'Data Story',
    tagline: 'Numbers come alive: counters, stat cards and a bar-chart race',
    captionStyle: 'podcast',
    captionY: 0.82,
    palette: { primary: '#0F172A', accent: '#34D399', text: '#F8FAFC' },
    font: 'Bricolage Grotesque Variable',
    graphics: [
      { kind: 'chart-race', at: 'intro', y: 0.4, duration: 6 },
      { kind: 'stat-card', at: 'numbers', max: 3, y: 0.32 },
      { kind: 'lower-third', at: 'speaker', y: 0.12, x: 0.05 },
    ],
    progressBar: { color: '#34D399', position: 'bottom' },
    look: { transition: { kind: 'zoom', duration: 0.25 } },
    grade: { contrast: 0.1, saturation: 1.05, temperature: -0.1 },
    music: { mood: 'upbeat', volumeDb: -22 },
    swatch: ['#0F172A', '#34D399'],
    tags: ['data', 'charts', 'finance', 'stats'],
  },
  {
    id: 'bollywood-masala',
    name: 'Bollywood Masala',
    tagline: 'Filmy, colourful and loud: gold type, burn cuts, warm punchy grade',
    captionStyle: 'sunset',
    captionY: 0.7,
    palette: { primary: '#7A0C2E', accent: '#FFC93C', text: '#FFF4E0' },
    font: 'Montserrat',
    graphics: [
      { kind: 'title-card', at: 'intro', y: 0.35 },
      { kind: 'word-pop', at: 'keywords', max: 4, y: 0.36 },
      { kind: 'counter', at: 'numbers', max: 1, y: 0.36 },
    ],
    look: { transition: { kind: 'burn', duration: 0.4 }, vignette: 0.25 },
    grade: { saturation: 1.35, contrast: 0.2, temperature: 0.3, tint: 0.1, gain: { x: 0.25, y: 0.1, l: 0.03 } },
    music: { mood: 'upbeat', volumeDb: -16 },
    swatch: ['#7A0C2E', '#FFC93C'],
    tags: ['bollywood', 'india', 'filmy', 'colourful', 'masala'],
  },
  {
    id: 'kolkata-noir',
    name: 'Kolkata Film Noir',
    tagline: 'Monochrome rain-soaked noir with cinema bars and serif titles',
    captionStyle: 'cinema',
    captionY: 0.8,
    palette: { primary: 'rgba(0,0,0,0.7)', accent: '#E8D9B0', text: '#F5F5F5' },
    font: 'DM Serif Display',
    graphics: [
      { kind: 'title-card', at: 'intro', y: 0.45, duration: 3.5 },
      { kind: 'lower-third', at: 'speaker', y: 0.7, x: 0.06 },
    ],
    look: { transition: { kind: 'dip', duration: 0.5 }, grain: 0.5, vignette: 0.6, letterbox: 0.1 },
    grade: { saturation: 0.05, contrast: 0.35, exposure: -0.15, curves: curves([S(0, 0), S(0.2, 0.1), S(0.6, 0.62), S(1, 0.95)]) },
    music: { mood: 'ambient', volumeDb: -18 },
    swatch: ['#0B0B0B', '#E8D9B0'],
    tags: ['noir', 'kolkata', 'cinema', 'monochrome', 'bengali'],
  },
  {
    id: 'step-deck',
    name: 'Step Deck',
    tagline: 'Numbered tips deck: chapter bar, big italic numerals, word cards',
    captionStyle: 'hormozi-box',
    captionY: 0.72,
    palette: { primary: '#111111', accent: '#22C55E', text: '#FFFFFF' },
    font: 'Montserrat',
    graphics: [
      { kind: 'progress-steps', at: 'chapters', y: 0.05 },
      { kind: 'counter', at: 'numbers', max: 3, y: 0.34 },
      { kind: 'word-pop', at: 'keywords', max: 2, y: 0.36 },
    ],
    look: { transition: { kind: 'whip', duration: 0.25 } },
    grade: { contrast: 0.12, saturation: 1.1 },
    music: { mood: 'upbeat', volumeDb: -20 },
    swatch: ['#111111', '#22C55E'],
    tags: ['tips', 'list', 'steps', 'howto'],
  },
  {
    id: 'lofi-diary',
    name: 'Lo-fi Diary',
    tagline: 'Soft vlog diary: faded film grade, typewriter notes, lo-fi bed',
    captionStyle: 'typewriter',
    captionY: 0.78,
    palette: { primary: 'rgba(30,24,20,0.75)', accent: '#F9A8D4', text: '#FFF7ED' },
    font: 'Instrument Serif',
    graphics: [
      { kind: 'typewriter', at: 'intro', y: 0.3 },
      { kind: 'typewriter', at: 'outro', y: 0.3 },
    ],
    look: { transition: { kind: 'blur', duration: 0.45 }, grain: 0.35, vignette: 0.3 },
    grade: { saturation: 0.75, contrast: -0.12, temperature: 0.2, lift: { x: 0.1, y: -0.15, l: 0.06 }, curves: curves([S(0, 0.08), S(1, 0.94)]) },
    music: { mood: 'lofi', volumeDb: -18 },
    swatch: ['#1E1814', '#F9A8D4'],
    tags: ['vlog', 'lofi', 'diary', 'soft', 'film'],
  },
  {
    id: 'neon-nights',
    name: 'Neon Nights',
    tagline: 'Glowing signs, magenta-teal split tone and glitchy cuts',
    captionStyle: 'neon-tube',
    captionY: 0.72,
    palette: { primary: 'rgba(20,0,30,0.7)', accent: '#FF3EA5', text: '#E9FBFF' },
    font: 'Bebas Neue',
    graphics: [
      { kind: 'word-pop', at: 'keywords', max: 3, y: 0.36 },
      { kind: 'title-card', at: 'intro', y: 0.38 },
    ],
    look: { transition: { kind: 'glitch', duration: 0.3 }, vignette: 0.45 },
    grade: { saturation: 1.25, contrast: 0.2, lift: { x: -0.2, y: -0.25, l: 0 }, gain: { x: 0.3, y: -0.1, l: 0 } },
    music: { mood: 'upbeat', volumeDb: -18 },
    swatch: ['#14001E', '#FF3EA5'],
    tags: ['neon', 'night', 'club', 'synthwave'],
  },
  {
    id: 'podcast-pro',
    name: 'Podcast Pro',
    tagline: 'Calm two-shot podcast: name straps, quote highlights, natural grade',
    captionStyle: 'podcast',
    captionY: 0.82,
    palette: { primary: '#1E293B', accent: '#F59E0B', text: '#F8FAFC' },
    font: 'Poppins',
    graphics: [
      { kind: 'lower-third', at: 'speaker', y: 0.7, x: 0.06 },
      { kind: 'highlight', at: 'keywords', max: 2, y: 0.3 },
    ],
    progressBar: { color: '#F59E0B', position: 'bottom' },
    look: { transition: { kind: 'none', duration: 0.3 }, vignette: 0.15 },
    grade: { contrast: 0.08, saturation: 1.0, temperature: 0.08 },
    music: { mood: 'none', volumeDb: -24 },
    swatch: ['#1E293B', '#F59E0B'],
    tags: ['podcast', 'interview', 'calm', 'natural'],
  },
]

export function getPack(id: string): StylePack | undefined {
  return STYLE_PACKS.find((p) => p.id === id)
}

// ── applying a pack ──

export interface PackContext {
  /** Caption words of the edit (source times), cut words removed. */
  words: readonly { id: string; text: string; start: number; end: number }[]
  kept: readonly TimeRange[]
  /** Edited duration, seconds. */
  duration: number
  /** Project name (title card fallback). */
  title: string
}

const NUMBER = /^[-+]?[$₹€£]?\d[\d,.]*(k|m|b|%|x|cr|lakh)?$/i
const INDIC_DIGITS = /[০-৯०-९]/
/** Shortest card (seconds) a spoken number is shortened to so the next number can have its own. */
const MIN_NUMBER_CARD = 1.5

function parseSpokenNumber(raw: string): { value: number; prefix: string; suffix: string; decimals: number } | null {
  let s = raw.replace(/[“”"'!?;:)(]/g, '')
  // Indic digits → latin.
  s = s.replace(/[০-৯]/g, (c) => String(c.charCodeAt(0) - 0x09e6)).replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 0x0966))
  s = s.replace(/[.,]$/, '')
  if (!NUMBER.test(s)) return null
  const m = s.match(/^([-+]?)([$₹€£]?)([\d,.]+)(k|m|b|%|x|cr|lakh)?$/i)
  if (!m) return null
  const num = Number(m[3].replace(/,/g, ''))
  if (!Number.isFinite(num) || num === 0) return null
  const unit = (m[4] ?? '').toLowerCase()
  const decimals = (m[3].split('.')[1] ?? '').length
  const suffix = unit === '%' ? '%' : unit === 'x' ? '×' : unit ? unit.toUpperCase() : ''
  return { value: (m[1] === '-' ? -1 : 1) * num, prefix: m[2], suffix, decimals: Math.min(2, decimals) }
}

/** Keyword test that also works for Bengali / Hindi words (where letter count is a poor signal). */
export function packKeyword(text: string): boolean {
  if (isKeyword(text)) return true
  const w = text.replace(/[.,!?।"'“”]/g, '')
  return !/^[\p{Script=Latin}\d]*$/u.test(w) && graphemes(w).length >= 3
}

const edited = (t: number, kept: readonly TimeRange[]) => sourceToEditedTime(t, kept)

/** Build the motion items a pack's recipes place on this edit. Deterministic. */
export function packItems(pack: StylePack, ctx: PackContext): MotionItem[] {
  const font = MOTION_FONTS.find((f) => f.family === pack.font) ?? MOTION_FONTS[0]
  const items: MotionItem[] = []
  const D = Math.max(0.5, ctx.duration)
  const busy: [number, number][] = []
  const free = (a: number, b: number) => busy.every(([x, y]) => b <= x || a >= y)
  const place = (kind: TemplateKind, start: number, r: GraphicRecipe, over: Partial<MotionItem>, maxDuration = Infinity) => {
    const base = newItem(kind, start, pack.palette, font)
    const duration = Math.min(r.duration ?? base.duration, maxDuration, Math.max(0.5, D - start))
    if (kind !== 'progress-steps' && !free(start, start + duration)) return false
    items.push({ ...base, id: `${pack.id}-${kind}-${items.length}`, duration, x: r.x ?? base.x, y: r.y ?? base.y, scale: r.scale ?? 1, ...over })
    if (kind !== 'progress-steps') busy.push([start, start + duration])
    return true
  }
  const timed = ctx.words
    .map((w) => ({ ...w, at: edited(w.start, ctx.kept) }))
    .filter((w): w is typeof w & { at: number } => w.at != null)
  const sentence = (from: number, maxWords = 6) => {
    const out: string[] = []
    for (let i = from; i < timed.length && out.length < maxWords; i++) {
      out.push(timed[i].text)
      if (/[.!?।]$/.test(timed[i].text)) break
    }
    return out.join(' ').replace(/[.,!?।]+$/, '')
  }
  for (const r of pack.graphics) {
    const max = r.max ?? 1
    switch (r.at) {
      case 'intro': {
        if (r.kind === 'chart-race') {
          place(r.kind, 0.3, r, {})
          break
        }
        const head = sentence(0) || ctx.title
        const toks = head.split(/\s+/)
        const longest = toks.reduce((a, b, i) => (b.length > toks[a].length ? i : a), 0)
        const marked = toks.map((w, i) => (i === longest && r.kind !== 'typewriter' ? `*${w}*` : w)).join(' ')
        place(r.kind, 0, r, { text: marked, subtext: r.kind === 'title-card' ? ctx.title : '' })
        break
      }
      case 'outro': {
        const start = Math.max(0, D - (r.duration ?? 3))
        const tail = timed.length ? sentence(Math.max(0, timed.length - 6)) : ctx.title
        place(r.kind, start, r, { text: tail })
        break
      }
      case 'speaker':
        place(r.kind, Math.min(1.2, D * 0.1), r, { text: ctx.title, subtext: '' })
        break
      case 'chapters': {
        const n = Math.max(2, Math.min(5, Math.round(D / 12)))
        const steps: string[] = []
        for (let i = 0; i < n; i++) {
          const at = (i / n) * D
          const w = timed.find((x) => x.at >= at && packKeyword(x.text))
          steps.push(w ? w.text.replace(/[.,!?।]+$/, '') : `${i + 1}`)
        }
        place(r.kind, 0, r, { steps, duration: D })
        break
      }
      case 'numbers': {
        let n = 0
        // Numbers spoken close together each get a card: one ends just before the next number starts.
        const numeric = timed.filter((w) => parseSpokenNumber(w.text))
        for (const w of timed) {
          if (n >= max) break
          const num = parseSpokenNumber(w.text)
          if (!num) continue
          const following = numeric[numeric.indexOf(w) + 1]
          const gap = following ? following.at - 0.15 - Math.max(0, w.at - 0.15) : Infinity
          const cap = gap >= MIN_NUMBER_CARD ? gap : Infinity
          const prev = timed[timed.indexOf(w) - 1]?.text ?? ''
          const next = timed[timed.indexOf(w) + 1]?.text ?? ''
          const label = (r.kind === 'stat-card' ? `${prev} ${w.text} ${next}` : next).replace(/[.,!?।]+/g, '').trim()
          const digits = INDIC_DIGITS.test(w.text) ? (/[০-৯]/.test(w.text) ? 'bengali' : 'devanagari') : 'latin'
          const ok = place(r.kind, Math.max(0, w.at - 0.15), r, {
            value: num.value,
            from: 0,
            prefix: num.prefix,
            suffix: num.suffix,
            decimals: num.decimals,
            digits,
            grouping: digits === 'latin' ? 'intl' : 'indian',
            text: r.kind === 'stat-card' ? label : '',
            subtext: r.kind === 'counter' ? next.replace(/[.,!?।]+/g, '') : '',
          }, cap)
          if (ok) n++
        }
        break
      }
      case 'keywords': {
        let n = 0
        // Spread picks over the edit: at most one per D / max window.
        const win = D / Math.max(1, max)
        let nextAt = 1.5
        for (let i = 0; i < timed.length && n < max; i++) {
          const w = timed[i]
          if (w.at < nextAt || !packKeyword(w.text) || parseSpokenNumber(w.text)) continue
          const phrase = [timed[i - 1]?.text, `*${w.text.replace(/[.,!?।]+$/, '')}*`, timed[i + 1]?.text?.replace(/[.,!?।]+$/, '')].filter(Boolean).join(' ')
          const over: Partial<MotionItem> =
            r.kind === 'callout' ? { text: w.text.replace(/[.,!?।]+$/, ''), target: { x: 0.68, y: 0.5 }, x: 0.3, y: r.y ?? 0.3 } : { text: phrase }
          if (place(r.kind, Math.max(0, w.at - 0.1), r, over)) {
            n++
            nextAt = w.at + win * 0.8
          }
        }
        break
      }
    }
  }
  return items.sort((a, b) => a.start - b.start)
}

/** Motion settings for a pack (items from `packItems`, grade and look from the pack). */
export function packMotion(pack: StylePack, ctx: PackContext, keepLut: MotionSettings['grade']['lut'] = null): MotionSettings {
  const grade: Grade = { ...DEFAULT_GRADE, ...pack.grade, curves: { ...DEFAULT_GRADE.curves, ...pack.grade.curves }, lut: keepLut, enabled: true }
  const look: Look = { ...DEFAULT_LOOK, ...pack.look }
  return { items: packItems(pack, ctx), grade, look, packId: pack.id }
}
