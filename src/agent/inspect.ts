/**
 * Inspection tools: the agent's eyes. Unlike the edit registry in ./tools.ts these never change
 * the project; they look at frames and report. `critique` turns what it sees into ordinary edit
 * tool calls (proposals in the Needs-review queue); `describe_frame` answers "what is on screen".
 *
 * Pixels come from an injected `VisionContext`, so the same code runs in the app (canvas +
 * in-browser VLM or Ollama), in the MCP server / CLI (ffmpeg + Ollama) and in tests (mocks).
 */
import type { Project } from '../state/project'
import { captionBoxOf, captionColorOf, critique, editRanges, fmtTime, paletteOf, samplePlan, toSource, type FrameSample, type Issue } from '../vision/critic'
import { frameStats, type Box, type Pixels } from '../vision/stats'
import { validateArgs, type Args, type ObjectSchema } from './schema'
import { checkCall } from './tools'

export interface VisionContext {
  /** Grab frames at these source times (seconds), small (≈96 px wide) RGBA. */
  grab(times: readonly number[], signal?: AbortSignal): Promise<Pixels[]>
  /** Optional face boxes (0..1) for one frame. */
  faces?(frame: Pixels): Promise<Box[]>
  /** Optional vision-language model: describe one frame (larger grab) in plain words. */
  describe?(t: number, prompt: string, signal?: AbortSignal): Promise<string>
  /** Optional VLM that follows free prompts (Ollama); used for critique notes. Captioners skip it. */
  review?(t: number, prompt: string, signal?: AbortSignal): Promise<string>
  /** "ollama:moondream", "browser:Florence-2", … for reports. */
  vlmLabel?: string
  onProgress?(done: number, total: number): void
}

export interface InspectTool {
  name: 'critique' | 'describe_frame'
  description: string
  parameters: ObjectSchema
}

const obj = (properties: ObjectSchema['properties'], required: string[] = []): ObjectSchema => ({ type: 'object', properties, required, additionalProperties: false })

export const INSPECT_TOOLS: readonly InspectTool[] = [
  {
    name: 'critique',
    description:
      'Review sampled frames of the edit and flag black frames, jump cuts, captions covering faces, low caption contrast, shaky shots and off-brand colours, each with a timestamp and a suggested fix.',
    parameters: obj({
      samples: { type: 'number', description: 'Frames to sample evenly across the edit', minimum: 4, maximum: 60, default: 16, integer: true },
      vlm: { type: 'boolean', description: 'Also ask the local vision-language model for notes (slower)', default: false },
    }),
  },
  {
    name: 'describe_frame',
    description: 'Describe what is on screen at one moment of the edit with the local vision-language model.',
    parameters: obj({
      time_sec: { type: 'number', description: 'Moment to look at, seconds of the edited video', minimum: 0, maximum: 86400 },
      detail: { type: 'string', description: 'Short caption or a detailed description', enum: ['short', 'detailed'], default: 'short' },
    }, ['time_sec']),
  },
]

export function getInspectTool(name: string): InspectTool | undefined {
  return INSPECT_TOOLS.find((t) => t.name === name)
}

export interface CritiqueReport {
  issues: Issue[]
  /** Fix calls, validated against the edit registry (safe to queue as proposals). */
  fixes: { issueId: string; tool: string; args: Args; reason: string }[]
  sampled: number
  facesChecked: boolean
  vlm: string | null
}

export const VLM_REVIEW_PROMPT =
  'You are a video editor reviewing one frame of an edit. In one short sentence, name the single most visible problem (blur, bad framing, cluttered background, unreadable text, awkward expression) or answer exactly "ok".'

