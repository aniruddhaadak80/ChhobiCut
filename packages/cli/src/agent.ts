/**
 * The web app's chat-agent tools for Node / MCP: the same typed registry (src/agent/tools.ts),
 * applied to a ChhobiCut project file on disk (`<video>.chhobicut.json`), plus the zero-model
 * rule planner and a renderer for the edited project.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { diffStats, editStats, type StatChange } from '../../../src/agent/diff'
import { planWithRules } from '../../../src/agent/planner/rules'
import type { ObjectSchema, ParamSchema } from '../../../src/agent/schema'
import { checkCall, runCall, TOOLS, type ToolCall, type ToolContext } from '../../../src/agent/tools'
import type { Transcript } from '../../../src/engine/types'
import { createProject, type Project } from '../../../src/state/project'
import { captionWords, keptRanges, removedRanges } from '../../../src/timeline/edit'
import type { MediaInfo as ProbeInfo } from './media'

/** zod shape for an MCP tool from the registry's schema (same names, ranges, enums, defaults). */
export function zodShape(schema: ObjectSchema): Record<string, z.ZodTypeAny> {
  const shape: Record<string, z.ZodTypeAny> = {}
  for (const [key, p] of Object.entries(schema.properties) as [string, ParamSchema][]) {
    let t: z.ZodTypeAny
    if (p.type === 'number') {
      let n = p.integer ? z.number().int() : z.number()
      if (p.minimum !== undefined) n = n.min(p.minimum)
      if (p.maximum !== undefined) n = n.max(p.maximum)
      t = n
    } else if (p.type === 'boolean') t = z.boolean()
    else if (p.enum) t = z.enum(p.enum as [string, ...string[]])
    else {
      let s = z.string()
      if (p.maxLength !== undefined) s = s.max(p.maxLength)
      if (p.pattern) s = s.regex(new RegExp(p.pattern))
      t = s
    }
    t = t.describe(p.description + (p.default !== undefined ? ` (default ${JSON.stringify(p.default)})` : ''))
    shape[key] = schema.required?.includes(key) ? t : t.optional()
  }
  return shape
}

function isProject(v: unknown): v is Project {
  const p = v as Project
  return !!p && typeof p === 'object' && typeof p.id === 'string' && Array.isArray(p.words) && Array.isArray(p.autoCuts) && typeof p.styleId === 'string' && !!p.reframe && !!p.cutSettings
}

export async function readProjectFile(path: string): Promise<Project> {
  const json: unknown = JSON.parse(await readFile(path, 'utf8'))
  const p = (json as { project?: unknown })?.project ?? json
  if (!isProject(p)) throw new Error(`${path} is not a ChhobiCut project file`)
  return p
}

export async function writeProjectFile(path: string, p: Project): Promise<void> {
  await writeFile(path, JSON.stringify({ format: 'chhobicut-project', version: 1, project: p }, null, 2))
}

/** A fresh project for a media file and its transcript. */
export function projectFromTranscript(t: Transcript, info: Pick<ProbeInfo, 'width' | 'height' | 'duration'>, name: string): Project {
  const p = createProject({ name, type: 'video/mp4', size: 0, width: info.width, height: info.height, duration: t.durationSec || info.duration }, name.replace(/\.[^.]+$/, ''))
  // A new project starts with the source aspect; the agent decides on reframing.
  p.reframe = { ...p.reframe, aspect: 'original' }
  p.cutSettings = { ...p.cutSettings, silences: false, fillers: false }
  return { ...p, language: t.language, words: t.words.map((w) => ({ ...w })) }
}

export interface AppliedStep {
  tool: string
  args: Record<string, unknown>
  note: string
  changes: StatChange[]
}

/** Apply validated calls in order. Failed calls are reported, the rest still apply. */
export function applyCalls(p: Project, calls: readonly ToolCall[], ctx: ToolContext = {}): { project: Project; steps: AppliedStep[]; errors: string[] } {
  const steps: AppliedStep[] = []
  const errors: string[] = []
  let cur = p
  for (const c of calls) {
    const checked = checkCall(c.tool, c.args)
    if (!checked.ok) {
      errors.push(checked.error)
      continue
    }
    try {
      const before = editStats(cur)
      const res = runCall(cur, checked.call, ctx)
      steps.push({ tool: c.tool, args: checked.call.args, note: res.note, changes: diffStats(before, editStats(res.project)) })
      cur = res.project
    } catch (e) {
      errors.push(`${c.tool}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return { project: cur, steps, errors }
}

export function planRequest(request: string) {
  return planWithRules(request)
}

/** What the renderer needs from a project: kept ranges, visible words, meta and framing. */
export function renderEdit(p: Project) {
  const d = p.media?.duration ?? p.words.at(-1)?.end ?? 0
  const removed = removedRanges(p.words, p.autoCuts)
  return {
    kept: keptRanges(removed, d),
    words: captionWords(p.words, removed).map(({ cut: _c, brk: _b, ...w }) => w),
    meta: p.meta,
    reframe: p.reframe,
  }
}

export function toolList() {
  return TOOLS.map((t) => ({ name: `edit_${t.name}`, tool: t.name, role: t.role, description: t.description, parameters: t.parameters }))
}

