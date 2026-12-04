// Synthesises the bundled sound effects (public/sfx/*.wav). The output is original, procedurally
// generated audio dedicated to the public domain (CC0 1.0), so it can ship in every export.
// Usage: node scripts/make-sfx.mjs
import { writeFileSync, mkdirSync } from 'node:fs'

const RATE = 24000
let seed = 0x9e3779b9
const rand = () => {
  seed ^= seed << 13
  seed ^= seed >>> 17
  seed ^= seed << 5
  return ((seed >>> 0) / 0xffffffff) * 2 - 1
}

function wav(samples) {
  const buf = Buffer.alloc(44 + samples.length * 2)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + samples.length * 2, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20) // PCM
  buf.writeUInt16LE(1, 22) // mono
  buf.writeUInt32LE(RATE, 24)
  buf.writeUInt32LE(RATE * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(samples.length * 2, 40)
  let peak = 0
  for (const s of samples) peak = Math.max(peak, Math.abs(s))
  const g = peak > 0 ? 0.89 / peak : 1
  samples.forEach((s, i) => buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s * g)) * 32767), 44 + i * 2))
  return buf
}

/** Pop: a pitched blip (fast downward sweep) with a soft click transient. */
function pop() {
  const n = Math.round(RATE * 0.13)
  const out = new Float32Array(n)
  let phase = 0
  for (let i = 0; i < n; i++) {
    const t = i / RATE
    const f = 260 + 900 * Math.exp(-t * 55)
    phase += (2 * Math.PI * f) / RATE
    const env = Math.min(1, t / 0.002) * Math.exp(-t * 38)
    out[i] = Math.sin(phase) * env + rand() * 0.25 * Math.exp(-t * 400)
  }
  return out
}

/** Whoosh: band-passed noise whose centre frequency sweeps up then down, with a swell envelope. */
function whoosh() {
  const n = Math.round(RATE * 0.5)
  const out = new Float32Array(n)
  let lp1 = 0
  let lp2 = 0
  let hp = 0
  let prev = 0
  for (let i = 0; i < n; i++) {
    const k = i / n
    const fc = 300 + 2600 * Math.sin(Math.PI * Math.min(1, k * 1.15))
    const a = 1 - Math.exp((-2 * Math.PI * fc) / RATE)
    const x = rand()
    lp1 += (x - lp1) * a
    lp2 += (lp1 - lp2) * a
    hp = 0.97 * (hp + lp2 - prev)
    prev = lp2
    const env = Math.pow(Math.sin(Math.PI * Math.pow(k, 0.7)), 2)
    out[i] = hp * env
  }
  return out
}

mkdirSync('public/sfx', { recursive: true })
writeFileSync('public/sfx/pop.wav', wav(pop()))
writeFileSync('public/sfx/whoosh.wav', wav(whoosh()))
console.log('wrote public/sfx/pop.wav, public/sfx/whoosh.wav')
