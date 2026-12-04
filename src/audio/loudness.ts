/**
 * Loudness metering and normalisation per ITU-R BS.1770-4 / EBU R128 (pure, worker- and Node-safe).
 *
 * - `integratedLoudness`: K-weighted, gated (absolute -70 LUFS, relative -10 LU) programme loudness
 *   over 400 ms blocks with 75 % overlap.
 * - `truePeak`: 4x oversampled peak (BS.1770 Annex 2 style polyphase interpolation).
 * - `normalizeLoudness`: gain to a LUFS target followed by a look-ahead true-peak limiter.
 */
import { dbToGain, gainToDb } from './settings'

interface Biquad {
  b0: number
  b1: number
  b2: number
  a1: number
  a2: number
}

/**
 * The two K-weighting stages (high shelf + RLB high-pass) for any sample rate, using the
 * analog-prototype derivation libebur128 uses (identical to the BS.1770 tables at 48 kHz).
 */
export function kWeighting(sampleRate: number): [Biquad, Biquad] {
  let f0 = 1681.974450955533
  const G = 3.999843853973347
  let Q = 0.7071752369554196
  let K = Math.tan((Math.PI * f0) / sampleRate)
  const Vh = Math.pow(10, G / 20)
  const Vb = Math.pow(Vh, 0.4996667741545416)
  let a0 = 1 + K / Q + K * K
  const shelf: Biquad = {
    b0: (Vh + (Vb * K) / Q + K * K) / a0,
    b1: (2 * (K * K - Vh)) / a0,
    b2: (Vh - (Vb * K) / Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  }
  f0 = 38.13547087602444
  Q = 0.5003270373238773
  K = Math.tan((Math.PI * f0) / sampleRate)
  a0 = 1 + K / Q + K * K
  const hp: Biquad = { b0: 1, b1: -2, b2: 1, a1: (2 * (K * K - 1)) / a0, a2: (1 - K / Q + K * K) / a0 }
  return [shelf, hp]
}

function filter(x: Float32Array, f: Biquad, out: Float64Array): void {
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i]
    const y0 = f.b0 * x0 + f.b1 * x1 + f.b2 * x2 - f.a1 * y1 - f.a2 * y2
    out[i] = y0
    x2 = x1
    x1 = x0
    y2 = y1
    y1 = y0
  }
}

function filter64(x: Float64Array, f: Biquad): void {
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i]
    const y0 = f.b0 * x0 + f.b1 * x1 + f.b2 * x2 - f.a1 * y1 - f.a2 * y2
    x[i] = y0
    x2 = x1
    x1 = x0
    y2 = y1
    y1 = y0
  }
}

/** Mean-square of the K-weighted signal per 400 ms gating block (step 100 ms), summed over channels. */
function blockPowers(channels: readonly Float32Array[], sampleRate: number): number[] {
  const n = channels[0]?.length ?? 0
  const block = Math.round(0.4 * sampleRate)
  const step = Math.round(0.1 * sampleRate)
  if (!n) return []
  const [shelf, hp] = kWeighting(sampleRate)
  const sums: Float64Array[] = []
  for (const ch of channels) {
    const y = new Float64Array(n)
    filter(ch, shelf, y)
    filter64(y, hp)
    // Prefix sums of squares (Float64) let every block be read in O(1).
    const cs = new Float64Array(n + 1)
    for (let i = 0; i < n; i++) cs[i + 1] = cs[i] + y[i] * y[i]
    sums.push(cs)
  }
  const out: number[] = []
  const len = Math.min(block, n)
  for (let s = 0; s + len <= n; s += step) {
    let z = 0
    for (const cs of sums) z += (cs[s + len] - cs[s]) / len
    out.push(z)
  }
  return out
}

const LUFS = (z: number) => -0.691 + 10 * Math.log10(z)

/** Integrated loudness in LUFS (-Infinity for silence). */
export function integratedLoudness(channels: readonly Float32Array[], sampleRate: number): number {
  const blocks = blockPowers(channels, sampleRate).filter((z) => z > 0 && LUFS(z) > -70)
  if (!blocks.length) return -Infinity
  const rel = LUFS(blocks.reduce((a, b) => a + b, 0) / blocks.length) - 10
  const gated = blocks.filter((z) => LUFS(z) > rel)
  if (!gated.length) return -Infinity
  return LUFS(gated.reduce((a, b) => a + b, 0) / gated.length)
}

// 4x polyphase interpolator: Hann-windowed sinc, 12 taps per phase.
const OS = 4
const TAPS = 12
const PHASES: Float64Array[] = (() => {
  const half = TAPS / 2
  const out: Float64Array[] = []
  for (let p = 1; p < OS; p++) {
    const h = new Float64Array(TAPS)
    const frac = p / OS
    let sum = 0
    for (let k = 0; k < TAPS; k++) {
      const x = k - half + 1 - frac // distance from the interpolated point to tap k
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)
      const w = 0.5 + 0.5 * Math.cos((Math.PI * x) / (half + 0.5))
      h[k] = sinc * w
      sum += h[k]
    }
    for (let k = 0; k < TAPS; k++) h[k] /= sum
    out.push(h)
  }
  return out
})()

