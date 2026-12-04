/**
 * Pro audio in the export mix. Order: noise removal on the source → splice to the edit →
 * (auto SFX, existing) → music bed with auto-ducking → loudness normalisation + true-peak limit.
 */
import type { AudioPCM } from '../export/types'
import { decodeAudioFull } from '../export/sources'
import { removedRanges, captionWords } from '../timeline/edit'
import type { TimeRange } from '../engine/types'
import type { Project } from '../state/project'
import { loadMusic } from '../state/persist'
import { getBed } from './beds'
import { blendDenoised, toMono } from './denoise-core'
import { energyRegions, speechRegions } from './duck'
import { normalizeLoudness, type LoudnessResult } from './loudness'
import { mixMusic, musicOptions } from './music'
import { audioOf, LUFS_TARGETS, type AudioPro } from './settings'

const blobKeys = new WeakMap<Blob, string>()
let keySeq = 0
/** Stable cache key for a media blob (shared by preview and export). */
export function mediaKey(b: Blob): string {
  let k = blobKeys.get(b)
  if (!k) {
    k = `m${++keySeq}:${b.size}`
    blobKeys.set(b, k)
  }
  return k
}

/** Source audio with noise removal applied (dry/wet by strength). */
export async function denoisedSource(full: AudioPCM, a: AudioPro, key: string, onProgress?: (p: number) => void, signal?: AbortSignal): Promise<AudioPCM> {
  if (!a.denoise.enabled || a.denoise.strength <= 0) return full
  try {
    const { cleanVoice } = await import('./denoise')
    const wet = await cleanVoice(key, full.channels, full.sampleRate, onProgress, signal)
    return { channels: blendDenoised(full.channels, wet, a.denoise.strength), sampleRate: full.sampleRate }
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    console.warn('[audio] noise removal unavailable, exporting the original voice:', (e as Error).message)
    return full
  }
}

/** Mono loop for the selected music source at `sampleRate` (null when unavailable). */
export async function musicLoop(p: Pick<Project, 'id'>, a: AudioPro, sampleRate: number): Promise<{ data: Float32Array; seamless: boolean } | null> {
  const src = a.music.source
  if (src.kind === 'bed') return { data: getBed(src.id, sampleRate), seamless: true }
  const blob = await loadMusic(p.id)
  if (!blob) return null
  const dec = await decodeAudioFull(blob, sampleRate)
  if (!dec?.channels.length) return null
  // decodeAudioFull may fall back to the device rate.
  const mono = toMono(dec.channels)
  if (dec.sampleRate === sampleRate) return { data: mono, seamless: false }
  const { resample } = await import('./denoise-core')
  return { data: resample(mono, dec.sampleRate, sampleRate), seamless: false }
}

/** Speech regions (edited seconds) used for ducking: transcript first, energy fallback. */
export function duckRegions(p: Pick<Project, 'words' | 'autoCuts'>, kept: readonly TimeRange[], voice: AudioPCM | null): TimeRange[] {
  const removed = removedRanges(p.words, p.autoCuts)
  const words = captionWords(p.words, removed)
  if (words.length) return speechRegions(words, kept)
  return voice?.channels.length ? energyRegions(toMono(voice.channels), voice.sampleRate) : []
}

export interface ProAudioReport {
  loudness?: Omit<LoudnessResult, 'channels'>
  music?: boolean
}

/**
 * Music + loudness on the spliced (edited-timeline) audio. With music on and a silent source, a
 * silent voice track carries the bed.
 */
export async function finishMix(
  audio: AudioPCM | null,
  p: Pick<Project, 'id' | 'words' | 'autoCuts' | 'audio'>,
  kept: readonly TimeRange[],
  editedDuration: number,
  report: ProAudioReport = {},
): Promise<AudioPCM | null> {
  const a = audioOf(p)
  let out = audio
  if (a.music.enabled) {
    const sr = audio?.sampleRate ?? 48000
    let loop: Awaited<ReturnType<typeof musicLoop>> = null
    try {
      loop = await musicLoop(p, a, sr)
    } catch (e) {
      console.warn('[audio] music unavailable:', (e as Error).message)
    }
    if (loop) {
      const base: AudioPCM = audio ?? { channels: [new Float32Array(Math.ceil(editedDuration * sr))], sampleRate: sr }
      const regions = duckRegions(p, kept, audio)
      out = { channels: mixMusic(base.channels, sr, loop.data, { ...musicOptions(a.music, regions), seamless: loop.seamless }), sampleRate: sr }
      report.music = true
    }
  }
  if (out && a.loudness.target !== 'off') {
    const r = normalizeLoudness(out.channels, out.sampleRate, LUFS_TARGETS[a.loudness.target], a.loudness.truePeak)
    const { channels, ...stats } = r
    report.loudness = stats
    out = { channels, sampleRate: out.sampleRate }
  }
  return out
}
