/**
 * Motion graphics, looks and colour: the per-project data model (persisted on `Project.motion`).
 *
 * Everything here is plain, structured-clonable data. The renderer (./render) is a pure function of
 * this data and a frame time, so the live preview, the export worker and the CLI draw the same pixels.
 */

/** Motion-graphics templates. Each is drawn by ./templates. */
export type TemplateKind =
  | 'title-card'
  | 'lower-third'
  | 'callout'
  | 'progress-steps'
  | 'word-pop'
  | 'typewriter'
  | 'highlight'
  | 'counter'
  | 'stat-card'
  | 'chart-race'

export const TEMPLATE_KINDS: readonly TemplateKind[] = [
  'title-card',
  'lower-third',
  'callout',
  'progress-steps',
  'word-pop',
  'typewriter',
  'highlight',
  'counter',
  'stat-card',
  'chart-race',
]

/** Digits used by counters and charts (Indic numerals render in Noto Sans Bengali / Devanagari). */
export type DigitSystem = 'latin' | 'bengali' | 'devanagari'
/** Thousands grouping: 1,234,567 or the Indian 12,34,567. */
export type Grouping = 'intl' | 'indian' | 'none'

export interface ChartSeries {
  label: string
  /** Bar colour; empty = the template's palette. */
  color?: string
  /** One value per keyframe, keyframes spread evenly over the item's duration. */
  values: number[]
}

export interface MotionItem {
  id: string
  kind: TemplateKind
  /** Start on the edited (output) timeline, seconds. */
  start: number
  /** Seconds on screen, including the in and out animation. */
  duration: number
  /** Main text. In kinetic templates `*word*` marks an accent word. */
  text: string
  /** Second line: subtitle, role, label or chart title. */
  subtext: string
  /** Anchor, as fractions of the frame. */
  x: number
  y: number
  /** Size multiplier (1 = default). */
  scale: number
  colors: { primary: string; accent: string; text: string }
  font: { family: string; weight: number; italic?: boolean; uppercase?: boolean }
  /** Counter / stat card: target value, start value and formatting. */
  value?: number
  from?: number
  prefix?: string
  suffix?: string
  decimals?: number
  digits?: DigitSystem
  grouping?: Grouping
  /** Stat card: change shown under the value, e.g. +12.5 (percent). */
  delta?: number
  /** Progress steps: chapter labels. */
  steps?: string[]
  /** Callout: the point the arrow targets, fractions of the frame. */
  target?: { x: number; y: number }
  /** Chart race. */
  series?: ChartSeries[]
}

/** Cut transitions drawn at every join of the edit. */
export type TransitionKind = 'none' | 'flash' | 'dip' | 'zoom' | 'whip' | 'glitch' | 'burn' | 'blur'
export const TRANSITION_KINDS: readonly TransitionKind[] = ['none', 'flash', 'dip', 'zoom', 'whip', 'glitch', 'burn', 'blur']

/** Finishing touches drawn over the graded video, under the captions. */
export interface Look {
  transition: { kind: TransitionKind; /** seconds, centred on the cut */ duration: number }
  /** 0..1 darkened corners. */
  vignette: number
  /** 0..1 animated film grain. */
  grain: number
  /** 0..0.2 cinema bars, fraction of the frame height each. */
  letterbox: number
  /** Optional tint wash (CSS colour with alpha), e.g. a HUD cyan. */
  wash: string
  /** Scanlines for HUD / retro looks (0..1). */
  scanlines: number
}

/** Camera log profiles the grade can convert to Rec.709 (transfer curve only). */
export type LogProfile = 'none' | 'slog3' | 'clog3' | 'vlog' | 'logc3' | 'flog' | 'dlog' | 'generic'
export const LOG_PROFILES: readonly LogProfile[] = ['none', 'slog3', 'clog3', 'vlog', 'logc3', 'flog', 'dlog', 'generic']

/** A colour wheel: a hue push (x, y inside the unit disc) and a master offset. */
export interface Wheel {
  x: number
  y: number
  /** Luminance offset, -1..1. */
  l: number
}

export type CurvePoints = [number, number][]

export interface Curves {
  master: CurvePoints
  r: CurvePoints
  g: CurvePoints
  b: CurvePoints
}

