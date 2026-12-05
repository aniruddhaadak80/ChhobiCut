/**
 * Pure pixel statistics for the vision critic. Works on any RGBA buffer (canvas ImageData in the
 * browser, raw ffmpeg frames in the CLI), so the same numbers drive the app, the MCP server and
 * the tests. Frames are expected small (e.g. 96×54): everything here is O(pixels).
 */

export interface Pixels {
  width: number
  height: number
  /** RGBA, 4 bytes per pixel (alpha ignored). */
  data: Uint8ClampedArray | Uint8Array
}

/** A rectangle in 0..1 frame coordinates. */
export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export interface FrameStats {
  /** Mean luma 0..1 and its standard deviation. */
  mean: number
  std: number
  /** Downscaled luma (row-major, `lw × lh`) for frame-to-frame comparisons. */
  luma: Float32Array
  lw: number
  lh: number
  /** Up to 4 dominant colours as #rrggbb, most common first. */
  palette: string[]
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/** Rec. 709 luma of 0..255 channels, as 0..1. */
export function lumaOf(r: number, g: number, b: number): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
}

export function assertPixels(p: Pixels): void {
  if (!Number.isInteger(p.width) || !Number.isInteger(p.height) || p.width < 1 || p.height < 1 || p.width * p.height > 4_000_000) throw new Error('bad frame size')
  if (p.data.length < p.width * p.height * 4) throw new Error('frame buffer too small')
}

const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')
export const toHex = (r: number, g: number, b: number) => `#${hex2(r)}${hex2(g)}${hex2(b)}`

export function parseHex(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** Measure one frame: brightness, contrast, a 32×18 luma thumbnail and a coarse palette. */
export function frameStats(p: Pixels, lw = 32, lh = 18): FrameStats {
  assertPixels(p)
  const { width: w, height: h, data } = p
  const luma = new Float32Array(lw * lh)
  const counts = new Float32Array(lw * lh)
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>()
  let sum = 0
  let sq = 0
  for (let y = 0; y < h; y++) {
    const ty = Math.min(lh - 1, Math.floor((y * lh) / h))
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const r = data[i]
      const g = data[i + 1]
      const b = data[i + 2]
      const l = lumaOf(r, g, b)
      sum += l
      sq += l * l
      const ti = ty * lw + Math.min(lw - 1, Math.floor((x * lw) / w))
      luma[ti] += l
      counts[ti]++
      const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5)
      const bk = buckets.get(key)
      if (bk) {
        bk.n++
        bk.r += r
        bk.g += g
        bk.b += b
      } else buckets.set(key, { n: 1, r, g, b })
    }
  }
  const n = w * h
  for (let i = 0; i < luma.length; i++) luma[i] = counts[i] ? luma[i] / counts[i] : 0
  const mean = sum / n
  const std = Math.sqrt(Math.max(0, sq / n - mean * mean))
  const palette = [...buckets.values()]
    .sort((a, b) => b.n - a.n)
    .slice(0, 4)
    .filter((bk) => bk.n / n >= 0.04)
    .map((bk) => toHex(bk.r / bk.n, bk.g / bk.n, bk.b / bk.n))
  return { mean, std, luma, lw, lh, palette }
}

/** Mean luma inside a 0..1 box of the luma thumbnail. */
export function regionLuma(s: FrameStats, box: Box): { mean: number; std: number } {
  const x0 = Math.floor(clamp01(box.x) * s.lw)
  const y0 = Math.floor(clamp01(box.y) * s.lh)
  const x1 = Math.max(x0 + 1, Math.ceil(clamp01(box.x + box.w) * s.lw))
  const y1 = Math.max(y0 + 1, Math.ceil(clamp01(box.y + box.h) * s.lh))
  let sum = 0
  let sq = 0
  let n = 0
  for (let y = y0; y < Math.min(y1, s.lh); y++)
    for (let x = x0; x < Math.min(x1, s.lw); x++) {
      const v = s.luma[y * s.lw + x]
      sum += v
      sq += v * v
      n++
    }
  if (!n) return { mean: s.mean, std: 0 }
  const mean = sum / n
  return { mean, std: Math.sqrt(Math.max(0, sq / n - mean * mean)) }
}

/** Mean absolute luma difference between two thumbnails (0 identical .. 1 opposite). */
export function frameDiff(a: FrameStats, b: FrameStats): number {
  if (a.luma.length !== b.luma.length) return 1
  let d = 0
  for (let i = 0; i < a.luma.length; i++) d += Math.abs(a.luma[i] - b.luma[i])
  return d / a.luma.length
}

/**
 * Best global shift (dx, dy in thumbnail pixels, ±`r`) aligning `b` to `a`, by mean absolute
 * difference over the overlap. Used to estimate camera shake between nearby samples.
 */
export function globalShift(a: FrameStats, b: FrameStats, r = 3): { dx: number; dy: number; err: number } {
  let best = { dx: 0, dy: 0, err: Infinity }
  if (a.luma.length !== b.luma.length) return best
  const { lw, lh } = a
  for (let dy = -r; dy <= r; dy++)
    for (let dx = -r; dx <= r; dx++) {
      let d = 0
      let n = 0
      for (let y = Math.max(0, -dy); y < Math.min(lh, lh - dy); y++)
        for (let x = Math.max(0, -dx); x < Math.min(lw, lw - dx); x++) {
          d += Math.abs(a.luma[y * lw + x] - b.luma[(y + dy) * lw + (x + dx)])
          n++
        }
      const err = n ? d / n : Infinity
      // Prefer the smaller shift on ties so a static frame reads as (0, 0).
      if (err < best.err - 1e-6 || (Math.abs(err - best.err) <= 1e-6 && Math.abs(dx) + Math.abs(dy) < Math.abs(best.dx) + Math.abs(best.dy))) best = { dx, dy, err }
    }
  return best
}

/** WCAG relative luminance of a #rrggbb colour. */
export function relLuminance(hex: string): number {
  const c = parseHex(hex)
  if (!c) return 1
  const lin = (v: number) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])
}

/** WCAG contrast ratio between two relative luminances (1..21). */
export function contrastRatio(l1: number, l2: number): number {
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1]
  return (hi + 0.05) / (lo + 0.05)
}

/** Perceptual-ish colour distance (redmean approximation), 0..~765. */
export function colorDistance(a: string, b: string): number {
  const x = parseHex(a)
  const y = parseHex(b)
  if (!x || !y) return 0
  const rm = (x[0] + y[0]) / 2
  const dr = x[0] - y[0]
  const dg = x[1] - y[1]
  const db = x[2] - y[2]
  return Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db)
}

/** Fraction of `a` covered by `b`. */
export function overlap(a: Box, b: Box): number {
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  const area = a.w * a.h
  return area > 0 ? (w * h) / area : 0
}
