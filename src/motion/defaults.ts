/** Default contents and fonts for each motion template. */
import type { MotionItem, TemplateKind } from './types'

/** Fonts the app ships (self-hosted, so they render offline and in the export worker). */
export const MOTION_FONTS: { family: string; weight: number; label: string }[] = [
  { family: 'Geist Variable', weight: 700, label: 'Geist' },
  { family: 'Bricolage Grotesque Variable', weight: 800, label: 'Bricolage' },
  { family: 'Montserrat', weight: 900, label: 'Montserrat' },
  { family: 'Poppins', weight: 700, label: 'Poppins' },
  { family: 'Anton', weight: 400, label: 'Anton' },
  { family: 'Bebas Neue', weight: 400, label: 'Bebas Neue' },
  { family: 'Archivo Black', weight: 400, label: 'Archivo Black' },
  { family: 'Space Grotesk', weight: 700, label: 'Space Grotesk' },
  { family: 'DM Serif Display', weight: 400, label: 'DM Serif' },
  { family: 'Instrument Serif', weight: 400, label: 'Instrument Serif' },
  { family: 'Caveat', weight: 700, label: 'Caveat' },
  { family: 'Permanent Marker', weight: 400, label: 'Marker' },
  { family: 'Geist Mono Variable', weight: 600, label: 'Geist Mono' },
  { family: 'Noto Sans Bengali', weight: 700, label: 'Noto Sans Bengali' },
  { family: 'Noto Sans Devanagari', weight: 700, label: 'Noto Sans Devanagari' },
]

export interface Palette {
  primary: string
  accent: string
  text: string
}

export const DEFAULT_PALETTE: Palette = { primary: '#111111', accent: '#FACC15', text: '#FFFFFF' }

const BASE: Record<TemplateKind, Partial<MotionItem> & { duration: number; x: number; y: number }> = {
  'title-card': { duration: 3, x: 0.5, y: 0.42, text: 'Your *big* idea', subtext: 'A short subtitle' },
  'lower-third': { duration: 4, x: 0.06, y: 0.72, text: 'Your Name', subtext: 'Creator · Kolkata' },
  callout: { duration: 3, x: 0.3, y: 0.3, text: 'Look here', subtext: '', target: { x: 0.65, y: 0.5 } },
  'progress-steps': { duration: 12, x: 0.5, y: 0.05, text: '', steps: ['Intro', 'Setup', 'Demo', 'Wrap'] },
  'word-pop': { duration: 3, x: 0.5, y: 0.45, text: 'This changes *everything*' },
  typewriter: { duration: 4, x: 0.5, y: 0.4, text: 'Type anything — বাংলা, हिन्दी, English.' },
  highlight: { duration: 4, x: 0.5, y: 0.4, text: 'The *one thing* that matters' },
  counter: { duration: 3, x: 0.5, y: 0.42, text: '', subtext: 'views', value: 1000000, from: 0, suffix: '+', grouping: 'intl' },
  'stat-card': { duration: 4, x: 0.5, y: 0.42, text: 'Monthly users', subtext: 'vs last month', value: 125000, from: 0, delta: 12.5, grouping: 'indian' },
  'chart-race': {
    duration: 8,
    x: 0.5,
    y: 0.45,
    text: 'Top languages',
    subtext: '2020 → 2026',
    series: [
      { label: 'Python', values: [30, 42, 55, 70] },
      { label: 'JavaScript', values: [45, 50, 56, 62] },
      { label: 'TypeScript', values: [12, 25, 41, 58] },
      { label: 'Rust', values: [5, 11, 20, 34] },
      { label: 'Go', values: [14, 18, 22, 27] },
    ],
  },
}

let counter = 0
function makeId(): string {
  counter++
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `m${Date.now().toString(36)}${counter}`
}

/** A new item of `kind` starting at `start` (edited seconds). */
export function newItem(kind: TemplateKind, start: number, palette: Palette = DEFAULT_PALETTE, font = MOTION_FONTS[0], over: Partial<MotionItem> = {}): MotionItem {
  const b = BASE[kind]
  return {
    id: makeId(),
    kind,
    start: Math.max(0, start),
    duration: b.duration,
    text: b.text ?? '',
    subtext: b.subtext ?? '',
    x: b.x,
    y: b.y,
    scale: 1,
    colors: { ...palette },
    font: { family: font.family, weight: font.weight },
    ...(b.value != null ? { value: b.value, from: b.from ?? 0 } : {}),
    ...(b.suffix ? { suffix: b.suffix } : {}),
    ...(b.grouping ? { grouping: b.grouping } : {}),
    ...(b.delta != null ? { delta: b.delta } : {}),
    ...(b.steps ? { steps: [...b.steps] } : {}),
    ...(b.target ? { target: { ...b.target } } : {}),
    ...(b.series ? { series: b.series.map((s) => ({ ...s, values: [...s.values] })) } : {}),
    ...over,
  }
}

/** Vertical slots tried, in order, when a new graphic would land on one already showing. */
const SLOTS = [0.42, 0.62, 0.24, 0.78, 0.12]
/** Half the vertical room a graphic takes, as a fraction of the frame height. */
const BAND = 0.09

/**
 * Pick a y for a graphic added at `start` that does not sit on top of another one showing at
 * the same time: its own default first, then the free slot nearest to it. Falls back to the
 * default when every slot is taken. Chapter bars are a thin strip and never collide.
 */
export function freeY(items: readonly MotionItem[], kind: TemplateKind, start: number, duration: number, y = BASE[kind].y): number {
  if (kind === 'progress-steps') return y
  const live = items.filter((i) => i.kind !== 'progress-steps' && i.start < start + duration && start < i.start + i.duration)
  const clear = (c: number) => live.every((i) => Math.abs(i.y - c) >= BAND * 2)
  if (clear(y)) return y
  const slot = [...SLOTS].sort((a, b) => Math.abs(a - y) - Math.abs(b - y)).find(clear)
  return slot ?? y
}

/** Parse the chart editor's text: one series per line, "Label, 10, 20, 30" (an optional #colour last). */
export function parseSeries(text: string): { label: string; values: number[]; color?: string }[] {
  const out: { label: string; values: number[]; color?: string }[] = []
  for (const line of text.split(/\r?\n/)) {
    const parts = line.split(/[,\t;]/).map((s) => s.trim()).filter(Boolean)
    if (parts.length < 2) continue
    let color: string | undefined
    if (/^#[0-9a-f]{3,8}$/i.test(parts[parts.length - 1])) color = parts.pop()
    const values = parts.slice(1).map(Number).filter(Number.isFinite)
    if (!values.length) continue
    out.push({ label: parts[0].slice(0, 40), values: values.slice(0, 50), ...(color ? { color } : {}) })
    if (out.length >= 10) break
  }
  return out
}

export function seriesToText(series: readonly { label: string; values: number[]; color?: string }[]): string {
  return series.map((s) => [s.label, ...s.values, ...(s.color ? [s.color] : [])].join(', ')).join('\n')
}