export async function runCritique(p: Project, rawArgs: unknown, v: VisionContext, signal?: AbortSignal): Promise<CritiqueReport> {
  const checked = validateArgs(getInspectTool('critique')!.parameters, rawArgs)
  if (!checked.ok) throw new Error(checked.errors.join('; '))
  const a = checked.value
  if (!p.media) throw new Error('This project has no video yet.')
  const kept = editRanges(p)
  const plan = samplePlan(kept, a.samples as number)
  if (!plan.length) throw new Error('The edit is empty.')
  const frames: Pixels[] = []
  const BATCH = 8
  for (let i = 0; i < plan.length; i += BATCH) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    frames.push(...(await v.grab(plan.slice(i, i + BATCH).map((s) => s.t), signal)))
    v.onProgress?.(Math.min(plan.length, i + BATCH), plan.length)
  }
  const samples: FrameSample[] = []
  for (let i = 0; i < plan.length; i++) {
    const px = frames[i]
    if (!px) continue
    let faces: Box[] | undefined
    if (v.faces && plan[i].role === 'even') faces = await v.faces(px).catch(() => undefined)
    samples.push({ ...plan[i], stats: frameStats(px), faces })
  }
  const notes: { out: number; t: number; text: string }[] = []
  if (a.vlm && v.review) {
    const evens = plan.filter((s) => s.role === 'even')
    const picks = evens.filter((_, i) => i % Math.max(1, Math.ceil(evens.length / 4)) === 0).slice(0, 4)
    for (const s of picks) {
      const text = await v.review(s.t, VLM_REVIEW_PROMPT, signal).catch(() => '')
      if (text && !/^\W*ok\W*$/i.test(text.trim())) notes.push({ out: s.out, t: s.t, text })
    }
  }
  const issues = critique({ samples, captionBox: captionBoxOf(p), captionColor: captionColorOf(p), palette: paletteOf(p), notes })
  const fixes: CritiqueReport['fixes'] = []
  for (const i of issues) {
    if (!i.fix) continue
    const c = checkCall(i.fix.tool, i.fix.args)
    if (c.ok) fixes.push({ issueId: i.id, tool: c.call.tool, args: c.call.args, reason: i.message.slice(0, 140) })
  }
  return { issues, fixes, sampled: samples.length, facesChecked: samples.some((s) => s.faces !== undefined), vlm: a.vlm && v.review ? (v.vlmLabel ?? 'vlm') : null }
}

export const DESCRIBE_PROMPTS = {
  short: 'Describe this video frame in one sentence.',
  detailed: 'Describe this video frame in detail: people, objects, setting, on-screen text, framing and lighting.',
} as const

export async function runDescribe(p: Project, rawArgs: unknown, v: VisionContext, signal?: AbortSignal): Promise<{ time: string; sourceSec: number; text: string; model: string }> {
  const checked = validateArgs(getInspectTool('describe_frame')!.parameters, rawArgs)
  if (!checked.ok) throw new Error(checked.errors.join('; '))
  if (!v.describe) throw new Error('No local vision model is available. Install Ollama with a vision model (e.g. `ollama pull moondream`) or allow the in-browser model.')
  if (!p.media) throw new Error('This project has no video yet.')
  const out = checked.value.time_sec as number
  const t = toSource(editRanges(p), out)
  const text = (await v.describe(t, DESCRIBE_PROMPTS[checked.value.detail as 'short' | 'detailed'], signal)).trim()
  return { time: fmtTime(out), sourceSec: Math.round(t * 100) / 100, text, model: v.vlmLabel ?? 'vlm' }
}

/** Chat intent: does this request ask for a review of the edit? (en / bn / hi) */
export function isCritiqueRequest(text: string): boolean {
  return /\b(critique|critic|review (my|the|this) (edit|video|cut)|check (my|the|this) (edit|video|cut)|qa\b|what'?s wrong|any (issues|problems))|রিভিউ|ভুল (কী|কি)|সমস্যা (আছে|খুঁজ)|समीक्षा|जाँच|जांच|क्या गलत|कमियाँ/i.test(
    text,
  )
}

/** Chat intent: "describe the frame at 0:12" / "what's on screen". Returns the output time or null. */
export function describeRequest(text: string, playhead: number): number | null {
  if (!/\b(describe|what'?s on (the )?screen|what is (in|on) (the|this) (frame|screen))|বর্ণনা|কী দেখা যাচ্ছে|वर्णन|स्क्रीन पर क्या/i.test(text)) return null
  const m = /(\d{1,2}):(\d{2})/.exec(text) ?? /(?:at|@)\s*(\d+(?:\.\d+)?)\s*s/i.exec(text)
  if (!m) return Math.max(0, playhead)
  return m[2] !== undefined && m[0].includes(':') ? Number(m[1]) * 60 + Number(m[2]) : Number(m[1])
}