/** A user .cube LUT, resampled to at most 33³ and stored as base64 little-endian uint16 RGB. */
export interface StoredLut {
  name: string
  size: number
  data: string
}

export interface Grade {
  enabled: boolean
  log: LogProfile
  /** Stops, -2..2. */
  exposure: number
  /** -1..1 */
  contrast: number
  /** 0..2, 1 = unchanged, 0 = monochrome. */
  saturation: number
  /** -1 (cool) .. 1 (warm). */
  temperature: number
  /** -1 (green) .. 1 (magenta). */
  tint: number
  lift: Wheel
  gamma: Wheel
  gain: Wheel
  curves: Curves
  lut: StoredLut | null
  /** 0..1 mix of the LUT. */
  lutStrength: number
}

export interface MotionSettings {
  items: MotionItem[]
  grade: Grade
  look: Look
  /** Style pack last applied (for the UI). */
  packId: string | null
}

export const IDENTITY_CURVE: CurvePoints = [
  [0, 0],
  [1, 1],
]

export const NEUTRAL_WHEEL: Wheel = { x: 0, y: 0, l: 0 }

export const DEFAULT_GRADE: Grade = {
  enabled: true,
  log: 'none',
  exposure: 0,
  contrast: 0,
  saturation: 1,
  temperature: 0,
  tint: 0,
  lift: NEUTRAL_WHEEL,
  gamma: NEUTRAL_WHEEL,
  gain: NEUTRAL_WHEEL,
  curves: { master: IDENTITY_CURVE, r: IDENTITY_CURVE, g: IDENTITY_CURVE, b: IDENTITY_CURVE },
  lut: null,
  lutStrength: 1,
}

export const DEFAULT_LOOK: Look = {
  transition: { kind: 'none', duration: 0.3 },
  vignette: 0,
  grain: 0,
  letterbox: 0,
  wash: '',
  scanlines: 0,
}

export const DEFAULT_MOTION: MotionSettings = { items: [], grade: DEFAULT_GRADE, look: DEFAULT_LOOK, packId: null }

/** Project motion settings with defaults filled in (older projects have none). */
export function motionOf(p: { motion?: Partial<MotionSettings> | null }): MotionSettings {
  const m = p.motion
  if (!m) return DEFAULT_MOTION
  const g = { ...DEFAULT_GRADE, ...m.grade }
  return {
    items: m.items ?? [],
    grade: { ...g, curves: { ...DEFAULT_GRADE.curves, ...m.grade?.curves } },
    look: { ...DEFAULT_LOOK, ...m.look, transition: { ...DEFAULT_LOOK.transition, ...m.look?.transition } },
    packId: m.packId ?? null,
  }
}

const isIdentityCurve = (c: CurvePoints) => c.every(([x, y]) => Math.abs(x - y) < 1e-6)
const isNeutralWheel = (w: Wheel) => w.x === 0 && w.y === 0 && w.l === 0

/** True when the grade changes no pixel (so the renderer can skip it). */
export function gradeIsIdentity(g: Grade): boolean {
  if (!g.enabled) return true
  return (
    g.log === 'none' &&
    g.exposure === 0 &&
    g.contrast === 0 &&
    g.saturation === 1 &&
    g.temperature === 0 &&
    g.tint === 0 &&
    isNeutralWheel(g.lift) &&
    isNeutralWheel(g.gamma) &&
    isNeutralWheel(g.gain) &&
    isIdentityCurve(g.curves.master) &&
    isIdentityCurve(g.curves.r) &&
    isIdentityCurve(g.curves.g) &&
    isIdentityCurve(g.curves.b) &&
    (!g.lut || g.lutStrength <= 0)
  )
}

export function lookIsEmpty(l: Look): boolean {
  return l.transition.kind === 'none' && l.vignette <= 0 && l.grain <= 0 && l.letterbox <= 0 && !l.wash && l.scanlines <= 0
}

/** True when the project's motion settings draw anything. */
export function hasMotion(m: MotionSettings | null | undefined): boolean {
  if (!m) return false
  return m.items.length > 0 || !gradeIsIdentity(m.grade) || !lookIsEmpty(m.look)
}
