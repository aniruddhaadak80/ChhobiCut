/**
 * The motion layer of a frame, shared by the preview, the export pipeline and the CLI:
 *   video → B-roll → [grade → cut transition → look] → captions → overlays → [motion graphics]
 */
import type { TimeRange } from '../engine/types'
import { applyGrade } from './apply-grade'
import { cutPoints, drawLook, drawTransition, transitionPhase } from './look'
import { drawMotionItems } from './templates'
import { gradeIsIdentity, lookIsEmpty, type Grade, type Look, type MotionItem, type MotionSettings } from './types'

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/** Structured-clonable motion data for one render (posted to the export worker as is). */
export interface MotionPlan {
  items: MotionItem[]
  grade: Grade | null
  look: Look | null
  /** Edited-timeline times of the cuts (for transitions). */
  cuts: number[]
}

export function buildMotionPlan(m: MotionSettings | null | undefined, kept: readonly TimeRange[]): MotionPlan | undefined {
  if (!m) return undefined
  const grade = gradeIsIdentity(m.grade) ? null : m.grade
  const look = lookIsEmpty(m.look) ? null : m.look
  if (!m.items.length && !grade && !look) return undefined
  return { items: m.items, grade, look, cuts: look && look.transition.kind !== 'none' ? cutPoints(kept) : [] }
}

/** Grade, cut transition and finishing look: drawn over the video, under the captions. */
export function drawMotionBase(ctx: Ctx, plan: MotionPlan, edited: number, W: number, H: number, fps = 30): void {
  if (plan.grade) applyGrade(ctx, W, H, plan.grade)
  if (plan.look) {
    const tr = plan.look.transition
    if (tr.kind !== 'none') {
      const phase = transitionPhase(edited, plan.cuts, tr.duration)
      if (phase != null) drawTransition(ctx, tr.kind, phase, W, H, Math.floor(edited * fps))
    }
    drawLook(ctx, plan.look, W, H, edited)
  }
}

/** Motion-graphics templates: drawn on top of everything. */
export function drawMotionGraphics(ctx: Ctx, plan: MotionPlan, edited: number, W: number, H: number): void {
  if (plan.items.length) drawMotionItems(ctx, plan.items, edited, W, H)
}

/** Font families the motion items use (the export worker loads them). */
export function motionFamilies(plan: MotionPlan | undefined): string[] {
  return plan ? [...new Set(plan.items.map((i) => i.font.family))] : []
}
