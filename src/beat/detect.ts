/**
 * On-device beat, tempo, onset and energy analysis. Pure TypeScript (no DOM, no deps), so the same
 * code runs in a Web Worker, in Node (CLI / MCP) and in unit tests. Written from scratch for
 * ChhobiCut (MIT) from the published methods:
 *
 * 1. Onset strength: log-compressed spectral flux (positive magnitude change per bin), Hann window.
 * 2. Onsets: adaptive-threshold peak picking on that envelope.
 * 3. Tempo: autocorrelation of the onset envelope, weighted by a log-normal prior around 120 BPM.
 * 4. Beats: dynamic-programming beat tracking (D. Ellis, "Beat Tracking by Dynamic Programming", 2007).
 * 5. Downbeats: the bar phase whose beats carry the most onset strength.
 * 6. Energy: RMS loudness per frame, smoothed and normalised 0..1 (drives the highlight montage).
 */

export interface Onset {
  /** Seconds. */
  t: number
  /** Strength 0..1 (relative to the strongest onset). */
  s: number
}

export interface EnergyCurve {
  /** Seconds between values. */
  hop: number
  /** 0..1 loudness per hop. */
  values: number[]
}

export interface BeatAnalysis {
  version: 1
  duration: number
  /** Tempo in beats per minute (0 when no pulse was found). */
  bpm: number
  /** 0..1: how periodic the onset envelope is at that tempo. */
  confidence: number
  /** Beat times in seconds. */
  beats: number[]
  /** Bar starts (every 4th beat by default, best phase). */
  downbeats: number[]
  onsets: Onset[]
  energy: EnergyCurve
}

export interface DetectOptions {
  /** Expected tempo used as the prior's centre (default 120). */
  preferBpm?: number
  minBpm?: number
  maxBpm?: number
  /** Beat-tracking tightness: higher keeps beats closer to a steady tempo (default 100). */
  tightness?: number
  /** Onset sensitivity 0..1 (default 0.5): higher finds more, weaker onsets. */
  sensitivity?: number
  /** Analyse at most this many seconds (low-end devices; default 900). */
  maxSeconds?: number
  /** Beats per bar for downbeats (default 4). */
  beatsPerBar?: number
}

export class BeatError extends Error {
  override name = 'BeatError'
}

const r3 = (n: number) => Math.round(n * 1000) / 1000

/** In-place iterative radix-2 FFT (n a power of two). */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    const wr = Math.cos(ang)
    const wi = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < len / 2; k++) {
        const a = i + k
        const b = a + len / 2
        const tr = re[b] * cr - im[b] * ci
        const ti = re[b] * ci + im[b] * cr
        re[b] = re[a] - tr
        im[b] = im[a] - ti
        re[a] += tr
        im[a] += ti
        const ncr = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = ncr
      }
    }
  }
}

function nextPow2(n: number): number {
  let p = 1
  while (p < n) p <<= 1
  return p
}

/** Onset-strength envelope (spectral flux) and RMS per hop; `size` is the analysis window. */
export function onsetEnvelope(samples: Float32Array, sampleRate: number, hop: number): { env: Float64Array; rms: Float64Array; size: number } {
  const size = nextPow2(hop * 4)
  const frames = Math.max(0, Math.floor((samples.length - size) / hop) + 1)
  const env = new Float64Array(frames)
  const rms = new Float64Array(frames)
  if (!frames) return { env, rms, size }
  const win = new Float64Array(size)
  for (let i = 0; i < size; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1))
  const bins = size / 2
  // Ignore content above ~11 kHz (hiss) for a steadier envelope.
  const maxBin = Math.min(bins, Math.ceil((11025 / sampleRate) * size))
  let prev = new Float64Array(bins)
  let cur = new Float64Array(bins)
  const re = new Float64Array(size)
  const im = new Float64Array(size)
  for (let f = 0; f < frames; f++) {
    const off = f * hop
    let sq = 0
    for (let i = 0; i < size; i++) {
      const v = samples[off + i]
      sq += v * v
      re[i] = v * win[i]
      im[i] = 0
    }
    rms[f] = Math.sqrt(sq / size)
    fft(re, im)
    let flux = 0
    for (let k = 1; k < maxBin; k++) {
      const m = Math.log1p(100 * Math.hypot(re[k], im[k]))
      cur[k] = m
      const d = m - prev[k]
      if (d > 0 && f > 0) flux += d
    }
    env[f] = flux
    ;[prev, cur] = [cur, prev]
  }
  return { env, rms, size }
}

