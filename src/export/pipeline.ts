import { createFrameProvider, type FrameProvider } from './decode'
import { createGifSink } from './gif'
import { audioBitrate, videoBitrate } from './presets'
import { composeFrame, frameTimes, type RenderPlan } from './render-plan'
import { abortError, type AudioPCM, type EncoderId, type ExportFormat, type ExportProgressFn } from './types'
import { createExportBroll, type ExportBroll } from '../broll/export-frames'
import { createMediabunnySink, pickAudioCodec, pickVideoCodec, type FrameSink } from './webcodecs'

/** Everything the render loop needs; structured-clonable so it can be posted to a worker. */
export interface PipelineJob {
  plan: RenderPlan
  format: ExportFormat
  quality: number
  encoder: EncoderId
  /** Allow a hardware video encoder (disabled on the retry after a failed attempt). */
  allowHardware: boolean
  /** Audio already spliced to the edit (mp4 only). */
  audio: AudioPCM | null
  /** B-roll media files by asset id (only the ones the plan uses). */
  assets?: Record<string, Blob>
}

export interface PipelineResult {
  buffer: ArrayBuffer
  /** Codec summary, e.g. "avc (hardware preferred) + opus". */
  codecs: string
  decoder: FrameProvider['kind'] | 'none'
  frames: number
  ms: number
  /** Where the render loop spent its time (ms): waiting for decoded frames, composing, waiting on the encoder. */
  stats: { decodeWait: number; compose: number; encodeWait: number }
}

export type AnyCanvas = OffscreenCanvas | HTMLCanvasElement
type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/** Marks failures that happen before the first frame, so the caller can retry elsewhere. */
export class PipelineSetupError extends Error {
  override name = 'PipelineSetupError'
}

export function makeCanvas(width: number, height: number): AnyCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height)
  const c = document.createElement('canvas')
  c.width = width
  c.height = height
  return c
}

export async function createSink(job: PipelineJob, ctx: Ctx2D, onProgress: ExportProgressFn): Promise<FrameSink> {
  const { plan } = job
  if (job.format === 'gif') return createGifSink(plan.width, plan.height, plan.fps, ctx as OffscreenCanvasRenderingContext2D)
  if (job.encoder === 'ffmpeg') {
    const { createFfmpegSink } = await import('./ffmpeg')
    return createFfmpegSink({ format: job.format, width: plan.width, height: plan.height, fps: plan.fps, quality: job.quality, audio: job.audio, onProgress })
  }
  const overlay = job.format === 'webm-overlay'
  const container = overlay ? 'webm' : 'mp4'
  const video = await pickVideoCodec(plan.width, plan.height, plan.fps, {
    container,
    alpha: overlay,
    bitrate: videoBitrate(plan.width, plan.height, plan.fps, job.quality),
    allowHardware: job.allowHardware,
  })
  if (!video) throw new PipelineSetupError(overlay ? 'This browser cannot encode transparent VP9 video' : 'No supported WebCodecs video encoder')
  let audio: { pcm: AudioPCM; choice: NonNullable<Awaited<ReturnType<typeof pickAudioCodec>>> } | null = null
  if (!overlay && job.audio && job.audio.channels.length) {
    const choice = await pickAudioCodec(job.audio.sampleRate, job.audio.channels.length, container, audioBitrate(job.quality))
    if (choice) audio = { pcm: job.audio, choice }
  }
  return createMediabunnySink({ container, width: plan.width, height: plan.height, fps: plan.fps, video, alpha: overlay, audio })
}

/**
 * The export render loop. Decodes source frames in order, composes video + captions on a
 * (offscreen) canvas with the preview's renderer and streams them into the encoder sink.
 * Runs unchanged in the export worker or on the main thread.
 */
export async function runPipeline(
  job: PipelineJob,
  media: Blob,
  onProgress: ExportProgressFn,
  signal?: AbortSignal,
  providerFactory: (blob: Blob) => Promise<FrameProvider> = createFrameProvider,
): Promise<PipelineResult> {
  const started = performance.now()
  const { plan } = job
  const transparent = job.format === 'webm-overlay'
  const canvas = makeCanvas(plan.width, plan.height)
  const ctx = canvas.getContext('2d', { alpha: transparent, willReadFrequently: job.format === 'gif' }) as Ctx2D | null
  if (!ctx) throw new PipelineSetupError('Canvas 2D unavailable')

  let provider: FrameProvider | null = null
  let sink: FrameSink | null = null
  let broll: ExportBroll | null = null
  // Cancelling the sink unblocks a pending encode / ffmpeg run immediately.
  const onAbort = () => void sink?.cancel()
  signal?.addEventListener('abort', onAbort)
  try {
    try {
      if (!transparent) provider = await providerFactory(media)
      sink = await createSink(job, ctx, onProgress)
      if (!transparent) broll = await createExportBroll(plan.broll, plan.kept, job.assets)
    } catch (e) {
      if (e instanceof PipelineSetupError) throw e
      throw new PipelineSetupError((e as Error).message)
    }

    const times = frameTimes(plan)
    const total = times.length
    const loopStart = performance.now()
    let i = 0
    const stats = { decodeWait: 0, compose: 0, encodeWait: 0 }
    let mark = performance.now()
    const step = async (image: () => CanvasImageSource | null) => {
      // B-roll video clips decode before the main frame is read (that frame is only valid synchronously).
      if (broll) await broll.prepare(times[i])
      if (signal?.aborted) throw abortError()
      const t0 = performance.now()
      stats.decodeWait += t0 - mark
      composeFrame(ctx, plan, image(), provider?.width ?? 0, provider?.height ?? 0, times[i], broll)
      const t1 = performance.now()
      stats.compose += t1 - t0
      await sink!.addFrame(canvas, i)
      mark = performance.now()
      stats.encodeWait += mark - t1
      i++
      if (i % 5 === 0 || i === total) {
        const elapsed = (performance.now() - loopStart) / 1000
        const fps = i / Math.max(0.001, elapsed)
        onProgress({ phase: 'video', progress: i / total, fps, eta: (total - i) / fps })
      }
    }
    if (provider) {
      for await (const frame of provider.frames(times)) {
        await step(() => frame.image())
        if (i >= total) break
      }
    } else {
      while (i < total) await step(() => null)
    }
    if (signal?.aborted) throw abortError()
    onProgress({ phase: 'finalize', progress: 0 })
    const buffer = await sink.finish()
    onProgress({ phase: 'finalize', progress: 1 })
    return { buffer, codecs: sink.description, decoder: provider?.kind ?? 'none', frames: i, ms: performance.now() - started, stats }
  } catch (e) {
    await sink?.cancel()
    if (signal?.aborted) throw abortError()
    throw e
  } finally {
    signal?.removeEventListener('abort', onAbort)
    provider?.dispose()
    broll?.dispose()
  }
}
