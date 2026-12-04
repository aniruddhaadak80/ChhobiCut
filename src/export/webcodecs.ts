import {
  AudioSample,
  AudioSampleSource,
  BufferTarget,
  Mp4OutputFormat,
  Output,
  Quality,
  VideoSample,
  VideoSampleSource,
  WebMOutputFormat,
  canEncodeAudio,
  canEncodeVideo,
  type AudioCodec,
  type VideoCodec,
} from 'mediabunny'
import type { AudioPCM } from './types'

export type { ExportProgress, ExportProgressFn } from './types'

export type HardwarePreference = 'prefer-hardware' | 'no-preference'

export interface VideoChoice {
  codec: VideoCodec
  hardwareAcceleration: HardwarePreference
  bitrate: number
}

export interface AudioChoice {
  codec: AudioCodec
  bitrate: number
}

export function webCodecsAvailable(): boolean {
  return typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined'
}

/** Codecs to try per container, most compatible first. */
export function videoCodecOrder(container: 'mp4' | 'webm', alpha: boolean): VideoCodec[] {
  if (alpha) return ['vp9', 'vp8']
  return container === 'mp4' ? ['avc', 'vp9', 'av1'] : ['vp9', 'vp8', 'av1']
}

/**
 * First codec this browser can encode at this size. For each codec a hardware encoder is
 * preferred, then any encoder, so H.264 in software still beats hardware VP9 for compatibility.
 */
export async function pickVideoCodec(
  width: number,
  height: number,
  fps: number,
  opts: { container?: 'mp4' | 'webm'; alpha?: boolean; bitrate?: number; allowHardware?: boolean } = {},
): Promise<VideoChoice | null> {
  if (!webCodecsAvailable()) return null
  const bitrate = opts.bitrate ?? Math.round(width * height * fps * 0.12)
  const accel: HardwarePreference[] = opts.allowHardware === false ? ['no-preference'] : ['prefer-hardware', 'no-preference']
  for (const codec of videoCodecOrder(opts.container ?? 'mp4', !!opts.alpha)) {
    for (const hardwareAcceleration of accel) {
      try {
        const ok = await canEncodeVideo(codec, {
          width,
          height,
          frameRate: fps,
          quality: new Quality({ bitrate }),
          hardwareAcceleration,
          ...(opts.alpha ? { alpha: 'keep' as const } : {}),
        })
        if (ok) return { codec, hardwareAcceleration, bitrate }
      } catch {
        /* try next */
      }
    }
  }
  return null
}

/** AAC where the browser has an encoder (Chrome on Windows / macOS / Android, Safari), else Opus. */
export async function pickAudioCodec(sampleRate: number, channels: number, container: 'mp4' | 'webm', bitrate: number): Promise<AudioChoice | null> {
  if (typeof AudioEncoder === 'undefined') return null
  const order: AudioCodec[] = container === 'mp4' ? ['aac', 'opus'] : ['opus']
  for (const codec of order) {
    if (codec === 'opus' && sampleRate !== 48000) continue
    try {
      if (await canEncodeAudio(codec, { sampleRate, numberOfChannels: channels, quality: new Quality({ bitrate }) })) return { codec, bitrate }
    } catch {
      /* next */
    }
  }
  return null
}

/** Receives composed frames and produces the output file. */
export interface FrameSink {
  addFrame(canvas: OffscreenCanvas | HTMLCanvasElement, index: number): Promise<void>
  finish(): Promise<ArrayBuffer>
  cancel(): Promise<void>
  /** Human-readable codec summary, e.g. "avc (hardware) + opus". */
  readonly description: string
}

/**
 * MP4 / WebM writer on Mediabunny (successor of the deprecated mp4-muxer): frames are encoded
 * by WebCodecs with backpressure, audio is encoded concurrently.
 */
export async function createMediabunnySink(opts: {
  container: 'mp4' | 'webm'
  width: number
  height: number
  fps: number
  video: VideoChoice
  alpha?: boolean
  audio?: { pcm: AudioPCM; choice: AudioChoice } | null
}): Promise<FrameSink> {
  const output = new Output({
    format: opts.container === 'mp4' ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(),
    target: new BufferTarget(),
  })
  const video = new VideoSampleSource({
    codec: opts.video.codec,
    quality: new Quality({ bitrate: opts.video.bitrate }),
    keyFrameInterval: 2,
    latencyMode: 'quality',
    hardwareAcceleration: opts.video.hardwareAcceleration,
    alpha: opts.alpha ? 'keep' : 'discard',
  })
  output.addVideoTrack(video, { frameRate: opts.fps })
  let audioSource: AudioSampleSource | null = null
  if (opts.audio) {
    audioSource = new AudioSampleSource({ codec: opts.audio.choice.codec, quality: new Quality({ bitrate: opts.audio.choice.bitrate }) })
    output.addAudioTrack(audioSource)
  }
  await output.start()

  // Feed audio in the background; awaiting it before video could stall on interleaving.
  let audioDone: Promise<void> = Promise.resolve()
  if (audioSource && opts.audio) {
    const src = audioSource
    const { channels, sampleRate } = opts.audio.pcm
    audioDone = (async () => {
      const total = channels[0]?.length ?? 0
      const block = 8192
      for (let off = 0; off < total; off += block) {
        const n = Math.min(block, total - off)
        const data = new Float32Array(n * channels.length)
        channels.forEach((ch, c) => data.set(ch.subarray(off, off + n), c * n))
        const sample = new AudioSample({ data, format: 'f32-planar', numberOfChannels: channels.length, sampleRate, timestamp: off / sampleRate })
        await src.add(sample)
        sample.close()
      }
      src.close()
    })()
    audioDone.catch(() => undefined)
  }

  return {
    description: `${opts.video.codec}${opts.video.hardwareAcceleration === 'prefer-hardware' ? ' (hardware preferred)' : ''}${opts.alpha ? ' + alpha' : ''}${opts.audio ? ` + ${opts.audio.choice.codec}` : ''}`,
    async addFrame(canvas, index) {
      const sample = new VideoSample(canvas, { timestamp: index / opts.fps, duration: 1 / opts.fps })
      try {
        await video.add(sample)
      } finally {
        sample.close()
      }
    },
    async finish() {
      video.close()
      await audioDone
      await output.finalize()
      return output.target.buffer as ArrayBuffer
    },
    async cancel() {
      await output.cancel().catch(() => undefined)
    },
  }
}