function movingAverage(x: Float64Array, radius: number): Float64Array {
  const out = new Float64Array(x.length)
  let sum = 0
  let lo = 0
  let hi = -1
  for (let i = 0; i < x.length; i++) {
    const a = Math.max(0, i - radius)
    const b = Math.min(x.length - 1, i + radius)
    while (hi < b) sum += x[++hi]
    while (lo < a) sum -= x[lo++]
    out[i] = sum / (hi - lo + 1)
  }
  return out
}

/** Global tempo (frames per beat) from the autocorrelation of the onset envelope. */
export function estimatePeriod(env: Float64Array, fps: number, opts: { preferBpm: number; minBpm: number; maxBpm: number }): { period: number; confidence: number } {
  const minLag = Math.max(1, Math.floor((60 * fps) / opts.maxBpm))
  const maxLag = Math.min(env.length - 1, Math.ceil((60 * fps) / opts.minBpm))
  if (maxLag <= minLag) return { period: 0, confidence: 0 }
  let mean = 0
  for (const v of env) mean += v
  mean /= env.length
  const x = Float64Array.from(env, (v) => v - mean)
  let ac0 = 0
  for (const v of x) ac0 += v * v
  if (ac0 <= 1e-12) return { period: 0, confidence: 0 }
  const top = Math.min(x.length - 1, maxLag * 2 + 1)
  const ac = new Float64Array(top + 1)
  for (let lag = 1; lag <= top; lag++) {
    if (lag < Math.floor(minLag / 2) - 1) continue
    let s = 0
    for (let i = lag; i < x.length; i++) s += x[i] * x[i - lag]
    ac[lag] = s / (x.length - lag)
  }
  const normAc0 = ac0 / x.length
  let best = -Infinity
  let bestLag = 0
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (60 * fps) / lag
    // Log-normal prior around preferBpm (about one octave wide).
    const w = Math.exp(-0.5 * (Math.log2(bpm / opts.preferBpm) / 0.9) ** 2)
    // Reward metrical structure: the double and half periods should also correlate.
    const harm = 0.5 * (ac[Math.min(top, lag * 2)] ?? 0) + 0.25 * (ac[Math.max(1, Math.round(lag / 2))] ?? 0)
    const score = w * (ac[lag] + Math.max(0, harm))
    if (score > best) {
      best = score
      bestLag = lag
    }
  }
  if (!bestLag) return { period: 0, confidence: 0 }
  const a = ac[bestLag - 1] ?? 0
  const b = ac[bestLag]
  const c = ac[bestLag + 1] ?? 0
  const den = a - 2 * b + c
  const shift = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0
  return { period: bestLag + shift, confidence: Math.max(0, Math.min(1, b / normAc0)) }
}

