/** Browser glue: dub the open project with on-device (or local Ollama) models. */
import { pickTranslationModel } from '../ai/translate'
import { downmix } from '../engine/audio'
import type { EngineProgress } from '../engine/types'
import { decodeAudioFull } from '../export/sources'
import { getMedia } from '../state/media'
import { getProject } from '../state/store'
import { speakInWorker } from './client'
import type { DubConsent } from './consent'
import { ollamaTranslate, type OllamaConfig } from './ollama'
import { runDub, type DubResult } from './pipeline'
import type { Voice } from './voices'

export const DUB_SAMPLE_RATE = 24000

export interface DubProjectOptions {
  target: string
  voice: Voice
  consent: DubConsent
  duck: number
  ollama?: OllamaConfig | null
  preferGpu?: boolean
  onProgress: (p: EngineProgress) => void
  signal?: AbortSignal
}

export async function dubProject(o: DubProjectOptions): Promise<DubResult> {
  const p = getProject()
  const media = getMedia()
  if (!p || !p.words.length) throw new Error('Generate captions first')
  if (!media) throw new Error('No video loaded')
  const decoded = await decodeAudioFull(media.blob, DUB_SAMPLE_RATE)
  if (!decoded) throw new Error('This browser cannot decode the audio')
  const original = decoded.channels.length > 1 ? downmix(decoded.channels) : decoded.channels[0]
  return runDub({
    words: p.words.filter((w) => !w.cut),
    sourceLang: p.language ?? 'en',
    targetLang: o.target,
    voice: o.voice,
    consent: o.consent,
    original,
    sampleRate: decoded.sampleRate,
    duck: o.duck,
    signal: o.signal,
    translate: async (texts, src, tgt) => {
      if (o.ollama) return ollamaTranslate(o.ollama, texts, src, tgt, { signal: o.signal, onProgress: (x) => o.onProgress({ stage: 'translate', progress: x }) })
      const model = pickTranslationModel(src, tgt)
      if (!model) throw new Error(`No on-device model for ${src} → ${tgt}`)
      const { translateTexts } = await import('../ai/client')
      return translateTexts(model, texts, o.onProgress, o.signal)
    },
    synth: (text, voice) =>
      speakInWorker(text, voice, { preferGpu: o.preferGpu, signal: o.signal, onDownload: (x) => o.onProgress({ stage: 'download', progress: x }) }),
    onProgress: (stage, x) => {
      if (stage === 'speak') o.onProgress({ stage: 'speak', progress: x })
      else if (stage === 'mix') o.onProgress({ stage: 'mix', progress: x })
    },
  })
}
