/**
 * Export of a multi-track sequence. Same evaluator (src/nle/evaluate) and compositor
 * (src/nle/compose) as the multi-track preview, plus the captions renderer for the main edit,
 * so what you see is what you export.
 */
import { createDecodedReader, createElementReader, createExportBroll, type ClipReader, type ExportBroll } from '../broll/export-frames'
import { getAssetBlob } from '../broll/assets'
import { decodeStill, disposeStill, stillFrameAt, type DecodedStill } from '../broll/stills'
import { editedToSourceTime } from '../engine/cutlist'
import { buildPlan, detectEncoder, mainEditAudio, type ExportResult } from '../export/index'
import { createSink, makeCanvas, PipelineSetupError, type PipelineJob } from '../export/pipeline'
import { clampQuality, type ExportOptions } from '../export/presets'
import { drawCaptionLayers, drawMainVideo, type RenderPlan } from '../export/render-plan'
import { decodeAudioFull } from '../export/sources'
import { abortError, EXTENSION, MIME, type EncoderId, type ExportProgressFn } from '../export/types'
import type { FrameSink } from '../export/webcodecs'
import type { Project } from '../state/project'
import { mixSequenceAudio, type Pcm } from './audio-mix'
import { composeSequence, type Ctx2D, type FrameImage, type LayerPainter } from './compose'
import { evaluateVisual, layersOf, topMainLayer, type LayerState, type VisualItem } from './evaluate'
import { clipEnd, sequenceDuration, type NleEnv } from './model'
import { activeSequence, envOf, timelineOf } from './project'
import type { MediaRef, Sequence } from './schema'

export interface NlePlan {
  plan: RenderPlan
  seq: Sequence
  media: MediaRef[]
  env: NleEnv
  duration: number
}

/** Render plan for the active sequence: its own frame shape and fps, the project's captions. */
export function buildNlePlan(p: Project, opts: ExportOptions): NlePlan {
  const seq = activeSequence(p)
  const env = envOf(p)
  const aspect = seq.aspect ?? opts.aspect ?? p.reframe.aspect
  const plan = buildPlan(p, { ...opts, aspect })
  if (seq.fps && (opts.format ?? 'mp4') !== 'gif') plan.fps = seq.fps
  return { plan, seq, media: timelineOf(p).media, env, duration: sequenceDuration(seq, env) }
}

/** Decoded frames for every layer, read sequentially (one decoder per clip). */
class ExportSources implements LayerPainter {
  private readers = new Map<string, ClipReader | null>()
  private stills = new Map<string, DecodedStill | null>()
  constructor(
    private nle: NlePlan,
    private mainBlob: Blob,
    private broll: ExportBroll | null,
    private blobFor: (id: string) => Blob | undefined,
  ) {}

  private async reader(clipId: string, blob: Blob | undefined): Promise<ClipReader | null> {
    if (this.readers.has(clipId)) return this.readers.get(clipId) ?? null
    let r: ClipReader | null = null
    if (blob) {
      r = await createDecodedReader(blob)
      if (!r && typeof document !== 'undefined') r = await createElementReader(blob).catch(() => null)
    }
    this.readers.set(clipId, r)
    return r
  }

  async prepare(items: readonly VisualItem[], t: number): Promise<void> {
    const live = new Set<string>()
    for (const l of layersOf(items)) {
      const src = l.clip.source
      live.add(l.clip.id)
      if (src.type === 'main') {
        const r = await this.reader(l.clip.id, this.mainBlob)
        const st = this.mainSource(l)
        await r?.seek(st)
        await this.broll?.prepare(st)
      } else if (src.type === 'media') {
        const m = this.nle.media.find((x) => x.id === src.mediaId)
        if (!m) continue
        if (m.kind === 'video') await (await this.reader(l.clip.id, this.blobFor(m.id)))?.seek(l.source)
        else if (m.kind === 'image' && !this.stills.has(m.id)) {
          const blob = this.blobFor(m.id)
          this.stills.set(m.id, blob ? await decodeStill(blob, m.mime === 'image/gif' ? 'gif' : 'image').catch(() => null) : null)
        }
      }
    }
    // Free decoders of clips that are over.
    for (const [id, r] of this.readers) {
      if (live.has(id)) continue
      const clip = this.nle.seq.tracks.flatMap((tr) => tr.clips).find((c) => c.id === id)
      if (!clip || clipEnd(clip, this.nle.env) < t) {
        r?.dispose()
        this.readers.delete(id)
      }
    }
  }

  mainSource(l: LayerState): number {
    return editedToSourceTime(l.source, this.nle.plan.kept)
  }

  main(ctx: Ctx2D, l: LayerState): void {
    const f = this.readers.get(l.clip.id)?.current() ?? null
    drawMainVideo(ctx, this.nle.plan, f?.image ?? null, f?.width ?? 0, f?.height ?? 0, this.mainSource(l), this.broll)
  }

  media(l: LayerState): FrameImage | null {
    const src = l.clip.source
    if (src.type !== 'media') return null
    const m = this.nle.media.find((x) => x.id === src.mediaId)
    if (!m) return null
    if (m.kind === 'image') {
      const s = this.stills.get(m.id)
      return s ? { image: stillFrameAt(s, Math.max(0, l.local)), width: s.width, height: s.height } : null
    }
    return this.readers.get(l.clip.id)?.current() ?? null
  }

  dispose(): void {
    this.readers.forEach((r) => r?.dispose())
    this.stills.forEach((s) => s && disposeStill(s))
    this.broll?.dispose()
  }
}

