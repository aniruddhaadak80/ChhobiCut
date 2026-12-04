import { fxOf, type AiFx } from '../ai/fx'
import type { RenderPlan } from '../export/render-plan'
import type { AudioPCM } from '../export/types'
import { keptDuration } from '../engine/cutlist'
import { loadSfxBank } from './bank'
import { sfxEvents } from './events'
import { mixSfx } from './mix'

/**
 * Mix the auto sound effects into the export audio (main thread, before the render worker starts,
 * so the worker and the ffmpeg path both receive the final mix). With SFX on and a silent source,
 * a silent track is created to carry them.
 */
export async function withSfx(audio: AudioPCM | null, p: { fx?: AiFx }, plan: RenderPlan): Promise<AudioPCM | null> {
  const fx = fxOf(p)
  if (!fx.sfx.enabled || fx.sfx.volume <= 0) return audio
  const events = sfxEvents(plan.kept, plan.fx?.zooms ?? [])
  if (!events.length) return audio
  let bank
  try {
    bank = await loadSfxBank()
  } catch (e) {
    console.warn('[sfx] samples unavailable, exporting without sound effects:', (e as Error).message)
    return audio
  }
  const base: AudioPCM = audio ?? { channels: [new Float32Array(Math.ceil(keptDuration(plan.kept) * 48000))], sampleRate: 48000 }
  return { channels: mixSfx(base.channels, base.sampleRate, events, bank, fx.sfx.volume), sampleRate: base.sampleRate }
}
