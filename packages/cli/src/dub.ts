/**
 * Dub or voice-over a local video with on-device models: Opus-MT / NLLB (or a local Ollama)
 * for translation, MMS-TTS for speech, ffmpeg for decode and mux. Nothing is
 * uploaded. Models load lazily on the first call and are cached in the ChhobiCut cache dir.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { pickTranslationModel } from '../../../src/ai/translate'
import { assertConsent, type DubConsent } from '../../../src/dub/consent'
import { encodeWavMono } from '../../../src/dub/fit'
import { ollamaTranslate, type OllamaConfig } from '../../../src/dub/ollama'
import { dubSrt, runDub, type DubLineReport, type SynthFn, type TranslateFn } from '../../../src/dub/pipeline'
import { loadVoice, speak, type LoadedVoice, type PipelineFactory } from '../../../src/dub/tts'
import { DUB_LANGS, pickVoice, voicesFor, type Voice } from '../../../src/dub/voices'
import type { ProgressCallback, Transcript } from '../../../src/engine/types'
import { ffmpegBin, probe, run } from './media'
import { defaultCacheDir } from './transcript'

export const DUB_RATE = 24000

export interface DubModels {
  translate?: TranslateFn
  synth?: SynthFn
}

export interface DubVideoOptions {
  input: string
  output: string
  transcript: Transcript
  target: string
  /** Voice id (see `voicesFor`); default is the first (permissive-first) voice. */
  voice?: string
  consent: Partial<DubConsent>
  /** Original gain under the dub, 0..1 (default 0.15). */
  duck?: number
  maxRate?: number
  ollama?: OllamaConfig | null
  /** Also write <output>.srt with the dubbed lines (default true). */
  srt?: boolean
  cacheDir?: string
  /** Model overrides (tests inject fakes). */
  models?: DubModels
  onProgress?: ProgressCallback
}

export interface DubVideoResult {
  output: string
  srt: string | null
  target: string
  voice: string
  licence: string
  lines: number
  spedUp: number
  trimmed: number
  durationSec: number
  report: DubLineReport[]
}

export function resolveVoice(target: string, id?: string): Voice {
  const v = pickVoice(target, id)
  if (v) return v
  if (!voicesFor(target).length) throw new Error(`No on-device voice for "${target}". Available: ${DUB_LANGS.join(', ')}`)
  throw new Error(`Unknown voice "${id}" for ${target}. Try: ${voicesFor(target).map((x) => x.id).join(', ')}`)
}

async function decodeMono(file: string, rate: number): Promise<Float32Array> {
  const buf = await run(ffmpegBin(), ['-v', 'error', '-nostdin', '-i', file, '-vn', '-ac', '1', '-ar', String(rate), '-f', 'f32le', '-'])
  const copy = new Uint8Array(buf.byteLength)
  copy.set(buf)
  return new Float32Array(copy.buffer, 0, Math.floor(copy.byteLength / 4))
}

type TranslationPipe = (t: string[], o?: Record<string, unknown>) => Promise<{ translation_text: string }[]>

function nodeTranslate(cacheDir: string, onProgress?: ProgressCallback): TranslateFn {
  return async (texts, src, tgt) => {
    const model = pickTranslationModel(src, tgt)
    if (!model) throw new Error(`No on-device translator for ${src} → ${tgt}; pass --ollama-model to use a local Ollama`)
    const tf = await import('@huggingface/transformers')
    tf.env.cacheDir = cacheDir
    const pipe = (await tf.pipeline('translation', model.id, { dtype: 'q8' as never })) as unknown as TranslationPipe
    const opts: Record<string, unknown> = { max_new_tokens: 256 }
    if (model.kind === 'nllb') Object.assign(opts, { src_lang: model.src, tgt_lang: model.tgt })
    const out: string[] = []
    for (let i = 0; i < texts.length; i++) {
      out.push((await pipe([texts[i]], opts))[0]?.translation_text ?? '')
      onProgress?.({ stage: 'translate', progress: (i + 1) / texts.length })
    }
    return out
  }
}

function nodeSynth(cacheDir: string, onProgress?: ProgressCallback): SynthFn {
  let loaded: LoadedVoice | null = null
  return async (text, voice) => {
    if (loaded?.voice.id !== voice.id) {
      const tf = await import('@huggingface/transformers')
      tf.env.cacheDir = cacheDir
      loaded = await loadVoice(tf.pipeline as unknown as PipelineFactory, voice, ['cpu'], (p) => onProgress?.({ stage: 'download', progress: p }))
    }
    return speak(loaded, text)
  }
}

export async function dubVideo(o: DubVideoOptions): Promise<DubVideoResult> {
  const voice = resolveVoice(o.target, o.voice)
  assertConsent(o.consent, voice)
  const info = await probe(o.input)
  if (!info.hasAudio) throw new Error(`${o.input} has no audio track to dub`)
  const cacheDir = o.cacheDir ?? defaultCacheDir()
  const original = await decodeMono(o.input, DUB_RATE)
  const src = (o.transcript.language || 'en').split('-')[0]
  const ollama = o.ollama
  const translate: TranslateFn =
    o.models?.translate ??
    (ollama
      ? (texts, s, t) => ollamaTranslate(ollama, texts, s, t, { onProgress: (p) => o.onProgress?.({ stage: 'translate', progress: p }) })
      : nodeTranslate(cacheDir, o.onProgress))
  const res = await runDub({
    words: o.transcript.words,
    sourceLang: src,
    targetLang: o.target,
    voice,
    consent: o.consent,
    original,
    sampleRate: DUB_RATE,
    duck: o.duck,
    maxRate: o.maxRate,
    translate,
    synth: o.models?.synth ?? nodeSynth(cacheDir, o.onProgress),
    onProgress: (stage, p) => o.onProgress?.({ stage, progress: p }),
  })
  const wav = encodeWavMono(res.mix, res.sampleRate)
  if (/\.wav$/i.test(o.output)) await writeFile(o.output, wav)
  else {
    const dir = await mkdtemp(join(tmpdir(), 'chhobicut-dub-'))
    try {
      const tmp = join(dir, 'dub.wav')
      await writeFile(tmp, wav)
      const lang = o.target.replace(/[^a-z-]/gi, '')
      const args = ['-v', 'error', '-y', '-nostdin', '-i', o.input, '-i', tmp]
      if (info.hasVideo) args.push('-map', '0:v:0', '-c:v', 'copy')
      args.push('-map', '1:a:0', '-c:a', extname(o.output).toLowerCase() === '.webm' ? 'libopus' : 'aac', '-b:a', '160k')
      args.push('-metadata:s:a:0', `language=${lang}`, '-metadata', 'comment=AI-dubbed with ChhobiCut (synthetic voice)', '-shortest', o.output)
      await run(ffmpegBin(), args)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
  let srt: string | null = null
  if (o.srt !== false) {
    srt = o.output.replace(/\.[^./\\]+$/, '') + '.srt'
    await writeFile(srt, dubSrt(res.lines))
  }
  return {
    output: o.output,
    srt,
    target: o.target,
    voice: voice.id,
    licence: voice.licence,
    lines: res.lines.length,
    spedUp: res.lines.filter((l) => l.rate > 1).length,
    trimmed: res.lines.filter((l) => l.trimmedSec > 0).length,
    durationSec: Math.round((res.mix.length / res.sampleRate) * 100) / 100,
    report: res.lines,
  }
}
