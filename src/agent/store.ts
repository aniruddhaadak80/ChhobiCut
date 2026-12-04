/**
 * Chat agent state: the conversation, the Needs-review queue and detected providers.
 *
 * Proposals are never applied by the planner. "Keep" re-runs the tool on the project as it is
 * at that moment (so earlier keeps are respected) as one undo step and remembers the touched
 * fields, so any kept proposal can later be reverted on its own without rewinding the rest.
 */
import type { Project } from '../state/project'
import { createStore, getProject, updateProject, useStore } from '../state/store'
import { getMedia } from '../state/media'
import { currentEnergy } from '../ai/actions'
import { detectProviders } from './providers'
import type { AgentSettings, ProviderStatus } from './providers/types'
import { runSwarm, type SwarmCall, type SwarmEvent } from './planner/swarm'
import { diffStats, editStats, type EditStats, type StatChange } from './diff'
import { loadSettings, saveSettings } from './settings'
import { getTool, runCall, type Role, type ToolContext } from './tools'
import type { Args } from './schema'

export type ProposalStatus = 'pending' | 'kept' | 'rejected' | 'failed' | 'reverted'

export interface Proposal {
  id: string
  messageId: string
  projectId: string
  tool: string
  args: Args
  role: Role
  reason: string
  /** 'rules' or '<provider>:<model>'. */
  by: string
  status: ProposalStatus
  note: string
  before: EditStats | null
  after: EditStats | null
  changes: StatChange[]
  error?: string
  /** Touched fields as they were right before Keep (for Revert). */
  undo?: Partial<Project>
}

export interface ChatEntry {
  id: string
  who: 'user' | 'agent'
  text: string
  /** Agent replies: localized template instead of text. */
  kind?: 'planned' | 'nothing' | 'no-project' | 'error'
  count?: number
  rulesOnly?: boolean
  events?: SwarmEvent[]
}

export interface AgentState {
  open: boolean
  busy: boolean
  messages: ChatEntry[]
  proposals: Proposal[]
  statuses: ProviderStatus[]
  detecting: boolean
  settings: AgentSettings
  settingsOpen: boolean
  /** Model download / generation progress (0..1) while busy. */
  progress: { stage: string; progress: number } | null
  /** Live role activity while busy. */
  activity: SwarmEvent[]
}

export const agentStore = createStore<AgentState>({
  open: false,
  busy: false,
  messages: [],
  proposals: [],
  statuses: [],
  detecting: false,
  settings: loadSettings(),
  settingsOpen: false,
  progress: null,
  activity: [],
})

export function useAgent<S>(selector: (s: AgentState) => S): S {
  return useStore(agentStore, selector)
}

export function setAgent(patch: Partial<AgentState>): void {
  agentStore.set((s) => ({ ...s, ...patch }))
}

export function updateSettings(patch: Partial<AgentSettings>): void {
  const settings = { ...agentStore.get().settings, ...patch }
  saveSettings(settings)
  setAgent({ settings })
}

