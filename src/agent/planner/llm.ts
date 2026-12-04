/**
 * LLM planning: prompts sized for 0.5–1.5B local models, native tool calling where the server
 * supports it, and a forgiving JSON reader for everything else. Whatever the model says is
 * validated against the tool registry; nothing unvalidated reaches a proposal.
 */
import type { Project } from '../../state/project'
import { getPreset } from '../../captions/presets'
import { signature } from '../schema'
import { checkCall, editedDuration, openAiTools, type AgentTool } from '../tools'
import type { ChatMessage, ChatResponse } from '../providers/types'
import type { PlannedCall } from './rules'

/** Compact facts about the project for the prompt (a few hundred tokens at most). */
export function projectSummary(p: Project | null): string {
  if (!p) return 'No project is open.'
  const d = p.media?.duration ?? 0
  const live = p.words.filter((w) => !w.cut)
  const text = live
    .map((w) => w.text.trim())
    .join(' ')
    .slice(0, 500)
  return [
    `Video "${p.name}", ${Math.round(d)} s long, ${Math.round(editedDuration(p))} s after current cuts.`,
    `Transcript: ${p.words.length ? `${live.length} words, language ${p.language ?? 'unknown'}` : 'none yet'}.`,
    `Caption style: ${getPreset(p.styleId).name}. Aspect: ${p.reframe.aspect}. Music: ${p.audio?.music?.enabled ? 'on' : 'off'}.`,
    text ? `Opening words: "${text}${live.length > 80 ? '…' : ''}"` : '',
  ]
    .filter(Boolean)
    .join('\n')
}

export function toolPrompt(tools: readonly AgentTool[]): string {
  return tools.map((t) => `- ${signature(t.name, t.parameters)}: ${t.description}`).join('\n')
}

export function plannerMessages(opts: { role: string; tools: readonly AgentTool[]; request: string; project: Project | null }): ChatMessage[] {
  const system = [
    `You are the ${opts.role} in ChhobiCut, a video editor. Turn the user's request into edit tool calls.`,
    'Only use these tools:',
    toolPrompt(opts.tools),
    'Answer with JSON only, no prose: {"calls":[{"tool":"<name>","args":{...},"reason":"<short why>"}]}',
    'Use {"calls":[]} when none of the tools fit. Never invent tools or arguments.',
    '',
    opts.project ? projectSummary(opts.project) : '',
  ].join('\n')
  return [
    { role: 'system', content: system },
    { role: 'user', content: opts.request },
  ]
}

export function directorMessages(opts: { request: string; project: Project | null; roles: Record<string, string> }): ChatMessage[] {
  const system = [
    'You are the Director of a small video-editing team in ChhobiCut. Split the request into tasks for the specialists:',
    ...Object.entries(opts.roles).map(([role, what]) => `- ${role}: ${what}`),
    'Answer with JSON only: {"reply":"<one friendly sentence to the user>","tasks":[{"role":"<specialist>","instruction":"<what to do>"}]}',
    'Leave out specialists with nothing to do. Use {"reply":"...","tasks":[]} for questions that need no edit.',
    '',
    projectSummary(opts.project),
  ].join('\n')
  return [
    { role: 'system', content: system },
    { role: 'user', content: opts.request },
  ]
}

/** Remove reasoning blocks and code fences, return the first balanced JSON value in the text. */
export function extractJson(text: string): unknown {
  const clean = text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/i, '')
    .replace(/```(?:json)?/gi, '')
  for (let i = 0; i < clean.length; i++) {
    if (clean[i] !== '{' && clean[i] !== '[') continue
    let depth = 0
    let inStr = false
    for (let j = i; j < clean.length; j++) {
      const c = clean[j]
      if (inStr) {
        if (c === '\\') j++
        else if (c === '"') inStr = false
      } else if (c === '"') inStr = true
      else if (c === '{' || c === '[') depth++
      else if (c === '}' || c === ']') {
        depth--
        if (depth === 0) {
          try {
            return JSON.parse(clean.slice(i, j + 1))
          } catch {
            break
          }
        }
      }
    }
  }
  return null
}

interface LooseCall {
  tool?: unknown
  name?: unknown
  function?: unknown
  args?: unknown
  arguments?: unknown
  parameters?: unknown
  reason?: unknown
}

function looseCalls(json: unknown): LooseCall[] {
  if (Array.isArray(json)) return json as LooseCall[]
  if (json && typeof json === 'object') {
    const o = json as Record<string, unknown>
    for (const k of ['calls', 'tool_calls', 'actions', 'edits', 'steps']) if (Array.isArray(o[k])) return o[k] as LooseCall[]
    if ('tool' in o || 'name' in o) return [o as LooseCall]
  }
  return []
}

export interface ParsedPlan {
  calls: PlannedCall[]
  errors: string[]
}

/** Read tool calls from a model response: native tool_calls first, then JSON in the text. */
export function parsePlan(res: ChatResponse, allowed: readonly AgentTool[]): ParsedPlan {
  const names = new Set(allowed.map((t) => t.name))
  const raw: LooseCall[] = res.toolCalls.length ? res.toolCalls.map((c) => ({ tool: c.name, args: c.arguments })) : looseCalls(extractJson(res.text))
  const calls: PlannedCall[] = []
  const errors: string[] = []
  for (const c of raw.slice(0, 12)) {
    if (!c || typeof c !== 'object') continue
    const name = c.tool ?? c.name ?? c.function
    let args = c.args ?? c.arguments ?? c.parameters ?? {}
    if (typeof args === 'string') {
      try {
        args = JSON.parse(args)
      } catch {
        args = {}
      }
    }
    if (typeof name === 'string' && !names.has(name)) {
      errors.push(`not allowed here: ${name}`)
      continue
    }
    const checked = checkCall(name, args)
    if (!checked.ok) {
      errors.push(checked.error)
      continue
    }
    const reason = typeof c.reason === 'string' ? c.reason.slice(0, 140) : ''
    calls.push({ ...checked.call, reason })
  }
  return { calls, errors }
}

export interface DirectorPlan {
  reply: string
  tasks: { role: string; instruction: string }[]
}

export function parseDirector(text: string, roles: readonly string[]): DirectorPlan | null {
  const json = extractJson(text) as { reply?: unknown; tasks?: unknown } | null
  if (!json || typeof json !== 'object' || !Array.isArray(json.tasks)) return null
  const tasks: DirectorPlan['tasks'] = []
  for (const t of json.tasks.slice(0, 8)) {
    const role = typeof t?.role === 'string' ? t.role.toLowerCase().trim() : ''
    const instruction = typeof t?.instruction === 'string' ? t.instruction.slice(0, 400) : ''
    if (roles.includes(role) && instruction) tasks.push({ role, instruction })
  }
  return { reply: typeof json.reply === 'string' ? json.reply.slice(0, 300) : '', tasks }
}

export { openAiTools }
