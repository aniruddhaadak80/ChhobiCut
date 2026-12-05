import type { CaptionPage, TimeRange } from '../engine/types'
import { editedToSourceTime, keptDuration, sourceToEditedTime } from '../engine/cutlist'
import type { BrandKit, CaptionStyle, WordMeta } from '../captions/types'
import { drawCaptions } from '../render/captions'
import { drawOverlays } from '../render/overlays'
import type { Overlays } from '../captions/overlays'
import { drawVideoFrame, type Reframe } from '../render/frame'
import { drawSubline } from '../ai/subline'
import type { SubCue } from '../ai/translate'
import { reframeAt, type FxPlan } from '../ai/fx'
import { drawBroll, type BrollFrameSource } from '../broll/render'
import type { Broll } from '../broll/types'
import { drawMotionBase, drawMotionGraphics, type MotionPlan } from '../motion/render'
import { drawAiBadge, type AiBadge } from '../trust/badge'

/** Everything needed to render the final video, independent of the UI. */
export interface RenderPlan {
  width: number
  height: number
  fps: number
  /** Source ranges to keep, in order. */
  kept: TimeRange[]
  pages: CaptionPage[]
  style: CaptionStyle
  brand: BrandKit
  meta: Record<string, WordMeta>
  reframe: Reframe
  language?: string
  /** Burn captions in (false = clean reframed/trimmed video). */
  captions: boolean
  /** Bilingual second line (AI translation), drawn under the captions. */
  subtitles?: SubCue[]
  /** Captions only, on a transparent background (overlay export). */
  transparent?: boolean
  /** Stickers, progress bar and title card, drawn over the captions. */
  overlays?: Overlays
  /** AI motion: auto-zoom punch-ins and the face-tracking crop path. */
  fx?: FxPlan
  /** B-roll clips with media (placeholders are dropped), drawn over the video under the captions. */
  broll?: Broll
  /** Colour grade, cut transitions, finishing look and motion-graphics templates. */
  motion?: MotionPlan
  /** Visible AI disclosure badge, drawn last (Content Credentials). */
  badge?: AiBadge
}

export function planDuration(plan: RenderPlan): number {
  return keptDuration(plan.kept)
}

export function frameCount(plan: RenderPlan): number {
  return Math.max(1, Math.round(planDuration(plan) * plan.fps))
}

/** Source time shown at output frame `i`. */
export function sourceTimeForFrame(plan: RenderPlan, i: number): number {
  return editedToSourceTime(i / plan.fps, plan.kept)
}

/** Source time of every output frame, in order (monotonic within each kept range). */
export function frameTimes(plan: RenderPlan): number[] {
  const n = frameCount(plan)
  const out = new Array<number>(n)
  for (let i = 0; i < n; i++) out[i] = sourceTimeForFrame(plan, i)
  return out
}

/** Render one composed frame (video + captions). */
export function composeFrame(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  plan: RenderPlan,
  video: CanvasImageSource | null,
  srcW: number,
  srcH: number,
  sourceTime: number,
  broll?: BrollFrameSource | null,
): void {
  if (plan.transparent) ctx.clearRect(0, 0, plan.width, plan.height)
  else {
    drawMainVideo(ctx, plan, video, srcW, srcH, sourceTime, broll)
    if (plan.motion) drawMotionBase(ctx, plan.motion, editedTime(plan, sourceTime), plan.width, plan.height, plan.fps)
  }
  if (plan.captions) {
    const total = planDuration(plan)
    const edited = sourceToEditedTime(sourceTime, plan.kept) ?? 0
    drawCaptionLayers(ctx, plan, sourceTime, total > 0 ? edited / total : 0)
  }
}

/** The reframed main video (AI motion applied) with its B-roll, filling the plan's frame. */
export function drawMainVideo(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  plan: RenderPlan,
  video: CanvasImageSource | null,
  srcW: number,
  srcH: number,
  sourceTime: number,
  broll?: BrollFrameSource | null,
): void {
  const reframe = reframeAt(plan.reframe, plan.fx, sourceTime, srcW, srcH, plan.width, plan.height)
  drawVideoFrame(ctx, video, srcW, srcH, plan.width, plan.height, reframe)
  if (plan.broll?.clips.length && broll)
    drawBroll(ctx, { broll: plan.broll, frames: broll, time: sourceTime, kept: plan.kept, width: plan.width, height: plan.height, video, srcW, srcH, reframe })
}

/** Captions, the bilingual line and overlays at a main-video source time (`progress` drives the progress bar). */
export function drawCaptionLayers(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  plan: RenderPlan,
  sourceTime: number | null,
  progress: number,
): void {
  if (sourceTime !== null) {
    drawCaptions(ctx, {
      pages: plan.pages,
      time: sourceTime,
      style: plan.style,
      brand: plan.brand,
      meta: plan.meta,
      width: plan.width,
      height: plan.height,
      language: plan.language,
    })
    if (plan.subtitles?.length)
      drawSubline(ctx, { cues: plan.subtitles, time: sourceTime, style: plan.style, brand: plan.brand, width: plan.width, height: plan.height })
  }
  if (plan.overlays) {
    drawOverlays(ctx, {
      overlays: plan.overlays,
      time: sourceTime ?? -1,
      progress,
      style: plan.style,
      brand: plan.brand,
      width: plan.width,
      height: plan.height,
    })
  }
  if (plan.motion) drawMotionGraphics(ctx, plan.motion, editedTime(plan, sourceTime ?? 0), plan.width, plan.height)
  if (plan.badge) drawAiBadge(ctx, plan.width, plan.height, plan.badge)
}

function editedTime(plan: RenderPlan, sourceTime: number): number {
  return sourceToEditedTime(sourceTime, plan.kept) ?? 0
}

/**
 * Concatenate the kept ranges of each channel, with 4 ms fades at every join to avoid clicks.
 */
export function spliceAudio(channels: Float32Array[], sampleRate: number, kept: readonly TimeRange[]): Float32Array[] {
  const fade = Math.round(sampleRate * 0.004)
  return channels.map((ch) => {
    const total = kept.reduce((s, r) => s + Math.max(0, Math.round(r.end * sampleRate) - Math.round(r.start * sampleRate)), 0)
    const out = new Float32Array(total)
    let o = 0
    for (const r of kept) {
      const a = Math.max(0, Math.round(r.start * sampleRate))
      const b = Math.min(ch.length, Math.round(r.end * sampleRate))
      if (b <= a) continue
      out.set(ch.subarray(a, b), o)
      const len = b - a
      for (let i = 0; i < Math.min(fade, len); i++) {
        const g = i / fade
        out[o + i] *= g
        out[o + len - 1 - i] *= g
      }
      o += len
    }
    return o === out.length ? out : out.subarray(0, o)
  })
}
