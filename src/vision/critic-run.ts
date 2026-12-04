/**
 * Runs the render critic on the open project: renders the real composed frames (reframe, AI
 * zoom, captions) around every cut at a small size, measures them, optionally asks the local
 * vision-language model about each cut, and returns review items (see ./critic.ts).
 */
import { reframeAt } from '../ai/fx'
import type { EngineProgress } from '../engine/types'
import { buildPlan } from '../export'
import { DEFAULT_EXPORT } from '../export/presets'
import { composeFrame } from '../export/render-plan'
import { drawCaptions } from '../render/captions'
import { drawVideoFrame } from '../render/frame'
import { getMedia } from '../state/media'
import { getProject, updateProject } from '../state/store'
import { describeFrame } from './client'
import { critique, cutPoints, parseVlmVerdict, type CutPair, type FrameProbe, type ReviewItem } from './critic'
import { abortError, VideoFrameReader } from './frames'
import { addRange, subtractRange } from './ranges'
import { frameSignature, histDistance, lumaDistance } from './shots'
import type { Rect } from './subjects'
import { visionStore } from './store'
import { visionOf } from './types'

export const VLM_PROMPT =
  'You are checking one frame of an edited video. Answer "yes" or "no" first, then give a short reason. Is anything wrong with this frame: is it black, blurry, badly framed, or does text cover a person\'s face?'

export interface CriticRunOptions {
  vlm?: boolean
  onProgress?: (p: EngineProgress) => void
  signal?: AbortSignal
  /** Extra probes spread through the edit (for caption-over-face), default every 4 s. */
  spreadSec?: number
  /** At most this many cuts are inspected (longest gaps first is not needed: in order). */
  maxCuts?: number
}

function lumaStats(img: ImageData): { mean: number; std: number } {
  const d = img.data
  let s = 0
  let sq = 0
  let n = 0
  for (let i = 0; i < d.length; i += 16) {
    const l = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255
    s += l
    sq += l * l
    n++
  }
  const mean = n ? s / n : 0
  return { mean, std: n ? Math.sqrt(Math.max(0, sq / n - mean * mean)) : 0 }
}

export async function runCritic(opts: CriticRunOptions = {}): Promise<ReviewItem[]> {
  const p = getProject()
  const media = getMedia()
  if (!p?.media || !media) throw new Error('No video loaded')
  const plan = buildPlan(p, { ...DEFAULT_EXPORT, resolution: 720 })
  const scale = 360 / Math.min(plan.width, plan.height)
  plan.width = Math.round(plan.width * scale)
  plan.height = Math.round(plan.height * scale)
  const W = plan.width
  const H = plan.height
  const cuts = cutPoints(plan.kept).slice(0, opts.maxCuts ?? 80)
  const report = (stage: string, progress: number) => opts.onProgress?.({ stage, progress })

  // Probe times: the last frame before and the first frames after each join, plus a spread.
  const probeTimes = new Set<number>()
  for (const c of cuts) {
    probeTimes.add(Math.max(0, c.before - 0.04))
    probeTimes.add(c.after + 0.02)
    probeTimes.add(c.after + 0.5)
  }
  const spread = opts.spreadSec ?? 4
  for (const r of plan.kept) for (let t = r.start + 0.5; t < r.end; t += spread) probeTimes.add(t)
  const times = [...probeTimes].sort((a, b) => a - b).slice(0, 160)

  const reader = await new VideoFrameReader(media.blob, 360).open()
  const video = document.createElement('canvas')
  video.width = W
  video.height = H
  const vctx = video.getContext('2d', { willReadFrequently: true })
  const cap = document.createElement('canvas')
  cap.width = W
  cap.height = H
  const cctx = cap.getContext('2d')
  if (!vctx || !cctx) throw new Error('Canvas 2D unavailable')

  const detector = await import('../reframe/detector')
  // Without the face model the caption-over-face check is skipped.
  const det = await detector.loadFaceDetector().catch(() => null)

  const probes: FrameProbe[] = []
  const sigAt = new Map<number, ReturnType<typeof frameSignature>>()
  const srcW = p.media.width
  const srcH = p.media.height
  try {
    for (let i = 0; i < times.length; i++) {
      if (opts.signal?.aborted) throw abortError()
      const t = times[i]
      await reader.frameAt(t)
      const r = reframeAt(plan.reframe, plan.fx, t, srcW, srcH, W, H)
      drawVideoFrame(vctx, reader.element, srcW, srcH, W, H, r)
      const img = vctx.getImageData(0, 0, W, H)
      const { mean, std } = lumaStats(img)
      sigAt.set(t, frameSignature(t, img.data, W, H))
      const faces: Rect[] = det
        ? detector.detectFaces(det, video, W, H).map((f) => {
            const h = f.size * H
            const w = h * 0.8
            return { x: f.x * W - w / 2, y: f.y * H - h / 2, w, h }
          })
        : []
      cctx.clearRect(0, 0, W, H)
      const b = plan.captions
        ? drawCaptions(cctx, { pages: plan.pages, time: t, style: plan.style, brand: plan.brand, meta: plan.meta, width: W, height: H, language: plan.language })
        : null
      probes.push({ t, mean, std, faces, caption: b ? { x: b.x, y: b.y, w: b.w, h: b.h } : null })
      report('critic', ((i + 1) / times.length) * (opts.vlm ? 0.5 : 1))
    }

    const pairs: CutPair[] = []
    for (const c of cuts) {
      const a = sigAt.get(Math.max(0, c.before - 0.04))
      const b = sigAt.get(c.after + 0.02)
      if (a && b) pairs.push({ cut: c, hist: histDistance(a, b), luma: lumaDistance(a, b) })
    }

    const vlm: { cut: number; flagged: boolean; note: string }[] = []
    if (opts.vlm) {
      const { device } = visionStore.get()
      const full = document.createElement('canvas')
      full.width = W
      full.height = H
      const fctx = full.getContext('2d', { willReadFrequently: true })
      if (!fctx) throw new Error('Canvas 2D unavailable')
      const vlmCuts = cuts.slice(0, 12)
      for (let i = 0; i < vlmCuts.length; i++) {
        if (opts.signal?.aborted) throw abortError()
        const c = vlmCuts[i]
        await reader.frameAt(c.after + 0.02)
        composeFrame(fctx, plan, reader.element, srcW, srcH, c.after + 0.02)
        const img = fctx.getImageData(0, 0, W, H)
        const text = await describeFrame({ width: W, height: H, data: new Uint8ClampedArray(img.data) }, VLM_PROMPT, {
          device,
          signal: opts.signal,
          onProgress: (pp) => (pp.stage === 'download' ? report('download', pp.progress) : undefined),
        })
        vlm.push({ cut: c.index, ...parseVlmVerdict(text) })
        report('critic', 0.5 + ((i + 1) / vlmCuts.length) * 0.5)
      }
    }

    return critique({ kept: plan.kept, words: p.words.filter((w) => !w.cut), probes, pairs, blacks: visionOf(p).blacks, vlm })
  } finally {
    reader.close()
  }
}

/** Apply a review item's one-click fix. Returns false when the item has none. */
export function applyReviewFix(item: ReviewItem): boolean {
  const fix = item.fix
  if (!fix) return false
  const pad = 0.04
  if (fix.action === 'keep') {
    const range = { start: Math.max(0, fix.range.start - pad), end: fix.range.end + pad }
    updateProject((p) => ({ ...p, autoCuts: subtractRange(p.autoCuts, range) }))
  } else {
    updateProject((p) => ({ ...p, autoCuts: addRange(p.autoCuts, fix.range) }))
  }
  return true
}
