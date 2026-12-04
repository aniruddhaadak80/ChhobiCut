import { splitIntoWindows } from './audio'
import { markFillers } from './fillers'
import { SAMPLE_RATE, tightenWordEnds } from './silence'
import type { Transcript, TranscribeOptions, Word } from './types'

/** What the orchestration needs from a Whisper backend (the worker client, or whisper.ts directly in Node). */
export interface WhisperRunner {
  detectLanguage(audio: Float32Array): Promise<{ language: string; probability: number }>
  transcribeWindow(audio: Float32Array, opts: { language: string; offsetSec: number }): Promise<Word[]>
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError')
}

/**
 * 16 kHz mono samples -> Transcript. Splits long audio into ≤28 s windows at quiet points,
 * detects the language once (unless given), tightens word ends and marks fillers.
 */
export async function transcribeSamples(
  audio: Float32Array,
  runner: WhisperRunner,
  opts: TranscribeOptions = {},
): Promise<Transcript> {
  const report = opts.onProgress
  const durationSec = audio.length / SAMPLE_RATE
  const windows = splitIntoWindows(audio)

  let language = opts.language
  if (!language) {
    report?.({ stage: 'detect-language', progress: 0 })
    throwIfAborted(opts.signal)
    language = (await runner.detectLanguage(audio.subarray(0, Math.min(audio.length, 30 * SAMPLE_RATE)))).language
    report?.({ stage: 'detect-language', progress: 1, detail: language })
  }

  const words: Word[] = []
  for (let i = 0; i < windows.length; i++) {
    throwIfAborted(opts.signal)
    const w = windows[i]
    report?.({ stage: 'transcribe', progress: i / windows.length })
    // slice() copies, so the chunk can be transferred to a worker without detaching `audio`.
    const chunk = audio.slice(Math.floor(w.start * SAMPLE_RATE), Math.floor(w.end * SAMPLE_RATE))
    words.push(...(await runner.transcribeWindow(chunk, { language, offsetSec: w.start })))
  }
  report?.({ stage: 'transcribe', progress: 1 })

  const ided = words.map((w, i) => ({ ...w, id: `w${i}` }))
  const tightened = tightenWordEnds(ided, audio)
  return {
    language,
    durationSec: Math.round(durationSec * 1000) / 1000,
    words: markFillers(tightened, opts.fillerLanguage ?? language),
  }
}
