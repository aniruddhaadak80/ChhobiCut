import { remapTranscript, toASS, toJSON, toSRT, toVTT, type CaptionPage, type Transcript } from '../engine'
import { getPreset } from '../captions/presets'
import { hasOverlays, resolveOverlays } from '../captions/overlays'
import { FALLBACK_FAMILIES, fontString } from '../render/font-stack'
import { outputSize } from '../render/frame'
import type { Project } from '../state/project'
import { captionWords, keptRanges, removedRanges } from '../timeline/edit'
import { buildEditedPages } from '../textedit/pages'
import { collectFontSpecs } from './fonts'
import { runPipeline, type PipelineJob, type PipelineResult } from './pipeline'
import { clampQuality, GIF_FPS, gifShortSide, videoBitrate, type ExportOptions } from './presets'
import type { ExportWorkerRequest, ExportWorkerResponse } from './protocol'
import { spliceAudio, type RenderPlan } from './render-plan'
import { decodeAudioFull } from './sources'
import { abortError, EXTENSION, MIME, type EncoderId, type ExportFormat, type ExportProgressFn } from './types'
import { pickVideoCodec } from './webcodecs'
import { buildFxPlan, fxOf } from '../ai/fx'
import { isSpaced } from '../ai/translate'
import { withSfx } from '../sfx/apply'
import { denoisedSource, finishMix, mediaKey } from '../audio/apply'
import { audioOf } from '../audio/settings'
import { keptDuration } from '../engine/cutlist'
import { applyCensorAudio, audioEffect, censoredIds, censorOf, censorRanges, maskCaptionWords } from '../censor'
import { resolveBroll, type Broll } from '../broll/types'
import { assetBlobsFor } from '../broll/assets'
import { usesNle } from '../nle/project'
import { buildMotionPlan, motionFamilies } from '../motion/render'
import { motionOf } from '../motion/types'
import { attachProvenance } from '../trust/project-manifest'
import type { ProvenanceManifest } from '../trust/provenance'
import { DEFAULT_BADGE_TEXT } from '../trust/badge'

export type { ExportProgress, ExportProgressFn, ExportFormat, EncoderId } from './types'
export { DEFAULT_EXPORT, DEFAULT_QUALITY, EXPORT_PRESETS, applyPreset, type ExportOptions, type ExportPreset, type ExportPresetId } from './presets'

/** Caption words of the edit, with censored words masked when the censor asks for asterisks. */
export function censoredCaptionWords(p: Pick<Project, 'words' | 'censor'>, removed: Parameters<typeof captionWords>[1]) {
  const cs = censorOf(p)
  return maskCaptionWords(captionWords(p.words, removed), censoredIds(p.words, cs), cs.mode)
}

/** B-roll clips that have media (placeholders are editor-only and never exported). */
export function planBroll(p: Pick<Project, 'broll'>): Broll | undefined {
  const b = resolveBroll(p.broll)
  const clips = b.clips.filter((c) => c.assetId && b.assets.some((a) => a.id === c.assetId))
  if (!clips.length) return undefined
  const used = new Set(clips.map((c) => c.assetId))
  return { assets: b.assets.filter((a) => used.has(a.id)), clips }
}

/** Derived edit data for a project (shared by preview and export). */
export function deriveEdit(p: Project) {
  const duration = p.media?.duration ?? 0
  const removed = removedRanges(p.words, p.autoCuts)
  const kept = keptRanges(removed, duration)
  const style = getPreset(p.styleId)
  const words = censoredCaptionWords(p, removed)
  const pages = buildEditedPages(words, style, p.language ?? undefined)
  const fx = buildFxPlan({ fx: fxOf(p), words, meta: p.meta, styleEmphasis: style.emphasis, spaced: isSpaced(p.language) })
  return { removed, kept, style, pages, fx }
}