/** Mixed sequence audio: the main edit's processed mix for `main` clips, decoded files for media clips. */
export async function sequenceAudio(p: Project, nle: NlePlan, mainBlob: Blob, onProgress: ExportProgressFn, signal?: AbortSignal): Promise<Pcm | null> {
  const clips = nle.seq.tracks.filter((t) => t.kind === 'audio').flatMap((t) => t.clips)
  if (!clips.length) return null
  const sources = new Map<string, Pcm | null>()
  if (clips.some((c) => c.source.type === 'main')) sources.set('main', await mainEditAudio(p, mainBlob, nle.plan, onProgress, signal))
  for (const c of clips) {
    if (c.source.type !== 'media' || sources.has(c.source.mediaId)) continue
    const blob = getAssetBlob(c.source.mediaId)
    sources.set(c.source.mediaId, blob ? await decodeAudioFull(blob).catch(() => null) : null)
    if (signal?.aborted) throw abortError()
  }
  const rate = sources.get('main')?.sampleRate ?? 48000
  if (![...sources.values()].some((s) => s && s.channels.length)) return null
  return mixSequenceAudio(nle.seq, nle.media, nle.env, nle.duration, (k) => sources.get(k) ?? null, rate, 2)
}

/** Export the active sequence (MP4, GIF, or transparent WebM of the text tracks and captions). */
export async function exportSequence(p: Project, mainBlob: Blob, opts: ExportOptions, onProgress: ExportProgressFn, signal?: AbortSignal): Promise<ExportResult> {
  onProgress({ phase: 'prepare', progress: 0 })
  const format = opts.format ?? 'mp4'
  const quality = clampQuality(opts.quality)
  const nle = buildNlePlan(p, opts)
  const { plan } = nle
  if (!(nle.duration > 0)) throw new Error('The sequence is empty')
  let encoder: EncoderId = opts.engine === 'ffmpeg' ? 'ffmpeg' : 'webcodecs'
  if (format === 'gif') encoder = 'webcodecs'
  else if (opts.engine === 'auto') encoder = await detectEncoder(plan.width, plan.height, plan.fps, format)
  const audio = format === 'mp4' ? await sequenceAudio(p, nle, mainBlob, onProgress, signal) : null
  if (signal?.aborted) throw abortError()

  const transparent = format === 'webm-overlay'
  const canvas = makeCanvas(plan.width, plan.height)
  const ctx = canvas.getContext('2d', { alpha: transparent, willReadFrequently: format === 'gif' }) as Ctx2D | null
  if (!ctx) throw new PipelineSetupError('Canvas 2D unavailable')
  if (plan.captions && typeof document !== 'undefined' && document.fonts) {
    const { fontString } = await import('../render/font-stack')
    await document.fonts.load(fontString(plan.brand.fontFamily ?? plan.style.font.family, plan.style.font.weight, 48, plan.style.font.italic)).catch(() => undefined)
  }
  const job: PipelineJob = { plan, format, quality, encoder, allowHardware: true, audio }
  let sink: FrameSink | null = null
  const broll = transparent ? null : await createExportBroll(plan.broll, plan.kept, plan.broll ? Object.fromEntries(plan.broll.assets.map((a) => [a.id, getAssetBlob(a.id)]).filter((e): e is [string, Blob] => !!e[1])) : undefined)
  const sources = new ExportSources(nle, mainBlob, broll, getAssetBlob)
  const onAbort = () => void sink?.cancel()
  signal?.addEventListener('abort', onAbort)
  try {
    sink = await createSink(job, ctx, onProgress)
    const total = Math.max(1, Math.round(nle.duration * plan.fps))
    const stats = { decodeWait: 0, compose: 0, encodeWait: 0 }
    const loopStart = performance.now()
    for (let i = 0; i < total; i++) {
      if (signal?.aborted) throw abortError()
      const t = i / plan.fps
      let items = evaluateVisual(nle.seq, t, nle.media, nle.env)
      if (transparent) items = items.filter((it) => it.track.kind === 'text')
      const t0 = performance.now()
      await sources.prepare(items, t)
      const t1 = performance.now()
      stats.decodeWait += t1 - t0
      if (transparent) ctx.clearRect(0, 0, plan.width, plan.height)
      composeSequence(ctx, { width: plan.width, height: plan.height, background: transparent ? 'rgba(0,0,0,0)' : nle.seq.background, items, painter: sources })
      if (plan.captions) {
        const main = topMainLayer(evaluateVisual(nle.seq, t, nle.media, nle.env))
        drawCaptionLayers(ctx, plan, main ? sources.mainSource(main) : null, t / nle.duration)
      }
      const t2 = performance.now()
      stats.compose += t2 - t1
      await sink.addFrame(canvas, i)
      stats.encodeWait += performance.now() - t2
      if ((i + 1) % 5 === 0 || i + 1 === total) {
        const elapsed = (performance.now() - loopStart) / 1000
        const fps = (i + 1) / Math.max(0.001, elapsed)
        onProgress({ phase: 'video', progress: (i + 1) / total, fps, eta: (total - i - 1) / fps })
      }
    }
    onProgress({ phase: 'finalize', progress: 0 })
    const buffer = await sink.finish()
    onProgress({ phase: 'finalize', progress: 1 })
    return {
      blob: new Blob([buffer], { type: MIME[format] }),
      encoder,
      format,
      mime: MIME[format],
      extension: EXTENSION[format],
      codecs: sink.description,
      decoder: 'webcodecs',
      worker: false,
      stats,
    }
  } catch (e) {
    await sink?.cancel()
    if (signal?.aborted) throw abortError()
    throw e
  } finally {
    signal?.removeEventListener('abort', onAbort)
    sources.dispose()
  }
}