/** Dynamic-programming beat tracker: frame indices of the beats that best fit `env` at `period`. */
export function trackBeats(env: Float64Array, period: number, tightness = 100): number[] {
  const n = env.length
  if (!n || !(period > 1)) return []
  const score = new Float64Array(n)
  const back = new Int32Array(n).fill(-1)
  const lo = Math.max(1, Math.round(period / 2))
  const hi = Math.round(period * 2)
  for (let i = 0; i < n; i++) {
    let best = 0
    let arg = -1
    for (let j = Math.max(0, i - hi); j <= i - lo; j++) {
      const pen = Math.log((i - j) / period)
      const v = score[j] - tightness * pen * pen
      if (arg < 0 || v > best) {
        best = v
        arg = j
      }
    }
    score[i] = env[i] + (arg >= 0 ? Math.max(0, best) : 0)
    back[i] = arg >= 0 && best > 0 ? arg : -1
  }
  // Backtrace from the best-scoring frame inside the last period.
  let end = n - 1
  let bestEnd = -Infinity
  for (let i = Math.max(0, n - Math.ceil(period)); i < n; i++)
    if (score[i] > bestEnd) {
      bestEnd = score[i]
      end = i
    }
  const out: number[] = []
  for (let i = end; i >= 0; i = back[i]) {
    out.push(i)
    if (back[i] < 0) break
  }
  out.reverse()
  // Extend the grid back to the start when the chain stops early (quiet intros).
  while (out.length && out[0] - period >= 0) out.unshift(Math.round(out[0] - period))
  return out
}

function pickOnsets(env: Float64Array, fps: number, sensitivity: number, lag: number): Onset[] {
  const mean = movingAverage(env, Math.round(fps * 0.25))
  let m = 0
  for (const v of env) m += v
  m /= env.length || 1
  let sd = 0
  for (const v of env) sd += (v - m) ** 2
  sd = Math.sqrt(sd / (env.length || 1))
  const delta = sd * (1.1 - Math.max(0, Math.min(1, sensitivity)))
  const minGap = Math.max(1, Math.round(fps * 0.05))
  const w = Math.max(1, Math.round(fps * 0.03))
  const raw: { i: number; v: number }[] = []
  let last = -Infinity
  for (let i = 0; i < env.length; i++) {
    const v = env[i]
    if (v <= mean[i] + delta || i - last < minGap) continue
    let isMax = true
    for (let j = Math.max(0, i - w); j <= Math.min(env.length - 1, i + w); j++)
      if (env[j] > v) {
        isMax = false
        break
      }
    if (!isMax) continue
    raw.push({ i, v })
    last = i
  }
  let top = 1e-12
  for (const r of raw) top = Math.max(top, r.v)
  return raw.map((r) => ({ t: r3(r.i / fps + lag), s: Math.round((r.v / top) * 100) / 100 }))
}

/** Smooth, normalise and resample the RMS curve to ~10 values per second. */
function energyCurve(rms: Float64Array, fps: number): EnergyCurve {
  const step = Math.max(1, Math.round(fps / 10))
  const sm = movingAverage(rms, Math.round(fps * 0.2))
  let max = 0
  for (let i = 0; i < sm.length; i += step) max = Math.max(max, sm[i])
  const values: number[] = []
  for (let i = 0; i < sm.length; i += step) values.push(max > 0 ? Math.round((sm[i] / max) * 1000) / 1000 : 0)
  return { hop: r3(step / fps), values }
}

