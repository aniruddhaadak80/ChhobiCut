/**
 * Dub / voiceover pipeline with injectable models, shared by the web app, CLI and MCP server:
 * transcript → sentences → (translate) → TTS per sentence → fit to timing → duck + mix.
 * Same language in and out = voiceover (re-voice the script with a synthetic narrator).
 */
import type { Word } from '../engine/types'
import { resampleLinear } from '../engine/audio'
import { translationSegments } from '../ai/translate'
import { assertConsent, type DubConsent } from './consent'
import { fitLines, mixDub, renderTrack, trimSilence, type FittedLine } from './fit'
import type { Voice } from './voices'

export interface SynthResult {
  audio: Float32Array
  sampleRate: number
}

export type TranslateFn = (texts: string[], src: string, tgt: string) => Promise<string[]>
export type SynthFn = (text: string, voice: Voice) => Promise<SynthResult>

export interface DubInput {
  words: readonly Word[]
  sourceLang: string
  targetLang: string
  voice: Voice
  consent: Partial<DubConsent> | null | undefined
  /** Original audio, mono at `sampleRate`. Its length sets the output length. */
  original: Float32Array
  sampleRate: number
  translate: TranslateFn
  synth: SynthFn
  /** Original-audio gain under the dub (default 0.15). 1 = no ducking, 0 = replace. */
  duck?: number
  maxRate?: number
  onProgress?: (stage: 'translate' | 'speak' | 'mix', p: number) => void
  signal?: AbortSignal
}

export interface DubLineReport {
  start: number
  end: number
  source: string
  text: string
  rate: number
  trimmedSec: number
}

export interface DubResult {
  /** Mixed audio (ducked original + dub), mono at sampleRate. */
  mix: Float32Array
  /** Dub voice only. */
  track: Float32Array
  sampleRate: number
  lines: DubLineReport[]
}

function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
}

export async function runDub(i: DubInput): Promise<DubResult> {
  assertConsent(i.consent, i.voice)
  const words = i.words.filter((w) => w.text.trim())
  if (!words.length) throw new Error('Nothing to dub: the transcript is empty')
  const src = i.sourceLang.split('-')[0]
  const tgt = i.targetLang.split('-')[0]
  if (i.voice.lang !== tgt) throw new Error(`Voice ${i.voice.id} speaks ${i.voice.lang}, not ${tgt}`)
  const segs = translationSegments(words, src)
  const sources = segs.map((s) => s.text)
  i.onProgress?.('translate', 0)
  const texts = src === tgt ? sources : await i.translate(sources, src, tgt)
  if (texts.length !== segs.length) throw new Error('Translation returned the wrong number of lines')
  i.onProgress?.('translate', 1)
  checkAbort(i.signal)

  const durationSec = i.original.length / i.sampleRate
  const lines = []
  for (let k = 0; k < segs.length; k++) {
    checkAbort(i.signal)
    const text = (texts[k] ?? '').replace(/\s+/g, ' ').trim()
    let audio: Float32Array = new Float32Array(0)
    if (text) {
      const r = await i.synth(text, i.voice)
      audio = trimSilence(resampleLinear(r.audio, r.sampleRate, i.sampleRate), i.sampleRate)
    }
    const limit = k + 1 < segs.length ? segs[k + 1].start : Math.max(segs[k].end, durationSec)
    lines.push({ start: segs[k].start, end: segs[k].end, limit, audio })
    i.onProgress?.('speak', (k + 1) / segs.length)
  }
  checkAbort(i.signal)
  const fitted: FittedLine[] = fitLines(lines, { sampleRate: i.sampleRate, maxRate: i.maxRate })
  const length = Math.max(i.original.length, Math.round(durationSec * i.sampleRate))
  const track = renderTrack(fitted, length, i.sampleRate)
  const mix = mixDub(i.original, track, fitted.filter((f) => f.audio.length), { sampleRate: i.sampleRate, duck: i.duck })
  i.onProgress?.('mix', 1)
  return {
    mix,
    track,
    sampleRate: i.sampleRate,
    lines: fitted.map((f, k) => ({
      start: f.start,
      end: f.end,
      source: sources[k],
      text: (texts[k] ?? '').trim(),
      rate: Math.round(f.rate * 100) / 100,
      trimmedSec: Math.round(f.trimmedSec * 100) / 100,
    })),
  }
}

/** SRT of the dubbed lines (handy as subtitles for the dubbed video). */
export function dubSrt(lines: readonly Pick<DubLineReport, 'start' | 'end' | 'text'>[]): string {
  const ts = (s: number) => {
    const ms = Math.max(0, Math.round(s * 1000))
    const h = Math.floor(ms / 3600000)
    const m = Math.floor((ms % 3600000) / 60000)
    const sec = Math.floor((ms % 60000) / 1000)
    const p = (n: number, w = 2) => String(n).padStart(w, '0')
    return `${p(h)}:${p(m)}:${p(sec)},${p(ms % 1000, 3)}`
  }
  return lines
    .filter((l) => l.text)
    .map((l, k) => `${k + 1}\n${ts(l.start)} --> ${ts(Math.max(l.end, l.start + 0.3))}\n${l.text}\n`)
    .join('\n')
}
