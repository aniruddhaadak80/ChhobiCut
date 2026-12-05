/**
 * LLM provider layer for the chat agent. Every provider speaks one tiny interface, so the
 * planner never cares whether a model runs in this tab (WebGPU/WASM), in Ollama or LM Studio on
 * this machine, or in a cloud the user brought their own key for.
 */
import type { ChatMessage } from '../../ai/protocol'
import type { EngineProgress } from '../../engine/types'

export type { ChatMessage }

export type ProviderId = 'browser' | 'ollama' | 'lmstudio' | 'openrouter' | 'openai' | 'gemini'

export const PROVIDER_IDS: readonly ProviderId[] = ['browser', 'ollama', 'lmstudio', 'openrouter', 'openai', 'gemini']

/** Runs on this device (nothing leaves the machine). */
export const LOCAL_PROVIDERS: ReadonlySet<ProviderId> = new Set(['browser', 'ollama', 'lmstudio'])

export interface OpenAiTool {
  type: 'function'
  function: { name: string; description: string; parameters: unknown }
}

export interface ChatRequest {
  model: string
  messages: ChatMessage[]
  /** Native tool calling. Providers that can't do it ignore this; the planner then parses JSON. */
  tools?: OpenAiTool[]
  maxTokens?: number
  signal?: AbortSignal
  onProgress?: (p: EngineProgress) => void
  /** Stream output text as it is generated (token by token where the provider can). */
  onToken?: (text: string) => void
}

export interface RawToolCall {
  name: string
  /** Parsed object or the raw JSON string the model produced. */
  arguments: unknown
}

export interface ChatResponse {
  text: string
  toolCalls: RawToolCall[]
}

export interface ProviderStatus {
  id: ProviderId
  available: boolean
  /** Model ids the user can pick (detected for local servers, suggestions for clouds). */
  models: string[]
  /** Why it is unavailable (shown in settings), e.g. "not running" or "no key". */
  reason?: 'not-running' | 'no-key' | 'cors' | 'no-models' | 'needs-download' | 'error'
  /** Browser models: already cached in this browser (no download needed). */
  cached?: string[]
  webgpu?: boolean
}

export interface AgentSettings {
  ollamaUrl: string
  /** Any OpenAI-compatible local server (LM Studio, llama.cpp server, vLLM, Jan…), base URL incl. /v1. */
  lmstudioUrl: string
  /** BYOK cloud keys. Stored in this browser's localStorage only, sent only to that provider. */
  keys: Partial<Record<'openrouter' | 'openai' | 'gemini', string>>
  /** Preferred cloud model ids (editable; defaults in ./cloud.ts). */
  cloudModels: Partial<Record<'openrouter' | 'openai' | 'gemini', string>>
  /** In-browser model id (one of BROWSER_LLMS). */
  browserModel: string
  /** The user agreed to download the in-browser model (hundreds of MB). */
  browserConsent: boolean
  /** Use cloud providers at all (off by default: local-first). */
  allowCloud: boolean
  /** Per-role model: 'auto' | 'rules' | '<provider>:<model>'. */
  roles: Record<AgentRole, string>
}

export type AgentRole = 'director' | 'editor' | 'captioner' | 'sound' | 'colorist'
export const AGENT_ROLES: readonly AgentRole[] = ['director', 'editor', 'captioner', 'sound', 'colorist']

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export interface Provider {
  id: ProviderId
  detect(settings: AgentSettings, fetchImpl: FetchLike): Promise<ProviderStatus>
  chat(settings: AgentSettings, req: ChatRequest, fetchImpl: FetchLike): Promise<ChatResponse>
}
