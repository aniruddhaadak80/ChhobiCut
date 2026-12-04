/**
 * Pro audio settings (persisted on the project): on-device noise removal, loudness
 * normalisation with a true-peak ceiling, and a background music bed with auto-ducking.
 */
export type LoudnessTarget = 'off' | '-14' | '-16'
export type BedId = 'lofi' | 'upbeat' | 'ambient'

export type MusicSource = { kind: 'bed'; id: BedId } | { kind: 'file'; name: string; /** Upload time (cache key). */ at: number }

export interface AudioPro {
  denoise: { enabled: boolean; /** 0..1 dry/wet */ strength: number }
  loudness: { target: LoudnessTarget; /** dBTP ceiling */ truePeak: number }
  music: {
    enabled: boolean
    source: MusicSource
    /** Bed level in dB before ducking (-40..0). */
    volumeDb: number
    duck: boolean
    /** How far the bed dips under speech, in dB. */
    duckDb: number
    /** Fade lengths in seconds. */
    fadeIn: number
    fadeOut: number
  }
}

export const DEFAULT_AUDIO: AudioPro = {
  denoise: { enabled: false, strength: 0.85 },
  loudness: { target: 'off', truePeak: -1 },
  music: { enabled: false, source: { kind: 'bed', id: 'lofi' }, volumeDb: -18, duck: true, duckDb: 12, fadeIn: 1, fadeOut: 2 },
}

export const LUFS_TARGETS: Record<Exclude<LoudnessTarget, 'off'>, number> = { '-14': -14, '-16': -16 }

export function audioOf(p: { audio?: Partial<AudioPro> }): AudioPro {
  const a = p.audio
  if (!a) return DEFAULT_AUDIO
  return {
    denoise: { ...DEFAULT_AUDIO.denoise, ...a.denoise },
    loudness: { ...DEFAULT_AUDIO.loudness, ...a.loudness },
    music: { ...DEFAULT_AUDIO.music, ...a.music },
  }
}

/** True when any setting changes the exported audio. */
export function audioActive(a: AudioPro): boolean {
  return (a.denoise.enabled && a.denoise.strength > 0) || a.loudness.target !== 'off' || a.music.enabled
}

export const dbToGain = (db: number) => Math.pow(10, db / 20)
export const gainToDb = (g: number) => (g > 0 ? 20 * Math.log10(g) : -Infinity)