let seq = 0
const uid = (p: string) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`

function toolContext(): ToolContext {
  return { samples: getMedia()?.samples ?? null, energy: currentEnergy() }
}

export async function refreshProviders(fetchImpl?: Parameters<typeof detectProviders>[1]): Promise<ProviderStatus[]> {
  setAgent({ detecting: true })
  try {
    const statuses = await detectProviders(agentStore.get().settings, fetchImpl)
    setAgent({ statuses })
    return statuses
  } finally {
    setAgent({ detecting: false })
  }
}

/** Dry-run a planned call against `p` for the review card. */
export function preview(p: Project, call: SwarmCall, messageId: string, ctx: ToolContext = toolContext()): Proposal {
  const base: Proposal = {
    id: uid('pr'),
    messageId,
    projectId: p.id,
    tool: call.tool,
    args: call.args,
    role: call.role,
    reason: call.reason,
    by: call.by,
    status: 'pending',
    note: '',
    before: null,
    after: null,
    changes: [],
  }
  try {
    const before = editStats(p)
    const res = runCall(p, call, ctx)
    const after = editStats(res.project)
    return { ...base, note: res.note, before, after, changes: diffStats(before, after) }
  } catch (e) {
    return { ...base, status: 'failed', error: e instanceof Error ? e.message : String(e) }
  }
}

let controller: AbortController | null = null

/** Send a chat request: plan with the swarm and queue the resulting proposals for review. */
export async function sendMessage(text: string, opts: { fetchImpl?: Parameters<typeof detectProviders>[1] } = {}): Promise<void> {
  const request = text.trim().slice(0, 2000)
  if (!request || agentStore.get().busy) return
  const userMsg: ChatEntry = { id: uid('m'), who: 'user', text: request }
  setAgent({ messages: [...agentStore.get().messages, userMsg], busy: true, activity: [], progress: null })
  const replyId = uid('m')
  const project = getProject()
  if (!project) {
    setAgent({ messages: [...agentStore.get().messages, { id: replyId, who: 'agent', text: '', kind: 'no-project' }], busy: false })
    return
  }
  controller = new AbortController()
  try {
    const statuses = agentStore.get().statuses.length ? agentStore.get().statuses : await refreshProviders(opts.fetchImpl)
    const res = await runSwarm(request, project, {
      settings: agentStore.get().settings,
      statuses,
      fetchImpl: opts.fetchImpl,
      signal: controller.signal,
      onEvent: (e) => setAgent({ activity: [...agentStore.get().activity, e] }),
      onProgress: (p) => setAgent({ progress: p }),
    })
    const ctx = toolContext()
    const fresh = getProject() ?? project
    const proposals = res.calls.map((c) => preview(fresh, c, replyId, ctx))
    const useful = proposals.filter((p) => p.status === 'failed' || p.changes.length > 0)
    const entry: ChatEntry = {
      id: replyId,
      who: 'agent',
      text: res.reply,
      kind: useful.length ? 'planned' : 'nothing',
      count: useful.length,
      rulesOnly: res.rulesOnly,
      events: res.events,
    }
    setAgent({ messages: [...agentStore.get().messages, entry], proposals: [...agentStore.get().proposals, ...useful] })
  } catch (e) {
    const aborted = controller.signal.aborted
    const entry: ChatEntry = { id: replyId, who: 'agent', text: aborted ? '' : e instanceof Error ? e.message : String(e), kind: 'error' }
    setAgent({ messages: [...agentStore.get().messages, entry] })
  } finally {
    controller = null
    setAgent({ busy: false, progress: null })
  }
}

export function stopAgent(): void {
  controller?.abort()
}

function patchProposal(id: string, patch: Partial<Proposal>): void {
  setAgent({ proposals: agentStore.get().proposals.map((p) => (p.id === id ? { ...p, ...patch } : p)) })
}

/** Apply one proposal to the current project (one undo step). Returns false if it failed. */
export function keepProposal(id: string): boolean {
  const pr = agentStore.get().proposals.find((p) => p.id === id)
  const project = getProject()
  if (!pr || pr.status !== 'pending' || !project || project.id !== pr.projectId) return false
  const tool = getTool(pr.tool)
  if (!tool) return false
  try {
    const res = runCall(project, { tool: pr.tool, args: pr.args }, toolContext())
    const undo: Partial<Project> = {}
    for (const k of tool.touches) (undo as Record<string, unknown>)[k] = structuredClone(project[k])
    const touched: Partial<Project> = {}
    for (const k of tool.touches) (touched as Record<string, unknown>)[k] = res.project[k]
    updateProject((p) => ({ ...p, ...touched }))
    patchProposal(id, { status: 'kept', undo, note: res.note })
    return true
  } catch (e) {
    patchProposal(id, { status: 'failed', error: e instanceof Error ? e.message : String(e) })
    return false
  }
}

export function rejectProposal(id: string): void {
  const pr = agentStore.get().proposals.find((p) => p.id === id)
  if (pr?.status === 'pending') patchProposal(id, { status: 'rejected' })
}

/** Undo one kept proposal by restoring the fields it touched (itself an undoable edit). */
export function revertProposal(id: string): boolean {
  const pr = agentStore.get().proposals.find((p) => p.id === id)
  const project = getProject()
  if (!pr || pr.status !== 'kept' || !pr.undo || !project || project.id !== pr.projectId) return false
  const undo = pr.undo
  updateProject((p) => ({ ...p, ...structuredClone(undo) }))
  patchProposal(id, { status: 'reverted' })
  return true
}

export function keepAll(): number {
  let n = 0
  for (const p of agentStore.get().proposals) if (p.status === 'pending' && keepProposal(p.id)) n++
  return n
}

export function rejectAll(): void {
  setAgent({ proposals: agentStore.get().proposals.map((p) => (p.status === 'pending' ? { ...p, status: 'rejected' as const } : p)) })
}

/** Forget the conversation and queue when another project opens. */
export function syncAgentProject(projectId: string | null): void {
  const s = agentStore.get()
  if (s.proposals.some((p) => p.projectId !== projectId)) setAgent({ proposals: s.proposals.filter((p) => p.projectId === projectId), messages: projectId ? s.messages : [] })
}