export function buildPlan(p: Project, opts: ExportOptions): RenderPlan {
  if (!p.media) throw new Error('No video loaded')
  const { kept, style, pages, fx } = deriveEdit(p)
  const format = opts.format ?? 'mp4'
  const aspect = opts.aspect ?? p.reframe.aspect
  const short = format === 'gif' ? gifShortSide(opts.quality) : opts.resolution
  const planKept = kept.length ? kept : [{ start: 0, end: p.media.duration }]
  const motion = buildMotionPlan(motionOf(p), planKept)
  const { width, height } = outputSize(aspect, p.media.width, p.media.height, short)
  return {
    width,
    height,
    fps: format === 'gif' ? GIF_FPS : opts.fps,
    kept: planKept,
    pages,
    style,
    brand: p.brand,
    meta: p.meta,
    reframe: { ...p.reframe, aspect },
    language: p.language ?? undefined,
    captions: format === 'webm-overlay' ? true : opts.captions,
    transparent: format === 'webm-overlay',
    subtitles: p.subtitles,
    overlays: hasOverlays(p.overlays) ? resolveOverlays(p.overlays) : undefined,
    fx: format === 'webm-overlay' ? undefined : fx,
    broll: format === 'webm-overlay' ? undefined : planBroll(p),
    // A transparent overlay keeps the motion graphics but has no video to grade.
    motion: motion && format === 'webm-overlay' ? (motion.items.length ? { ...motion, grade: null, look: null, cuts: [] } : undefined) : motion,
    badge: opts.aiBadge ? { text: opts.aiBadgeText || DEFAULT_BADGE_TEXT } : undefined,
  }
}

/** Which encoder `auto` will use in this browser. */
export async function detectEncoder(width = 1080, height = 1920, fps = 30, format: ExportFormat = 'mp4'): Promise<EncoderId> {
  if (format === 'gif') return 'webcodecs'
  const overlay = format === 'webm-overlay'
  const ok = await pickVideoCodec(width, height, fps, { container: overlay ? 'webm' : 'mp4', alpha: overlay, bitrate: videoBitrate(width, height, fps) })
  return ok ? 'webcodecs' : 'ffmpeg'
}

export interface ExportResult {
  blob: Blob
  encoder: EncoderId
  format: ExportFormat
  mime: string
  /** File extension without the dot. */
  extension: string
  /** Codec summary, e.g. "avc + opus". */
  codecs: string
  /** How source frames were read. */
  decoder: PipelineResult['decoder']
  /** Rendered in the export worker (true) or on the main thread. */
  worker: boolean
  stats: PipelineResult['stats']
  /** Content Credentials: the manifest (also embedded in MP4 files when `embedded`). */
  provenance?: { manifest: ProvenanceManifest; embedded: boolean }
}

function workerSupported(): boolean {
  return typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined'
}

class WorkerExportError extends Error {
  constructor(
    message: string,
    readonly setup: boolean,
    name = 'Error',
  ) {
    super(message)
    this.name = name
  }
}

function runInWorker(req: ExportWorkerRequest, onProgress: ExportProgressFn, signal?: AbortSignal): Promise<PipelineResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module', name: 'chhobicut-export' })
    const finish = () => {
      signal?.removeEventListener('abort', onAbort)
      worker.terminate()
    }
    const onAbort = () => {
      finish()
      reject(abortError())
    }
    if (signal?.aborted) return onAbort()
    signal?.addEventListener('abort', onAbort)
    worker.onmessage = (e: MessageEvent<ExportWorkerResponse>) => {
      const msg = e.data
      if (msg.type === 'progress') onProgress(msg.progress)
      else if (msg.type === 'done') {
        finish()
        resolve(msg.result)
      } else {
        finish()
        reject(new WorkerExportError(msg.message, msg.setup, msg.name))
      }
    }
    worker.onerror = (e) => {
      e.preventDefault()
      finish()
      reject(new WorkerExportError(e.message || 'Export worker failed to start', true))
    }
    worker.postMessage(req)
  })
}

/**
 * Audio of the transcript edit in edited time: noise removal, censor, splice, SFX, the ducked
 * music bed and loudness normalisation. Null when the video has no audio.
 */
