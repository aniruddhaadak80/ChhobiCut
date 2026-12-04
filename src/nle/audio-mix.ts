import { evaluateAudio } from './evaluate'
import type { NleEnv } from './model'
import type { MediaRef, Sequence } from './schema'

export interface Pcm {
  channels: Float32Array[]
  sampleRate: number
}

/** Audio for a clip source: `main` (the edited main mix, in edited time) or a media id. */
export type PcmLookup = (key: 'main' | string) => Pcm | null

/** Gain is evaluated every block and ramped linearly inside it (no zipper noise). */
const BLOCK_SEC = 0.005

function sampleAt(ch: Float32Array, pos: number): number {
  const i = Math.floor(pos)
  if (i < 0 || i >= ch.length) return 0
  const f = pos - i
  const a = ch[i]
  const b = i + 1 < ch.length ? ch[i + 1] : a
  return a + (b - a) * f
}

/**
 * Mix a sequence's audible clips (volume keyframes, crossfades, mute/solo) into `channels`
 * channels at `sampleRate`. Sources at another rate are resampled linearly; mono sources feed
 * every output channel.
 */
export function mixSequenceAudio(
  seq: Sequence,
  media: readonly MediaRef[],
  env: NleEnv | undefined,
  duration: number,
  lookup: PcmLookup,
  sampleRate = 48000,
  channels = 2,
): Pcm {
  const total = Math.max(0, Math.round(duration * sampleRate))
  const out = Array.from({ length: channels }, () => new Float32Array(total))
  const block = Math.max(1, Math.round(BLOCK_SEC * sampleRate))
  let prev = new Map<string, number>()
  for (let s0 = 0; s0 < total; s0 += block) {
    const n = Math.min(block, total - s0)
    const t = s0 / sampleRate
    const items = evaluateAudio(seq, t, media, env)
    const next = new Map<string, number>()
    for (const it of items) {
      const key = it.clip.source.type === 'main' ? 'main' : it.clip.source.type === 'media' ? it.clip.source.mediaId : null
      if (!key) continue
      const pcm = lookup(key)
      if (!pcm || !pcm.channels.length) continue
      const g1 = it.gain
      const g0 = prev.get(it.clip.id) ?? g1
      next.set(it.clip.id, g1)
      const rate = (it.clip.speed ?? 1) * (pcm.sampleRate / sampleRate)
      const startPos = it.source * pcm.sampleRate
      for (let c = 0; c < channels; c++) {
        const src = pcm.channels[Math.min(c, pcm.channels.length - 1)]
        const dst = out[c]
        for (let i = 0; i < n; i++) {
          const g = g0 + ((g1 - g0) * i) / n
          dst[s0 + i] += sampleAt(src, startPos + i * rate) * g
        }
      }
    }
    prev = next
  }
  // Soft clip anything that summed past full scale.
  for (const ch of out) for (let i = 0; i < ch.length; i++) if (ch[i] > 1 || ch[i] < -1) ch[i] = Math.tanh(ch[i])
  return { channels: out, sampleRate }
}