/** Highest interpolated |sample| between i and i+1 (exclusive of i). */
function interPeak(x: Float32Array, i: number): number {
  let m = 0
  const base = i - TAPS / 2 + 1
  for (const h of PHASES) {
    let v = 0
    for (let k = 0; k < TAPS; k++) {
      const j = base + k
      if (j >= 0 && j < x.length) v += h[k] * x[j]
    }
    const a = Math.abs(v)
    if (a > m) m = a
  }
  return m
}

/** True peak (linear) across channels, 4x oversampled. */
export function truePeak(channels: readonly Float32Array[]): number {
  let peak = 0
  for (const x of channels) {
    for (let i = 0; i < x.length; i++) {
      const a = Math.abs(x[i])
      if (a > peak) peak = a
      // Intersample overs can only beat the current peak near loud samples.
      if (a > peak * 0.5 || Math.abs(x[i + 1] ?? 0) > peak * 0.5) {
        const ip = interPeak(x, i)
        if (ip > peak) peak = ip
      }
    }
  }
  return peak
}

/**
 * Look-ahead true-peak limiter (in place). Gain never lets the 4x-interpolated waveform exceed
 * `ceiling` (linear); attack is spread over the look-ahead window, release is exponential.
 */
export function limitTruePeak(channels: Float32Array[], sampleRate: number, ceiling: number, opts: { lookaheadMs?: number; releaseMs?: number } = {}): void {
  const n = channels[0]?.length ?? 0
  if (!n) return
  const L = Math.max(1, Math.round(((opts.lookaheadMs ?? 1.5) / 1000) * sampleRate))
  const rel = 1 - Math.exp(-1 / (((opts.releaseMs ?? 60) / 1000) * sampleRate))
  // Needed gain per sample.
  const need = new Float32Array(n).fill(1)
  let any = false
  const half = ceiling * 0.5
  for (const x of channels) {
    for (let i = 0; i < n; i++) {
      const a = Math.abs(x[i])
      let p = a
      if (a > half || Math.abs(x[i + 1] ?? 0) > half) p = Math.max(a, interPeak(x, i), i > 0 ? interPeak(x, i - 1) : 0)
      if (p > ceiling) {
        const g = ceiling / p
        if (g < need[i]) need[i] = g
        any = true
      }
    }
  }
  if (!any) return
  // Forward-looking min over [i, i+L] (monotonic deque).
  const m = new Float32Array(n)
  const dq = new Int32Array(n + L + 1)
  let head = 0,
    tail = 0
  for (let j = 0; j < n + L; j++) {
    if (j < n) {
      while (tail > head && need[dq[tail - 1]] >= need[j]) tail--
      dq[tail++] = j
    }
    const i = j - L
    if (i >= 0) {
      while (dq[head] < i) head++
      m[i] = need[dq[head]]
    }
  }
  // Exponential release (instant attack is already ahead of time).
  let r = 1
  for (let i = 0; i < n; i++) {
    r = Math.min(m[i], r + (1 - r) * rel)
    m[i] = r
  }
  // Box-average over the look-ahead: smooth attack that still stays under `need`.
  let acc = 0
  const g = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    acc += m[i]
    if (i > L) acc -= m[i - L - 1]
    g[i] = acc / Math.min(i + 1, L + 1)
  }
  for (const x of channels) {
    for (let i = 0; i < n; i++) {
      const v = x[i] * g[i]
      x[i] = v > ceiling ? ceiling : v < -ceiling ? -ceiling : v
    }
  }
}

export interface LoudnessResult {
  channels: Float32Array[]
  inputLufs: number
  outputLufs: number
  gainDb: number
  truePeakDb: number
}

/** Normalise to `targetLufs` with a true-peak ceiling (dBTP). Returns new arrays. */
export function normalizeLoudness(channels: readonly Float32Array[], sampleRate: number, targetLufs: number, truePeakDb = -1, maxGainDb = 24): LoudnessResult {
  const input = integratedLoudness(channels, sampleRate)
  const out = channels.map((c) => new Float32Array(c))
  if (!Number.isFinite(input)) return { channels: out, inputLufs: input, outputLufs: input, gainDb: 0, truePeakDb: gainToDb(truePeak(out)) }
  const ceiling = dbToGain(truePeakDb)
  let gainDb = Math.min(maxGainDb, targetLufs - input)
  const apply = (db: number) => {
    const g = dbToGain(db)
    for (const c of out) for (let i = 0; i < c.length; i++) c[i] *= g
    limitTruePeak(out, sampleRate, ceiling)
  }
  apply(gainDb)
  let outputLufs = integratedLoudness(out, sampleRate)
  // Heavy limiting eats loudness: one small make-up pass, still under the ceiling.
  const short = targetLufs - outputLufs
  if (short > 0.3 && gainDb < maxGainDb) {
    const extra = Math.min(short, maxGainDb - gainDb, 6)
    apply(extra)
    gainDb += extra
    outputLufs = integratedLoudness(out, sampleRate)
  }
  return { channels: out, inputLufs: input, outputLufs, gainDb, truePeakDb: gainToDb(truePeak(out)) }
}