export async function mainEditAudio(p: Project, media: Blob, plan: RenderPlan, onProgress: ExportProgressFn, signal?: AbortSignal): Promise<PipelineJob['audio']> {
  let audio: PipelineJob['audio'] = null
  onProgress({ phase: 'audio', progress: 0 })
  const full = await decodeAudioFull(media)
  if (full && full.channels.length) {
    // Voice chain on the source timeline: noise removal first (shared with the preview's cached
    // pass), then the censor bleep / mute on the cleaned voice (so RNNoise never eats the bleep),
    // then splice the edit. SFX, the ducked music bed and loudness normalisation follow below.
    const src = await denoisedSource(full, audioOf(p), mediaKey(media), (x) => onProgress({ phase: 'audio', progress: x * 0.9 }), signal)
    const cs = censorOf(p)
    const censored = applyCensorAudio(src.channels, src.sampleRate, censorRanges(p.words, censoredIds(p.words, cs), cs.mode), audioEffect(cs.mode))
    audio = { channels: spliceAudio(censored, src.sampleRate, plan.kept), sampleRate: src.sampleRate }
  }
  audio = await withSfx(audio, p, plan)
  audio = await finishMix(audio, p, plan.kept, keptDuration(plan.kept))
  onProgress({ phase: 'audio', progress: 1 })
  if (signal?.aborted) throw abortError()
  return audio
}

export async function exportVideo(p: Project, media: Blob, opts: ExportOptions, onProgress: ExportProgressFn, signal?: AbortSignal): Promise<ExportResult> {
  // Multi-track timelines render through the NLE compositor (same code as the multi-track preview).
  if (p.timeline && usesNle(p)) {
    const { exportSequence } = await import('../nle/export')
    return exportSequence(p, media, opts, onProgress, signal)
  }
  onProgress({ phase: 'prepare', progress: 0 })
  const format = opts.format ?? 'mp4'
  const quality = clampQuality(opts.quality)
  const plan = buildPlan(p, opts)

  let encoder: EncoderId = opts.engine === 'ffmpeg' ? 'ffmpeg' : 'webcodecs'
  if (format === 'gif') encoder = 'webcodecs'
  else if (opts.engine === 'auto') encoder = await detectEncoder(plan.width, plan.height, plan.fps, format)

  const audio = format === 'mp4' ? await mainEditAudio(p, media, plan, onProgress, signal) : null
  if (signal?.aborted) throw abortError()

  const assets = plan.broll ? assetBlobsFor(plan.broll.assets.map((a) => a.id)) : undefined
  const job: PipelineJob = { plan, format, quality, encoder, allowHardware: true, audio, assets }
  let result: PipelineResult | null = null
  let inWorker = false

  // ffmpeg.wasm spawns its own worker, so its frame loop stays on the main thread.
  if (encoder === 'webcodecs' && opts.worker !== false && workerSupported()) {
    const families = [...(plan.captions ? [plan.brand.fontFamily ?? plan.style.font.family] : []), ...motionFamilies(plan.motion)]
    const fonts = families.length ? collectFontSpecs([...new Set([...families, ...FALLBACK_FAMILIES])]) : []
    try {
      result = await runInWorker({ job, media, fonts }, onProgress, signal)
      inWorker = true
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e
      // One retry on the main thread; after a mid-render failure also rule out the hardware encoder.
      console.warn('[export] worker export failed, retrying on the main thread:', (e as Error).message)
      if (!(e instanceof WorkerExportError && e.setup)) job.allowHardware = false
    }
  }
  if (!result) {
    if (plan.captions && typeof document !== 'undefined' && document.fonts) {
      const family = plan.brand.fontFamily ?? plan.style.font.family
      await document.fonts.load(fontString(family, plan.style.font.weight, 48, plan.style.font.italic)).catch(() => undefined)
    }
    if (typeof document !== 'undefined' && document.fonts)
      for (const it of plan.motion?.items ?? []) await document.fonts.load(fontString(it.font.family, it.font.weight, 48, it.font.italic)).catch(() => undefined)
    result = await runPipeline(job, media, onProgress, signal)
  }
  let bytes: Uint8Array<ArrayBuffer> = new Uint8Array(result.buffer)
  let provenance: ExportResult['provenance']
  if (opts.provenance !== false) {
    try {
      const out = await attachProvenance(p, bytes, { title: `${p.name}.${EXTENSION[format]}`, format: MIME[format], badge: !!plan.badge })
      bytes = out.bytes as Uint8Array<ArrayBuffer>
      provenance = { manifest: out.manifest, embedded: out.embedded }
    } catch (e) {
      // Never fail an export over its credentials (e.g. no Web Crypto on plain http).
      console.warn('[export] provenance skipped:', (e as Error).message)
    }
  }
  return {
    provenance,
    blob: new Blob([bytes], { type: MIME[format] }),
    encoder,
    format,
    mime: MIME[format],
    extension: EXTENSION[format],
    codecs: result.codecs,
    decoder: result.decoder,
    worker: inWorker,
    stats: result.stats,
  }
}

