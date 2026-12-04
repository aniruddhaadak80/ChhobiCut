/**
 * Built-in music beds, synthesised in code (so they are original and released CC0 with the app,
 * with nothing to download). Each bed is a seamless loop; `renderBed` is deterministic and pure.
 */
import type { BedId } from './settings'
import { integratedLoudness } from './loudness'

export const BEDS: { id: BedId; bpm: number }[] = [
  { id: 'lofi', bpm: 80 },
  { id: 'upbeat', bpm: 120 },
  { id: 'ambient', bpm: 60 },
]

const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12)

/** Small deterministic PRNG (noise must be identical in preview and export). */
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

interface Ctx {
  buf: Float32Array
  sr: number
}

/** Add `fn(t)` for `dur` seconds from `at`, wrapping around the loop end so the loop is seamless. */
function add(c: Ctx, at: number, dur: number, fn: (t: number) => number): void {
  const n = c.buf.length
  const s0 = Math.round(at * c.sr)
  const len = Math.round(dur * c.sr)
  for (let i = 0; i < len; i++) {
    const v = fn(i / c.sr)
    c.buf[(s0 + i) % n] += v
  }
}

function pad(c: Ctx, at: number, dur: number, notes: number[], amp: number, attack: number, release: number, detune = 0.004): void {
  for (const n of notes) {
    const f = midi(n)
    add(c, at, dur + release, (t) => {
      const env = t < attack ? t / attack : t < dur ? 1 : Math.max(0, 1 - (t - dur) / release)
      const w = 2 * Math.PI * f * t
      return amp * env * (Math.sin(w) + 0.5 * Math.sin(w * (1 + detune)) + 0.25 * Math.sin(2 * w * (1 - detune)) + 0.08 * Math.sin(3 * w))
    })
  }
}

function keys(c: Ctx, at: number, notes: number[], amp: number, decay: number): void {
  for (const n of notes) {
    const f = midi(n)
    add(c, at, decay * 4, (t) => {
      const env = Math.min(1, t / 0.004) * Math.exp(-t / decay)
      const w = 2 * Math.PI * f * t
      // Soft electric-piano: sine + a quickly decaying bell partial.
      return amp * env * (Math.sin(w) + 0.35 * Math.sin(w * 2) * Math.exp(-t / 0.15) + 0.1 * Math.sin(w * 7) * Math.exp(-t / 0.05))
    })
  }
}

function pluck(c: Ctx, at: number, note: number, amp: number, decay: number): void {
  const f = midi(note)
  add(c, at, decay * 5, (t) => {
    const env = Math.min(1, t / 0.002) * Math.exp(-t / decay)
    const w = 2 * Math.PI * f * t
    let v = 0
    for (let h = 1; h <= 6; h++) v += (Math.sin(w * h) / h) * Math.exp((-t * h) / (decay * 3))
    return amp * env * v
  })
}

function kick(c: Ctx, at: number, amp: number): void {
  add(c, at, 0.35, (t) => {
    // Pitch sweeps 135 Hz -> 45 Hz; phase is the integral of the frequency.
    const phase = 2 * Math.PI * (45 * t + 90 * 0.03 * (1 - Math.exp(-t / 0.03)))
    return amp * Math.exp(-t / 0.11) * Math.sin(phase)
  })
}

function hat(c: Ctx, at: number, amp: number, rand: () => number, decay = 0.03): void {
  let prev = 0
  add(c, at, decay * 5, (t) => {
    const n = rand() * 2 - 1
    const hp = n - prev // crude high-pass
    prev = n
    return amp * Math.exp(-t / decay) * hp
  })
}

function bass(c: Ctx, at: number, dur: number, note: number, amp: number): void {
  const f = midi(note)
  add(c, at, dur, (t) => {
    const env = Math.min(1, t / 0.01) * (t > dur - 0.05 ? Math.max(0, (dur - t) / 0.05) : 1)
    return amp * env * (Math.sin(2 * Math.PI * f * t) + 0.2 * Math.sin(4 * Math.PI * f * t))
  })
}

