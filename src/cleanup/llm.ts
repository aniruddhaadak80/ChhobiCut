/**
 * Ask the agent's configured model for chapter / title text. Local first: Ollama or LM Studio
 * on this machine, then the in-browser model, then a BYOK cloud only when the user added a key
 * (same order as the chat agent). Returns null when nothing is available, so callers keep the
 * rule-based result. Replies are always validated by the caller (parseChapterTitles / parseLlmTitle).
 */
import { agentStore, refreshProviders } from '../agent/store'
import { autoChoice, providerMap, type ModelChoice } from '../agent/providers'
import type { ChatMessage } from '../ai/protocol'
import type { EngineProgress } from '../engine/types'

export async function pickModel(): Promise<ModelChoice | null> {
  const st = agentStore.get()
  const statuses = st.statuses.length ? st.statuses : await refreshProviders()
  return autoChoice(statuses, agentStore.get().settings, true)
}

export async function askModel(
  messages: ChatMessage[],
  opts: { signal?: AbortSignal; onProgress?: (p: EngineProgress) => void; maxTokens?: number } = {},
): Promise<{ text: string; model: ModelChoice } | null> {
  const choice = await pickModel()
  if (!choice) return null
  const settings = agentStore.get().settings
  const res = await providerMap()[choice.provider].chat(
    settings,
    { model: choice.model, messages, maxTokens: opts.maxTokens ?? 300, signal: opts.signal, onProgress: opts.onProgress },
    (u, i) => fetch(u, i),
  )
  return { text: typeof res.text === 'string' ? res.text.slice(0, 20_000) : '', model: choice }
}
