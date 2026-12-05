/**
 * Offline push-to-talk: record the mic while a key / button is held, transcribe on-device with
 * the Whisper engine already used for captions (tiny model if none is loaded), then parse and run
 * the command. Audio never leaves the browser and is discarded after recognition.
 */
import { useSyncExternalStore } from 'react'
import { decodeToMono16k, getEngineInfo, loadEngine, transcribeAudio } from '../engine'
import { getLocale } from '../i18n'
import { parseVoiceCommand, type ParsedCommand } from './commands'

export type VoiceStatus = 'idle' | 'listening' | 'loading' | 'thinking' | 'unsupported'

export interface VoiceState {
  status: VoiceStatus
  /** Last recognised text. */
  heard: string
  /** Model download progress while loading (0..1). */
  progress: number
}

let state: VoiceState = { status: 'idle', heard: '', progress: 0 }
const listeners = new Set<() => void>()
function set(patch: Partial<VoiceState>) {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}
export const getVoiceState = () => state
export function useVoiceState(): VoiceState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    () => state,
    () => state,
  )
}

export function voiceSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined'
}

/** Longest utterance we record (auto-stop). */
export const MAX_UTTERANCE_MS = 8000

let recorder: MediaRecorder | null = null
let stream: MediaStream | null = null
let chunks: Blob[] = []
let timer: ReturnType<typeof setTimeout> | null = null
let onResult: ((r: { parsed: ParsedCommand | null; text: string } | { error: Error }) => void) | null = null

function cleanup() {
  if (timer) clearTimeout(timer)
  timer = null
  stream?.getTracks().forEach((t) => t.stop())
  stream = null
  recorder = null
}

/** Start listening. `done` fires once with the recognised command (or null / an error). */
export async function startListening(done: NonNullable<typeof onResult>): Promise<void> {
  if (recorder || state.status === 'thinking' || state.status === 'loading') return
  if (!voiceSupported()) {
    set({ status: 'unsupported' })
    done({ error: new Error('unsupported') })
    return
  }
  onResult = done
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
  } catch (e) {
    cleanup()
    set({ status: 'idle' })
    onResult = null
    done({ error: e as Error })
    return
  }
  chunks = []
  recorder = new MediaRecorder(stream)
  recorder.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data)
  }
  recorder.onstop = () => void recognise(new Blob(chunks, { type: recorder?.mimeType || 'audio/webm' }))
  recorder.start()
  set({ status: 'listening', heard: '' })
  timer = setTimeout(stopListening, MAX_UTTERANCE_MS)
}

/** Stop recording and recognise. Safe to call when not listening. */
export function stopListening(): void {
  if (!recorder || recorder.state === 'inactive') return
  recorder.stop()
}

async function recognise(blob: Blob): Promise<void> {
  cleanup()
  const done = onResult
  onResult = null
  try {
    if (blob.size < 512) {
      set({ status: 'idle' })
      done?.({ parsed: null, text: '' })
      return
    }
    if (!getEngineInfo()) {
      set({ status: 'loading', progress: 0 })
      await loadEngine({ model: 'tiny', onProgress: (p) => set({ progress: p.progress }) })
    }
    set({ status: 'thinking' })
    const samples = await decodeToMono16k(blob)
    const locale = getLocale()
    const t = await transcribeAudio(samples, { language: locale })
    const text = t.words.map((w) => w.text.trim()).join(' ').trim()
    set({ status: 'idle', heard: text })
    done?.({ parsed: parseVoiceCommand(text), text })
  } catch (e) {
    set({ status: 'idle' })
    done?.({ error: e as Error })
  }
}