/** One seamless loop of the bed at `sampleRate`, normalised to about -20 LUFS (mono). */
export function renderBed(id: BedId, sampleRate = 48000): Float32Array {
  const bpm = BEDS.find((b) => b.id === id)?.bpm ?? 80
  const beat = 60 / bpm
  const bars = 4
  const len = Math.round(bars * 4 * beat * sampleRate)
  const c: Ctx = { buf: new Float32Array(len), sr: sampleRate }
  const rand = rng(id.length * 7919 + bpm)
  if (id === 'lofi') {
    // Cmaj7 – Am7 – Fmaj7 – G6, lazy swing hats, soft kick.
    const chords = [
      [48, 52, 55, 59, 64],
      [45, 52, 55, 60, 64],
      [41, 48, 52, 57, 64],
      [43, 50, 55, 59, 64],
    ]
    chords.forEach((ch, b) => {
      const t0 = b * 4 * beat
      keys(c, t0, ch, 0.05, 0.9)
      keys(c, t0 + 2.5 * beat, ch.slice(2), 0.03, 0.6)
      bass(c, t0, 3.8 * beat, ch[0] - 12, 0.09)
      for (let k = 0; k < 4; k++) {
        if (k % 2 === 0) kick(c, t0 + k * beat, 0.35)
        hat(c, t0 + k * beat + 0.55 * beat, 0.05, rand)
        hat(c, t0 + k * beat, 0.025, rand)
      }
    })
  } else if (id === 'upbeat') {
    // Am – F – C – G, four-on-the-floor, offbeat hats, plucked 16th arpeggio.
    const chords = [
      [57, 60, 64],
      [53, 57, 60],
      [48, 52, 55],
      [55, 59, 62],
    ]
    chords.forEach((ch, b) => {
      const t0 = b * 4 * beat
      pad(c, t0, 4 * beat - 0.05, ch, 0.012, 0.05, 0.1)
      bass(c, t0, 4 * beat, ch[0] - 24, 0.08)
      for (let k = 0; k < 4; k++) {
        kick(c, t0 + k * beat, 0.45)
        hat(c, t0 + (k + 0.5) * beat, 0.07, rand, 0.04)
      }
      for (let s = 0; s < 16; s++) pluck(c, t0 + (s * beat) / 4, ch[s % 3] + (s % 8 >= 6 ? 12 : 0), 0.035, 0.12)
    })
  } else {
    // Ambient: slow evolving pads (Dmaj9 – Bm11 – Gmaj7#11 – Aadd9) with a high shimmer.
    const chords = [
      [50, 57, 61, 64, 66],
      [47, 54, 57, 61, 64],
      [43, 50, 54, 57, 61],
      [45, 52, 57, 59, 64],
    ]
    chords.forEach((ch, b) => {
      const t0 = b * 4 * beat
      pad(c, t0, 4 * beat, ch, 0.02, 1.2, 1.8, 0.006)
      pluck(c, t0 + beat, ch[4] + 12, 0.012, 0.6)
      pluck(c, t0 + 2.5 * beat, ch[3] + 12, 0.01, 0.6)
    })
  }
  // Level-match every bed so the volume slider means the same thing for each.
  const lufs = integratedLoudness([c.buf], sampleRate)
  const g = Number.isFinite(lufs) ? Math.pow(10, (-20 - lufs) / 20) : 1
  let peak = 0
  for (let i = 0; i < len; i++) {
    c.buf[i] *= g
    peak = Math.max(peak, Math.abs(c.buf[i]))
  }
  if (peak > 0.89) for (let i = 0; i < len; i++) c.buf[i] *= 0.89 / peak
  return c.buf
}

const bedCache = new Map<string, Float32Array>()
/** Memoised `renderBed`. */
export function getBed(id: BedId, sampleRate = 48000): Float32Array {
  const k = `${id}@${sampleRate}`
  let b = bedCache.get(k)
  if (!b) {
    b = renderBed(id, sampleRate)
    bedCache.set(k, b)
  }
  return b
}
