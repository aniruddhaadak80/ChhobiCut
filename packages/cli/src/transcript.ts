/** Transcribe media with on-device Whisper (transformers.js + onnxruntime-node), or load a saved transcript. */
import { open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fromJSON } from '../../../src/engine/exporters'
import { markFillers } from '../../../src/engine/fillers'
import { transcribeSamples, type WhisperRunner } from '../../../src/engine/pipeline'
import type { ModelSize, ProgressCallback, Transcript } from '../../../src/engine/types'
import { cuesToWords, parseCues } from '../../../src/captions/parse'
import { LIMITS } from '../../../src/security/limits'
import { decodeAudio16k, probe } from './media'

export interface TranscribeFileOptions {
  model?: ModelSize
  /** Whisper language code; auto-detected when omitted. */
  language?: string
  /** Where model weights are cached (default ~/.cache/chhobicut/models or $CHHOBICUT_CACHE). */
  cacheDir?: string
  onProgress?: ProgressCallback
  /** Inject a Whisper backend (tests). Defaults to transformers.js on the CPU. */
  runner?: WhisperRunner
}

export const defaultCacheDir = () => process.env.CHHOBICUT_CACHE || join(homedir(), '.cache', 'chhobicut', 'models')

/** Load Whisper on the CPU via transformers.js (onnxruntime-node). Only imported when needed. */
export async function createNodeRunner(model: ModelSize, cacheDir: string, onProgress?: ProgressCallback): Promise<WhisperRunner> {
  const tf = await import('@huggingface/transformers')
  tf.env.cacheDir = cacheDir
  const whisper = await import('../../../src/engine/whisper')
  const h = await whisper.createWhisper(model, 'cpu', onProgress)
  return {
    detectLanguage: (audio) => whisper.detectLanguage(h, audio),
    transcribeWindow: (audio, o) => whisper.transcribeWindow(h, audio, o),
  }
}

export async function transcribeFile(file: string, opts: TranscribeFileOptions = {}): Promise<Transcript> {
  opts.onProgress?.({ stage: 'decode', progress: 0 })
  const audio = await decodeAudio16k(file)
  opts.onProgress?.({ stage: 'decode', progress: 1 })
  const runner = opts.runner ?? (await createNodeRunner(opts.model ?? 'base', opts.cacheDir ?? defaultCacheDir(), opts.onProgress))
  return transcribeSamples(audio, runner, { language: opts.language, onProgress: opts.onProgress })
}

/** Read a ChhobiCut .json, .srt or .vtt transcript. `mediaDuration` fills in a missing duration. */
export async function loadTranscript(path: string, mediaDuration = 0): Promise<Transcript> {
  const limit = /\.json$/i.test(path) ? LIMITS.transcriptJsonChars : LIMITS.subtitleChars
  // Check the size and read through one handle, so the file cannot be swapped in between.
  const fh = await open(path, 'r')
  let content: string
  try {
    if ((await fh.stat()).size > limit * 4) throw new Error(`${path} is too large to be a transcript`)
    content = await fh.readFile('utf8')
  } finally {
    await fh.close()
  }
  if (/\.json$/i.test(path)) {
    const t = fromJSON(content).transcript
    return { ...t, durationSec: t.durationSec || mediaDuration }
  }
  const cues = parseCues(content)
  if (!cues.length) throw new Error(`No captions found in ${path}`)
  const words = markFillers(cuesToWords(cues), 'en')
  return { language: 'en', words, durationSec: Math.max(mediaDuration, cues[cues.length - 1].end) }
}

/**
 * The transcript for `input`: loaded from `transcriptPath` when given, otherwise transcribed.
 * Lets agents transcribe once and reuse the JSON for captioning, cutting and exports.
 */
export async function getTranscript(input: string | undefined, transcriptPath: string | undefined, opts: TranscribeFileOptions = {}): Promise<Transcript> {
  if (transcriptPath) return loadTranscript(transcriptPath, input ? (await probe(input)).duration : 0)
  if (!input) throw new Error('Give an input media file or a transcript')
  return transcribeFile(input, opts)
}
