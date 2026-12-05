/**
 * The agent "swarm": a Director plans, specialists (Editor, Captioner, Sound, Colorist) turn
 * their part into tool calls. Each role can run on its own model, so the cheap specialists can
 * sit on a tiny local model (or plain rules) while the Director uses the best one available.
 *
 * Every step degrades: no model → rules; a model error or unusable answer → rules for that role.
 * The result is only a list of validated calls; applying them is the review queue's job.
 */
import type { Project } from '../../state/project'
import { autoChoice, parseAssignment, providerMap, type ModelChoice } from '../providers'
import type { AgentRole, AgentSettings, ChatMessage, ChatResponse, FetchLike, OpenAiTool, Provider, ProviderId, ProviderStatus } from '../providers/types'
import { getTool, ROLES, toolsForRole, type Role } from '../tools'
import { directorMessages, openAiTools, parseDirector, parsePlan, plannerMessages } from './llm'
import { planWithRules, sortCalls, type PlannedCall } from './rules'
import type { EngineProgress } from '../../engine/types'

export const ROLE_DUTIES: Record<Role, string> = {
  editor: 'what stays in the cut: silences, filler words, bad takes, trimming to a length',
  captioner: 'captions: style, highlighted keywords, emoji, position, profanity censor',
  sound: 'audio: background music, noise removal and loudness, sound effects',
  colorist: 'the picture: aspect ratio / reframing, punch-in zooms, caption colours',
}

export interface SwarmCall extends PlannedCall {
  role: Role
  /** "rules" or "<provider>:<model>" that produced the call. */
  by: string
}

export type SwarmEvent =
  | { role: AgentRole; kind: 'start'; by: string }
  | { role: AgentRole; kind: 'done'; by: string; calls: number }
  | { role: AgentRole; kind: 'fallback'; by: string; error: string }

export interface SwarmResult {
  calls: SwarmCall[]
  /** The Director's sentence for the chat (empty when rules planned). */
  reply: string
  events: SwarmEvent[]
  /** True when no model produced anything and rules did all the work. */
  rulesOnly: boolean
}

export interface SwarmOptions {
  settings: AgentSettings
  statuses: readonly ProviderStatus[]
  providers?: Record<ProviderId, Provider>
  fetchImpl?: FetchLike
  signal?: AbortSignal
  onEvent?: (e: SwarmEvent) => void
  onProgress?: (p: EngineProgress) => void
  /** Model output as it streams; `role` changes when the next specialist starts. */
  onToken?: (role: AgentRole, text: string) => void
}

const label = (c: ModelChoice | null) => (c ? `${c.provider}:${c.model}` : 'rules')

/** Which model a role runs on right now ('auto' resolved against what was detected). */
export function resolveRole(role: AgentRole, settings: AgentSettings, statuses: readonly ProviderStatus[]): ModelChoice | null {
  const a = parseAssignment(settings.roles[role] ?? 'auto')
  if (a === 'rules') return null
  if (a === 'auto') return autoChoice(statuses, settings, role !== 'director')
  const st = statuses.find((s) => s.id === a.provider)
  return st?.available ? a : autoChoice(statuses, settings, role !== 'director')
}

function ask(role: AgentRole, choice: ModelChoice, messages: ChatMessage[], tools: OpenAiTool[] | undefined, o: SwarmOptions): Promise<ChatResponse> {
  const providers = o.providers ?? providerMap()
  const fetchImpl: FetchLike = o.fetchImpl ?? ((u, i) => fetch(u, i))
  return providers[choice.provider].chat(
    o.settings,
    { model: choice.model, messages, tools: choice.provider === 'browser' ? undefined : tools, signal: o.signal, onProgress: o.onProgress, onToken: o.onToken ? (t) => o.onToken!(role, t) : undefined, maxTokens: 400 },
    fetchImpl,
  )
}

/** Run Director → specialists for one chat request. */
export async function runSwarm(request: string, project: Project | null, o: SwarmOptions): Promise<SwarmResult> {
  const events: SwarmEvent[] = []
  const emit = (e: SwarmEvent) => {
    events.push(e)
    o.onEvent?.(e)
  }
  let usedModel = false

  // ── Director ──────────────────────────────────────────────────────────
  const director = resolveRole('director', o.settings, o.statuses)
  let reply = ''
  let tasks: { role: Role; instruction: string }[] | null = null
  const ruleCalls = planWithRules(request)
  if (director) {
    emit({ role: 'director', kind: 'start', by: label(director) })
    try {
      const res = await ask('director', director, directorMessages({ request, project, roles: ROLE_DUTIES }), undefined, o)
      const plan = parseDirector(res.text, ROLES)
      if (!plan) throw new Error('no plan in the answer')
      reply = plan.reply
      tasks = plan.tasks as { role: Role; instruction: string }[]
      // A tiny model sometimes forgets a specialist the keywords clearly ask for: add it back.
      for (const c of ruleCalls) {
        const role = getTool(c.tool)!.role
        if (!tasks.some((t) => t.role === role)) tasks.push({ role, instruction: request })
      }
      usedModel = true
      emit({ role: 'director', kind: 'done', by: label(director), calls: tasks.length })
    } catch (e) {
      if (o.signal?.aborted) throw e
      emit({ role: 'director', kind: 'fallback', by: label(director), error: e instanceof Error ? e.message : String(e) })
    }
  }
  if (!tasks) {
    // Rules Director: one task per specialist the keywords touched, with the calls attached.
    const roles = [...new Set(ruleCalls.map((c) => getTool(c.tool)!.role))]
    tasks = roles.map((role) => ({ role, instruction: request }))
  }

  // ── Specialists (sequential: one local model is loaded at a time) ──────
  const calls: SwarmCall[] = []
  for (const role of ROLES) {
    const mine = tasks.filter((t) => t.role === role)
    if (!mine.length) continue
    const instruction = [...new Set(mine.map((t) => t.instruction))].join('\n')
    const tools = toolsForRole(role)
    const rules = () => {
      const fromTask = planWithRules(instruction, { roles: [role] })
      return fromTask.length ? fromTask : planWithRules(request, { roles: [role] })
    }
    const choice = resolveRole(role, o.settings, o.statuses)
    let got: PlannedCall[] = []
    let by = 'rules'
    if (choice) {
      emit({ role, kind: 'start', by: label(choice) })
      try {
        const ask_ = instruction === request ? request : `${instruction}\n(User asked: ${request})`
        const res = await ask(role, choice, plannerMessages({ role, tools, request: ask_, project }), openAiTools(tools), o)
        const parsed = parsePlan(res, tools)
        if (!parsed.calls.length) throw new Error(parsed.errors[0] ?? 'no tool calls in the answer')
        got = parsed.calls
        by = label(choice)
        usedModel = true
        emit({ role, kind: 'done', by, calls: got.length })
      } catch (e) {
        if (o.signal?.aborted) throw e
        emit({ role, kind: 'fallback', by: label(choice), error: e instanceof Error ? e.message : String(e) })
      }
    }
    if (!got.length) {
      got = rules()
      by = 'rules'
      if (!choice) emit({ role, kind: 'done', by, calls: got.length })
    }
    for (const c of got) calls.push({ ...c, role, by })
  }

  // Last mention of a tool wins; keep a safe order.
  const dedup = new Map<string, SwarmCall>()
  for (const c of calls) dedup.set(c.tool, c)
  return { calls: sortCalls([...dedup.values()]), reply, events, rulesOnly: !usedModel }
}
