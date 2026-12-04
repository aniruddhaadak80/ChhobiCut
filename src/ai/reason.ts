/** Translated clip reasons and virality-score breakdown rows (the scorer itself stays language-free). */
import type { MessageKey } from '../i18n'
import { CLIP_WEIGHTS, type Clip, type ClipBreakdown, type HookReason, type ReasonPart } from './clips'

type T = (key: MessageKey, vars?: Record<string, string | number>) => string

const STRONG: Record<keyof ClipBreakdown, MessageKey> = {
  hook: 'ai.reason.hook.strong',
  completeness: 'ai.reason.completeness.strong',
  keywords: 'ai.reason.keywords.strong',
  energy: 'ai.reason.energy.strong',
  pace: 'ai.reason.pace.strong',
  duration: 'ai.reason.duration.strong',
}

const WEAK: Record<keyof ClipBreakdown, MessageKey> = {
  hook: 'ai.reason.hook.weak',
  completeness: 'ai.reason.completeness.weak',
  keywords: 'ai.reason.keywords.weak',
  energy: 'ai.reason.energy.weak',
  pace: 'ai.reason.pace.weak',
  duration: 'ai.reason.duration.weak',
}

const HOOK: Record<HookReason['id'], MessageKey> = {
  question: 'ai.reason.why.question',
  phrase: 'ai.reason.why.phrase',
  phraseAny: 'ai.reason.why.phraseAny',
  curiosity: 'ai.reason.why.curiosity',
  number: 'ai.reason.why.number',
  midThought: 'ai.reason.why.midThought',
}

export const COMPONENT_LABEL: Record<keyof ClipBreakdown, MessageKey> = {
  hook: 'ai.score.hook',
  completeness: 'ai.score.completeness',
  keywords: 'ai.score.keywords',
  energy: 'ai.score.energy',
  pace: 'ai.score.pace',
  duration: 'ai.score.duration',
}

export function formatHookReason(t: T, h: HookReason): string {
  return t(HOOK[h.id], { arg: h.arg ?? '' })
}

/** The clip's one-line reason in the UI language. */
export function formatReason(t: T, parts: readonly ReasonPart[] | undefined, fallback = ''): string {
  if (!parts?.length) return fallback
  const s = parts
    .map((p) => {
      if (p.kind === 'balanced') return t('ai.reason.balanced')
      if (p.kind === 'llm') return t('ai.reason.llm', { n: p.rating })
      if (p.kind === 'weak') return t(WEAK[p.comp])
      if (p.hook) return `${t(STRONG.hook)} (${formatHookReason(t, p.hook)})`
      if (p.keywords?.length) return `${t(STRONG.keywords)}: ${p.keywords.join(', ')}`
      return t(STRONG[p.comp])
    })
    .join(' · ')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export interface ScoreRow {
  comp: keyof ClipBreakdown
  /** 0..1 component value, null when not measured (no audio for energy). */
  value: number | null
  /** Share of the final score this component carries (0..1, renormalised without energy). */
  weight: number
  /** Points it contributed to the 0–100 score. */
  points: number
  tone: 'good' | 'ok' | 'weak' | 'na'
}

/** Rows for the virality breakdown card; points add up to the clip's heuristic score. */
export function scoreRows(b: ClipBreakdown): ScoreRow[] {
  const keys = Object.keys(CLIP_WEIGHTS) as (keyof ClipBreakdown)[]
  const total = keys.reduce((s, k) => s + (b[k] == null ? 0 : CLIP_WEIGHTS[k]), 0) || 1
  return keys
    .map((comp) => {
      const value = b[comp]
      const weight = value == null ? 0 : CLIP_WEIGHTS[comp] / total
      const points = value == null ? 0 : value * weight * 100
      const tone: ScoreRow['tone'] = value == null ? 'na' : value >= 0.6 ? 'good' : value >= 0.4 ? 'ok' : 'weak'
      return { comp, value, weight, points, tone }
    })
    .sort((a, b) => b.weight - a.weight)
}

/** Label for a clip's score band. */
export function scoreBand(score: number): MessageKey {
  return score >= 75 ? 'ai.score.band.high' : score >= 55 ? 'ai.score.band.mid' : 'ai.score.band.low'
}

export type { Clip }
