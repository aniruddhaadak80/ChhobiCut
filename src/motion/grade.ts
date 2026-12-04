/**
 * Colour grading. Every control (camera log conversion, LUT, exposure, white balance,
 * lift / gamma / gain wheels, contrast, saturation, curves) is baked once into a single 33³ 3D LUT,
 * which the renderer applies per pixel: on the GPU (WebGL2 3D texture) when it can, otherwise on
 * the CPU. The bake is pure and deterministic, so preview and export grade identically.
 */
import { identityLut, sampleLut, unpackLut, type Lut3D } from './lut'
import type { CurvePoints, Grade, LogProfile, Wheel } from './types'

export const BAKE_SIZE = 33

// ── camera log curves (published transfer functions; output is scene-linear, 0.18 = mid grey) ──


/** Log code value (0..1) to scene-linear reflectance. */
export function logToLinear(profile: LogProfile, v: number): number {
  switch (profile) {
    case 'slog3': // Sony S-Log3
      return v >= 171.2102946929 / 1023
        ? Math.pow(10, (v * 1023 - 420) / 261.5) * (0.18 + 0.01) - 0.01
        : ((v * 1023 - 95) * 0.01125) / (171.2102946929 - 95)
    case 'clog3': // Canon Log 3
      if (v < 0.097465473) return -(Math.pow(10, (0.12783901 - v) / 0.36726845) - 1) / 14.98325
      if (v <= 0.15277891) return (v - 0.12512219) / 1.9754798
      return (Math.pow(10, (v - 0.12240537) / 0.36726845) - 1) / 14.98325
    case 'vlog': // Panasonic V-Log
      return v < 0.181 ? (v - 0.125) / 5.6 : Math.pow(10, (v - 0.598206) / 0.241514) - 0.00873
    case 'logc3': // ARRI LogC3 (EI 800)
      return v > 0.149658 ? (Math.pow(10, (v - 0.385537) / 0.24719) - 0.052272) / 5.555556 : (v - 0.092809) / 5.367655
    case 'flog': // Fujifilm F-Log
      return v >= 0.100537775223865 ? (Math.pow(10, (v - 0.790453) / 0.344676) - 0.009468) / 0.555556 : (v - 0.092864) / 8.735631
    case 'dlog': // DJI D-Log
      return v <= 0.14 ? (v - 0.0929) / 6.025 : (Math.pow(10, 3.89616 * v - 2.27752) - 0.0108) / 0.9892
    case 'generic': // a generic Cineon-style log, for flat footage of unknown origin
      return (Math.pow(10, (v - 0.4) / 0.25) - 0.03) * 0.18
    case 'none':
      return v
  }
}

/** Scene-linear to display Rec.709 with a gentle filmic shoulder (keeps log highlights from clipping). */
export function linearToDisplay(x: number): number {
  const y = Math.max(0, x)
  // Shoulder: compress above ~0.6 linear, map 1.0+ smoothly towards white.
  const t = y < 0.6 ? y : 0.6 + (0.4 * (y - 0.6)) / (0.4 + (y - 0.6))
  const v = t < 0.018 ? 4.5 * t : 1.099 * Math.pow(t, 0.45) - 0.099
  return Math.min(1, v)
}

// ── curves ──────────────────────────────────────────────────────────────

/** Monotone cubic (Fritsch–Carlson) interpolation through the curve points. */
export function makeCurve(points: CurvePoints): (x: number) => number {
  const pts = [...points]
    .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
    .map(([x, y]) => [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))] as [number, number])
    .sort((a, b) => a[0] - b[0])
  const uniq: [number, number][] = []
  for (const p of pts) if (!uniq.length || p[0] - uniq[uniq.length - 1][0] > 1e-6) uniq.push(p)
  if (uniq.length === 0) return (x) => x
  if (uniq.length === 1) return () => uniq[0][1]
  const n = uniq.length
  const xs = uniq.map((p) => p[0])
  const ys = uniq.map((p) => p[1])
  const d: number[] = []
  const m: number[] = []
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]))
  m[0] = d[0]
  m[n - 1] = d[n - 2]
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0
      m[i + 1] = 0
      continue
    }
    const a = m[i] / d[i]
    const b = m[i + 1] / d[i]
    const h = a * a + b * b
    if (h > 9) {
      const k = 3 / Math.sqrt(h)
      m[i] = k * a * d[i]
      m[i + 1] = k * b * d[i]
    }
  }
  return (x: number) => {
    if (x <= xs[0]) return ys[0]
    if (x >= xs[n - 1]) return ys[n - 1]
    let i = 0
    while (i < n - 2 && x > xs[i + 1]) i++
    const h = xs[i + 1] - xs[i]
    const t = (x - xs[i]) / h
    const t2 = t * t
    const t3 = t2 * t
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1]
  }
}

// ── wheels ──────────────────────────────────────────────────────────────