// ── subtitle files ─────────────────────────────────────────────────────

/** Transcript of the edit (cut words removed, times shifted to the edited timeline). */
export function editedTranscript(p: Project): { transcript: Transcript; pages: CaptionPage[] } {
  const { kept, removed, style } = deriveEdit(p)
  const duration = p.media?.duration ?? Math.max(0, ...p.words.map((w) => w.end))
  const base: Transcript = {
    language: p.language ?? 'en',
    words: censoredCaptionWords(p, removed).map(({ id, text, start, end, confidence, isFiller, brk }) => ({ id, text, start, end, confidence, isFiller, ...(brk ? { brk } : {}) })),
    durationSec: duration,
  }
  const transcript = kept.length ? remapTranscript(base, kept) : base
  return { transcript, pages: buildEditedPages(transcript.words, style, transcript.language) }
}

export type SubtitleFormat = 'srt' | 'vtt' | 'ass' | 'json'

export function exportSubtitles(p: Project, format: SubtitleFormat): { text: string; mime: string } {
  const { transcript, pages } = editedTranscript(p)
  const style = getPreset(p.styleId)
  switch (format) {
    case 'srt':
      return { text: toSRT(pages), mime: 'application/x-subrip' }
    case 'vtt':
      return { text: toVTT(pages, { wordTimestamps: true }), mime: 'text/vtt' }
    case 'json':
      return { text: toJSON(transcript, pages), mime: 'application/json' }
    case 'ass': {
      const size = p.media ? outputSize(p.reframe.aspect, p.media.width, p.media.height, 1080) : { width: 1080, height: 1920 }
      const fontSize = Math.round(style.font.size * Math.min(size.width, size.height) * p.brand.scale)
      return {
        text: toASS(pages, {
          playResX: size.width,
          playResY: size.height,
          fontName: (p.brand.fontFamily ?? style.font.family).replace(/ Variable$/, ''),
          fontSize,
          highlightColor: toHex(p.brand.activeColor ?? style.colors.active),
          baseColor: toHex(p.brand.textColor ?? style.colors.text),
          outlineColor: toHex(style.colors.stroke ?? '#000000'),
          outline: Math.round((style.colors.strokeWidth ?? 0.05) * fontSize),
          uppercase: style.font.uppercase,
          marginV: Math.round((1 - p.brand.positionY) * size.height),
          karaoke: style.animation.word === 'sweep' ? 'kf' : 'k',
          title: p.name,
        }),
        mime: 'text/x-ssa',
      }
    }
  }
}

/** Best-effort conversion of CSS colours used by presets to #RRGGBB. */
function toHex(c: string): string {
  if (/^#[0-9a-f]{6}$/i.test(c)) return c
  const m = c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i)
  if (m) return `#${[m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('')}`
  return '#FFFFFF'
}
