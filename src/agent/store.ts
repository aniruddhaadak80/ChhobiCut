/**
 * Chat agent state: the conversation, the Needs-review queue and detected providers.
 *
 * Proposals are never applied by the planner. "Keep" re-runs the tool on the project as it is
 * at that moment (so earlier keeps are respected) as one undo step and remembers the touched
 * fields, so any kept proposal can later be reverted on its own without rewinding the rest.
 */
import type { Project } from '../state/project'
import { createStore, getProject, uiStore, updateProject, useStore } from '../state/store'
import { getMedia } from '../state/media'
import { currentEnergy } from '../ai/actions'
import { detectProviders } from './providers'
import type { AgentSettings, ProviderStatus } from './providers/types'
import { runSwarm, type SwarmCall, type SwarmEvent } from './planner/swarm'
import { diffStats, editStats, type EditStats, type StatChange } from './diff'
import { loadSettings, saveSettings } from './settings'
import { getTool, runCall, type Role, type ToolContext } from './tools'
import { footageContext, prepareForAgent } from '../footage/library'
import type { Args } from './schema'
import { describeRequest, isCritiqueRequest, runCritique, runDescribe, type VisionContext } from './inspect'
import type { Issue } from '../vision/critic'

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
  kind?: 'planned' | 'nothing' | 'no-project' | 'error' | 'critique' | 'describe'
  /** Frames the critic looked at, and whether faces could be checked. */
  sampled?: number
  facesChecked?: boolean
  issues?: Issue[]
  /** describe: output time label. */
  at?: string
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
  /** Model output streaming in right now (cleared when the role finishes). */
  stream: { role: string; text: string } | null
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
  stream: null,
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
  return { samples: getMedia()?.samples ?? null, energy: currentEnergy(), footage: footageContext() }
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
  const describeAt = describeRequest(request, outputTime(project))
  if (isCritiqueRequest(request) || describeAt !== null) {
    await visionChat(request, project, replyId, describeAt, controller.signal)
    controller = null
    setAgent({ busy: false, progress: null, stream: null })
    return
  }
  try {
    const statuses = agentStore.get().statuses.length ? agentStore.get().statuses : await refreshProviders(opts.fetchImpl)
    const res = await runSwarm(request, project, {
      settings: agentStore.get().settings,
      statuses,
      fetchImpl: opts.fetchImpl,
      signal: controller.signal,
      onEvent: (e) => setAgent({ activity: [...agentStore.get().activity, e], stream: null }),
      onProgress: (p) => setAgent({ progress: p }),
      onToken: (role, text) => {
        const cur = agentStore.get().stream
        setAgent({ stream: { role, text: (cur?.role === role ? cur.text : '') + text } })
      },
    })
    const fresh = getProject() ?? project
    const footageCalls = res.calls.filter((c) => c.tool === 'find_footage' || c.tool === 'auto_broll')
    if (footageCalls.length) {
      // Embed the queries / transcript sentences once, so the tools (and Keep later) run synchronously.
      const queries = footageCalls.map((c) => c.args.query).filter((q): q is string => typeof q === 'string')
      await prepareForAgent(fresh, queries, controller.signal).catch(() => null)
    }
    const ctx = toolContext()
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
    setAgent({ busy: false, progress: null, stream: null })
  }
}

/** Playhead as output (edited) time, for "describe this frame". */
function outputTime(p: Project): number {
  const t = uiStore.get().time
  const removed = p.autoCuts.filter((r) => r.end <= t).reduce((s, r) => s + (r.end - r.start), 0)
  return Math.max(0, t - removed)
}

/** Overridable for tests: how the app gets its eyes. */
let visionFactory: (signal: AbortSignal) => Promise<VisionContext & { close?(): void }> = async () => {
  const { browserVision } = await import('../vision/browser')
  const s = agentStore.get().settings
  return browserVision({ ollamaUrl: s.ollamaUrl, allowBrowserVlm: s.browserConsent, onProgress: (p) => setAgent({ progress: p }) })
}
export function setVisionFactory(f: typeof visionFactory): void {
  visionFactory = f
}

async function visionChat(request: string, project: Project, replyId: string, describeAt: number | null, signal: AbortSignal): Promise<void> {
  let v: (VisionContext & { close?(): void }) | null = null
  try {
    v = await visionFactory(signal)
    v.onProgress = (done, total) => setAgent({ progress: { stage: 'watch', progress: total ? done / total : 0 } })
    if (describeAt !== null && !isCritiqueRequest(request)) {
      const d = await runDescribe(project, { time_sec: describeAt, detail: /detail|বিস্তারিত|विस्तार/i.test(request) ? 'detailed' : 'short' }, v, signal)
      setAgent({ messages: [...agentStore.get().messages, { id: replyId, who: 'agent', text: d.text, kind: 'describe', at: d.time }] })
      return
    }
    const report = await runCritique(project, { samples: 16, vlm: !!v.review }, v, signal)
    const ctx = toolContext()
    const fresh = getProject() ?? project
    const proposals = report.fixes.map((f) =>
      preview(fresh, { tool: f.tool, args: f.args, reason: f.reason, role: getTool(f.tool)?.role ?? 'editor', by: `critic${report.vlm ? `+${report.vlm}` : ''}` }, replyId, ctx),
    )
    const useful = proposals.filter((p) => p.status === 'failed' || p.changes.length > 0)
    const entry: ChatEntry = { id: replyId, who: 'agent', text: '', kind: 'critique', count: report.issues.length, sampled: report.sampled, facesChecked: report.facesChecked, issues: report.issues }
    setAgent({ messages: [...agentStore.get().messages, entry], proposals: [...agentStore.get().proposals, ...useful] })
  } catch (e) {
    const entry: ChatEntry = { id: replyId, who: 'agent', text: signal.aborted ? '' : e instanceof Error ? e.message : String(e), kind: 'error' }
    setAgent({ messages: [...agentStore.get().messages, entry] })
  } finally {
    v?.close?.()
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

/**
 * Queue one tool call from a panel (not the chat) for review, e.g. Auto B-roll from the Footage
 * search section. Returns the proposal (status 'failed' with a readable error when it cannot run).
 */
export function proposeCall(tool: string, args: Args, reason: string): Proposal | null {
  const project = getProject()
  const def = getTool(tool)
  if (!project || !def) return null
  const pr = preview(project, { tool, args, role: def.role, reason, by: 'panel' } as SwarmCall, uid('m'))
  setAgent({ proposals: [...agentStore.get().proposals, pr], open: true })
  return pr
}