/** RGB offset of a wheel: the disc position pushes towards a hue, `l` moves all three channels. */
export function wheelRgb(w: Wheel): [number, number, number] {
  // Hue directions 120° apart: red at 0°, green at 120°, blue at 240° (x right, y up).
  const r = w.x
  const g = -0.5 * w.x + 0.8660254 * w.y
  const b = -0.5 * w.x - 0.8660254 * w.y
  return [r * 0.5 + w.l, g * 0.5 + w.l, b * 0.5 + w.l]
}

// ── bake ────────────────────────────────────────────────────────────────

const LUMA = [0.2126, 0.7152, 0.0722] as const

/** Grade one RGB triple (0..1 in, 0..1 out). Exposed for tests and the CPU path. */
export function gradePixel(g: Grade, rgb: [number, number, number], user: Lut3D | null, out: [number, number, number]): [number, number, number] {
  let [r, gg, b] = rgb
  if (g.log !== 'none') {
    r = linearToDisplay(logToLinear(g.log, r))
    gg = linearToDisplay(logToLinear(g.log, gg))
    b = linearToDisplay(logToLinear(g.log, b))
  }
  if (user && g.lutStrength > 0) {
    const s = sampleLut(user, r, gg, b, [0, 0, 0])
    const k = Math.min(1, g.lutStrength)
    r += (s[0] - r) * k
    gg += (s[1] - gg) * k
    b += (s[2] - b) * k
  }
  // Exposure in stops, applied on an approximately linearised signal.
  if (g.exposure) {
    const e = Math.pow(2, g.exposure)
    r = Math.pow(Math.pow(Math.max(0, r), 2.2) * e, 1 / 2.2)
    gg = Math.pow(Math.pow(Math.max(0, gg), 2.2) * e, 1 / 2.2)
    b = Math.pow(Math.pow(Math.max(0, b), 2.2) * e, 1 / 2.2)
  }
  // White balance.
  if (g.temperature || g.tint) {
    r *= 1 + 0.12 * g.temperature + 0.04 * g.tint
    gg *= 1 - 0.08 * g.tint
    b *= 1 - 0.12 * g.temperature + 0.04 * g.tint
  }
  // Lift / gamma / gain (ASC-CDL-like).
  const lift = wheelRgb(g.lift)
  const gam = wheelRgb(g.gamma)
  const gain = wheelRgb(g.gain)
  const ch = [r, gg, b]
  for (let c = 0; c < 3; c++) {
    let v = ch[c] * (1 + gain[c]) + lift[c] * 0.5 * (1 - ch[c])
    v = Math.max(0, v)
    const gp = 1 / Math.max(0.2, 1 + gam[c])
    v = Math.pow(v, gp)
    ch[c] = v
  }
  ;[r, gg, b] = ch
  // Contrast around mid grey with soft clipping.
  if (g.contrast) {
    const k = 1 + g.contrast
    r = 0.5 + (r - 0.5) * k
    gg = 0.5 + (gg - 0.5) * k
    b = 0.5 + (b - 0.5) * k
  }
  // Saturation around Rec.709 luma.
  if (g.saturation !== 1) {
    const l = LUMA[0] * r + LUMA[1] * gg + LUMA[2] * b
    r = l + (r - l) * g.saturation
    gg = l + (gg - l) * g.saturation
    b = l + (b - l) * g.saturation
  }
  out[0] = Math.min(1, Math.max(0, r))
  out[1] = Math.min(1, Math.max(0, gg))
  out[2] = Math.min(1, Math.max(0, b))
  return out
}

/** Bake a grade into one 3D LUT. Pure: the same grade always yields the same table. */
export function bakeGrade(g: Grade, size = BAKE_SIZE): Lut3D {
  let user: Lut3D | null = null
  if (g.lut && g.lutStrength > 0) {
    try {
      user = unpackLut(g.lut)
    } catch {
      user = null
    }
  }
  const master = makeCurve(g.curves.master)
  const cr = makeCurve(g.curves.r)
  const cg = makeCurve(g.curves.g)
  const cb = makeCurve(g.curves.b)
  const base = identityLut(size)
  const data = new Float32Array(base.data.length)
  const tmp: [number, number, number] = [0, 0, 0]
  for (let i = 0; i < data.length; i += 3) {
    gradePixel(g, [base.data[i], base.data[i + 1], base.data[i + 2]], user, tmp)
    data[i] = clamp(cr(master(tmp[0])))
    data[i + 1] = clamp(cg(master(tmp[1])))
    data[i + 2] = clamp(cb(master(tmp[2])))
  }
  return { size, data }
}

const clamp = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)

/** Stable cache key for a grade (LUT data identified by name, size and length + a sample). */
export function gradeKey(g: Grade): string {
  const lut = g.lut ? `${g.lut.name}:${g.lut.size}:${g.lut.data.length}:${g.lut.data.slice(0, 64)}:${g.lut.data.slice(-64)}` : ''
  return JSON.stringify({ ...g, lut })
}