/** Analyse mono PCM: floats in -1..1 at `sampleRate` (8–192 kHz). */
export function detectBeats(samples: Float32Array, sampleRate: number, opts: DetectOptions = {}): BeatAnalysis {
  if (!(samples instanceof Float32Array)) throw new BeatError('samples must be a Float32Array')
  if (!Number.isFinite(sampleRate) || sampleRate < 8000 || sampleRate > 192000) throw new BeatError('sampleRate must be 8000–192000 Hz')
  const maxSeconds = Math.max(1, Math.min(7200, opts.maxSeconds ?? 900))
  const pcm = samples.length > maxSeconds * sampleRate ? samples.subarray(0, Math.floor(maxSeconds * sampleRate)) : samples
  const duration = r3(samples.length / sampleRate)
  const hop = Math.max(64, Math.round(sampleRate / 100))
  const fps = sampleRate / hop
  const { env: rawEnv, rms, size } = onsetEnvelope(pcm, sampleRate, hop)
  // A frame's flux belongs to the centre of its window, not its first sample.
  const lag = size / 2 / sampleRate
  const empty: BeatAnalysis = { version: 1, duration, bpm: 0, confidence: 0, beats: [], downbeats: [], onsets: [], energy: energyCurve(rms, fps) }
  if (rawEnv.length < fps * 2) return empty
  // Detrend, rectify and normalise the envelope.
  const local = movingAverage(rawEnv, Math.round(fps * 0.5))
  const env = Float64Array.from(rawEnv, (v, i) => Math.max(0, v - local[i]))
  let sd = 0
  for (const v of env) sd += v * v
  sd = Math.sqrt(sd / env.length)
  if (sd <= 1e-9) return empty
  for (let i = 0; i < env.length; i++) env[i] /= sd
  const minBpm = Math.max(30, opts.minBpm ?? 60)
  const maxBpm = Math.min(300, Math.max(minBpm + 1, opts.maxBpm ?? 200))
  const preferBpm = Math.min(maxBpm, Math.max(minBpm, opts.preferBpm ?? 120))
  const { period, confidence } = estimatePeriod(env, fps, { preferBpm, minBpm, maxBpm })
  const onsets = pickOnsets(env, fps, opts.sensitivity ?? 0.5, lag)
  if (!period) return { ...empty, onsets }
  const frames = trackBeats(env, period, opts.tightness ?? 100)
  const beats: number[] = []
  const kept: number[] = []
  for (const f of frames) {
    const t = r3(f / fps + lag)
    if (beats.length && t <= beats[beats.length - 1]) continue
    beats.push(t)
    kept.push(f)
  }
  // Tempo from the tracked grid (median inter-beat interval) is steadier than the raw lag.
  const ibis = beats.slice(1).map((t, i) => t - beats[i]).sort((a, b) => a - b)
  const med = ibis.length ? ibis[Math.floor(ibis.length / 2)] : period / fps
  const bpm = Math.round((60 / med) * 10) / 10
  const per = Math.max(2, Math.min(8, Math.round(opts.beatsPerBar ?? 4)))
  let bestPhase = 0
  let bestSum = -Infinity
  for (let ph = 0; ph < per; ph++) {
    let s = 0
    for (let i = ph; i < kept.length; i += per) s += env[kept[i]] ?? 0
    if (s > bestSum) {
      bestSum = s
      bestPhase = ph
    }
  }
  const downbeats = beats.filter((_, i) => i % per === bestPhase)
  return { version: 1, duration, bpm, confidence: Math.round(confidence * 100) / 100, beats, downbeats, onsets, energy: energyCurve(rms, fps) }
}

/** Mean energy of `curve` over [a, b) seconds. */
export function energyAt(curve: EnergyCurve, a: number, b: number): number {
  if (!curve.values.length || !(curve.hop > 0)) return 0
  const i0 = Math.max(0, Math.floor(a / curve.hop))
  const i1 = Math.min(curve.values.length, Math.max(i0 + 1, Math.ceil(b / curve.hop)))
  let s = 0
  for (let i = i0; i < i1; i++) s += curve.values[i]
  return i1 > i0 ? s / (i1 - i0) : 0
}

/** Synthesise a click track (tests, demos): `bpm` clicks with an accent every `accentEvery` beats. */
export function clickTrack(bpm: number, seconds: number, sampleRate = 22050, opts: { accentEvery?: number; offset?: number; noise?: number } = {}): Float32Array {
  const out = new Float32Array(Math.floor(seconds * sampleRate))
  const period = 60 / bpm
  let seed = 12345
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff - 0.5
  }
  if (opts.noise) for (let i = 0; i < out.length; i++) out[i] = rnd() * opts.noise
  const click = Math.round(sampleRate * 0.03)
  const offset = opts.offset ?? 0
  for (let k = 0; offset + k * period < seconds; k++) {
    const start = Math.round((offset + k * period) * sampleRate)
    const amp = opts.accentEvery && k % opts.accentEvery === 0 ? 1 : 0.5
    for (let i = 0; i < click && start + i < out.length; i++) out[start + i] += amp * Math.exp(-i / (click / 5)) * Math.sin((2 * Math.PI * 1000 * i) / sampleRate)
  }
  return out
}
