/**
 * transformers.js text-to-speech loader shared by the browser worker and the CLI. WebGPU is
 * tried first where asked; any failure there falls back to WASM / CPU.
 */
import type { SynthResult } from './pipeline'
import type { Voice } from './voices'

export type TtsDevice = 'webgpu' | 'wasm' | 'cpu'

interface RawAudio {
  audio: Float32Array
  sampling_rate: number
}
export type TtsPipe = ((text: string, opts?: Record<string, unknown>) => Promise<RawAudio>) & { dispose?: () => Promise<void> }
export type PipelineFactory = (task: 'text-to-speech', model: string, opts: Record<string, unknown>) => Promise<unknown>

export const ttsDtype = (d: TtsDevice) => (d === 'webgpu' ? 'fp32' : 'q8')

export interface LoadedVoice {
  voice: Voice
  device: TtsDevice
  pipe: TtsPipe
}

/** Load `voice`, trying each device in order until one works. */
export async function loadVoice(pipeline: PipelineFactory, voice: Voice, devices: TtsDevice[], progress?: (p: number) => void): Promise<LoadedVoice> {
  let last: unknown = null
  for (const device of devices) {
    try {
      const pipe = (await pipeline('text-to-speech', voice.id, {
        device,
        dtype: ttsDtype(device),
        progress_callback: (info: { status: string; progress?: number }) => {
          if (info.status === 'progress_total' && typeof info.progress === 'number') progress?.(info.progress / 100)
        },
      })) as TtsPipe
      return { voice, device, pipe }
    } catch (e) {
      last = e
    }
  }
  throw last instanceof Error ? last : new Error(`Could not load voice ${voice.id}`)
}

export async function speak(v: LoadedVoice, text: string): Promise<SynthResult> {
  const opts = v.voice.kind === 'speecht5' && v.voice.speakerEmbeddings ? { speaker_embeddings: v.voice.speakerEmbeddings } : {}
  const r = await v.pipe(text, opts)
  if (!(r?.audio instanceof Float32Array) || !(r.sampling_rate > 0)) throw new Error('Voice model returned no audio')
  return { audio: r.audio, sampleRate: r.sampling_rate }
}