/** Apply a baked LUT to RGBA pixels in place (CPU path, also used by tests). */
export function applyLutToPixels(px: Uint8ClampedArray, lut: Lut3D): void {
  // 8-bit input: precompute per-channel lattice positions once.
  const n = lut.size
  const m = n - 1
  const idx = new Int32Array(256)
  const frac = new Float32Array(256)
  for (let v = 0; v < 256; v++) {
    const f = (v / 255) * m
    const i = Math.min(m - 1, Math.floor(f))
    idx[v] = i
    frac[v] = f - i
  }
  const d = lut.data
  const sn = n * 3
  const sn2 = n * n * 3
  for (let p = 0; p < px.length; p += 4) {
    const r0 = idx[px[p]]
    const g0 = idx[px[p + 1]]
    const b0 = idx[px[p + 2]]
    const tr = frac[px[p]]
    const tg = frac[px[p + 1]]
    const tb = frac[px[p + 2]]
    const i000 = b0 * sn2 + g0 * sn + r0 * 3
    for (let c = 0; c < 3; c++) {
      const a = i000 + c
      const c00 = d[a] + (d[a + 3] - d[a]) * tr
      const c10 = d[a + sn] + (d[a + sn + 3] - d[a + sn]) * tr
      const c01 = d[a + sn2] + (d[a + sn2 + 3] - d[a + sn2]) * tr
      const c11 = d[a + sn2 + sn] + (d[a + sn2 + sn + 3] - d[a + sn2 + sn]) * tr
      const c0 = c00 + (c10 - c00) * tg
      const c1 = c01 + (c11 - c01) * tg
      px[p + c] = (c0 + (c1 - c0) * tb) * 255 + 0.5
    }
  }
}

// ── auto log detection ──────────────────────────────────────────────────

export interface FrameStats {
  /** Luma percentiles, 0..1. */
  p01: number
  p50: number
  p99: number
  /** Mean chroma (saturation proxy), 0..1. */
  chroma: number
}

/** Luma percentiles and mean chroma of RGBA pixels (sampled every `step` pixels). */
export function frameStats(px: Uint8ClampedArray, step = 1): FrameStats {
  const hist = new Uint32Array(256)
  let chroma = 0
  let n = 0
  for (let p = 0; p < px.length; p += 4 * step) {
    const r = px[p]
    const g = px[p + 1]
    const b = px[p + 2]
    hist[Math.round(LUMA[0] * r + LUMA[1] * g + LUMA[2] * b)]++
    chroma += (Math.max(r, g, b) - Math.min(r, g, b)) / 255
    n++
  }
  const pct = (q: number) => {
    const target = q * n
    let acc = 0
    for (let i = 0; i < 256; i++) {
      acc += hist[i]
      if (acc >= target) return i / 255
    }
    return 1
  }
  return { p01: pct(0.01), p50: pct(0.5), p99: pct(0.99), chroma: n ? chroma / n : 0 }
}

export interface LogGuess {
  isLog: boolean
  /** 0..1 */
  confidence: number
  profile: LogProfile
}

/**
 * Guess whether footage is camera log from a few frames: log has lifted blacks, rolled-off whites,
 * a mid grey near 40 % and low saturation. A file name hint (e.g. "SLOG3") picks the exact curve.
 */
export function detectLog(stats: FrameStats[], fileName = ''): LogGuess {
  const name = fileName.toLowerCase().replace(/[^a-z0-9]/g, '')
  const hinted: LogProfile | null = /slog/.test(name)
    ? 'slog3'
    : /clog/.test(name)
      ? 'clog3'
      : /vlog/.test(name)
        ? 'vlog'
        : /logc|arri|alexa/.test(name)
          ? 'logc3'
          : /flog/.test(name)
            ? 'flog'
            : /dlog|dji/.test(name)
              ? 'dlog'
              : null
  if (!stats.length) return { isLog: !!hinted, confidence: hinted ? 0.6 : 0, profile: hinted ?? 'none' }
  const avg = (f: (s: FrameStats) => number) => stats.reduce((a, s) => a + f(s), 0) / stats.length
  const black = avg((s) => s.p01)
  const white = avg((s) => s.p99)
  const mid = avg((s) => s.p50)
  const chroma = avg((s) => s.chroma)
  let score = 0
  if (black > 0.07) score += Math.min(1, (black - 0.07) / 0.08) * 0.3
  if (white < 0.85) score += Math.min(1, (0.85 - white) / 0.15) * 0.25
  if (mid > 0.3 && mid < 0.6) score += 0.15
  if (chroma < 0.18) score += Math.min(1, (0.18 - chroma) / 0.1) * 0.3
  if (hinted) score = Math.max(score, 0.6)
  const isLog = score >= 0.55
  return { isLog, confidence: Math.min(1, score), profile: isLog ? (hinted ?? 'generic') : 'none' }
}
