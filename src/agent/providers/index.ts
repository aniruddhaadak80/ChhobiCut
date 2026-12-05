/**
 * Concrete providers and auto-detection.
 *
 *   browser    transformers.js in a worker (WebGPU, WASM fallback), lazy download + cache
 *   ollama     http://localhost:11434 (detect via /api/tags, chat via its OpenAI /v1 API)
 *   lmstudio   any OpenAI-compatible local server (LM Studio :1234, llama.cpp, vLLM, Jan…)
 *   openrouter / openai / gemini   optional BYOK clouds, off until the user adds a key
 */
import { BROWSER_LLMS, LLM_ID } from '../../ai/models'
import type { Device, EngineProgress } from '../../engine/types'
import { chatCompletions, ProviderError, safeBaseUrl, timeoutSignal } from './openai-compat'
import {
  LOCAL_PROVIDERS,
  PROVIDER_IDS,
  type AgentSettings,
  type ChatMessage,
  type FetchLike,
  type Provider,
  type ProviderId,
  type ProviderStatus,
} from './types'

export { ProviderError }

const DETECT_MS = 1500

export const DEFAULT_CLOUD_MODELS = {
  openrouter: 'qwen/qwen-2.5-72b-instruct',
  openai: 'gpt-4o-mini',
  gemini: 'gemini-2.5-flash',
} as const

const CLOUD_URLS = {
  openrouter: 'https://openrouter.ai/api/v1',
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
} as const

async function getJson(fetchImpl: FetchLike, url: string): Promise<unknown> {
  const res = await fetchImpl(url, { signal: timeoutSignal(DETECT_MS) })
  if (!res.ok) throw new ProviderError(`HTTP ${res.status}`, res.status)
  return res.json()
}

const strings = (xs: unknown[]): string[] => xs.filter((x): x is string => typeof x === 'string')

/** A refused cross-origin request looks like a network error; tell "not running" apart only by hint. */
function unreachable(id: ProviderId): ProviderStatus {
  return { id, available: false, models: [], reason: 'not-running' }
}

export const ollama: Provider = {
  id: 'ollama',
  async detect(s, f) {
    const base = safeBaseUrl(s.ollamaUrl)
    if (!base) return { id: 'ollama', available: false, models: [], reason: 'error' }
    try {
      const json = (await getJson(f, `${base}/api/tags`)) as { models?: { name?: unknown }[] }
      const models = strings((json.models ?? []).map((m) => m?.name))
      return { id: 'ollama', available: models.length > 0, models, reason: models.length ? undefined : 'no-models' }
    } catch {
      return unreachable('ollama')
    }
  },
  chat: (s, req, f) => chatCompletions(f, `${safeBaseUrl(s.ollamaUrl) ?? ''}/v1`, req),
}

export const lmstudio: Provider = {
  id: 'lmstudio',
  async detect(s, f) {
    const base = safeBaseUrl(s.lmstudioUrl)
    if (!base) return { id: 'lmstudio', available: false, models: [], reason: 'error' }
    try {
      const json = (await getJson(f, `${base}/models`)) as { data?: { id?: unknown }[] }
      const models = strings((json.data ?? []).map((m) => m?.id)).filter((id) => !/embed/i.test(id))
      return { id: 'lmstudio', available: models.length > 0, models, reason: models.length ? undefined : 'no-models' }
    } catch {
      return unreachable('lmstudio')
    }
  },
  chat: (s, req, f) => chatCompletions(f, s.lmstudioUrl, req),
}

function cloud(id: 'openrouter' | 'openai' | 'gemini'): Provider {
  const headers = (key: string): Record<string, string> => ({
    authorization: `Bearer ${key}`,
    ...(id === 'openrouter' ? { 'x-title': 'ChhobiCut', 'http-referer': 'https://aniruddhaadak80.github.io/ChhobiCut/' } : {}),
  })
  return {
    id,
    // No network call: a key is enough to offer it, and nothing is sent until the user chats.
    async detect(s) {
      const key = s.keys[id]?.trim()
      const model = s.cloudModels[id]?.trim() || DEFAULT_CLOUD_MODELS[id]
      if (!s.allowCloud || !key) return { id, available: false, models: [model], reason: 'no-key' }
      return { id, available: true, models: [model] }
    },
    chat(s, req, f) {
      const key = s.keys[id]?.trim()
      if (!s.allowCloud || !key) return Promise.reject(new ProviderError('No API key'))
      return chatCompletions(f, CLOUD_URLS[id], req, headers(key))
    },
  }
}

export const openrouter = cloud('openrouter')
export const openai = cloud('openai')
export const gemini = cloud('gemini')

// ── in-browser (transformers.js worker) ──────────────────────────────────

export interface BrowserDeps {
  hasWebGPU(): Promise<boolean>
  /** navigator.deviceMemory (GB, Chromium only). ≤ 4 means low-end mode: small models only. */
  deviceMemoryGB?(): number | undefined
  /** Model ids whose weights are already in the Cache Storage. */
  cachedModels(): Promise<string[]>
  generate(
    messages: ChatMessage[],
    opts: { model: string; device: Device; maxNewTokens: number; onProgress?: (p: EngineProgress) => void; signal?: AbortSignal; onToken?: (text: string) => void },
  ): Promise<string>
}

async function realWebGPU(): Promise<boolean> {
  const gpu = (globalThis.navigator as { gpu?: { requestAdapter(): Promise<unknown> } } | undefined)?.gpu
  if (!gpu) return false
  try {
    return (await gpu.requestAdapter()) != null
  } catch {
    return false
  }
}

async function realCached(): Promise<string[]> {
  if (typeof caches === 'undefined') return []
  try {
    const cache = await caches.open('transformers-cache')
    const urls = (await cache.keys()).map((r) => r.url)
    return BROWSER_LLMS.filter((m) => urls.some((u) => u.includes(`/${m.id}/`) && u.includes('/onnx/'))).map((m) => m.id)
  } catch {
    return []
  }
}

const realBrowserDeps: BrowserDeps = {
  hasWebGPU: realWebGPU,
  deviceMemoryGB: () => (globalThis.navigator as { deviceMemory?: number } | undefined)?.deviceMemory,
  cachedModels: realCached,
  async generate(messages, opts) {
    const { generateText } = await import('../../ai/client')
    return generateText(messages, opts)
  },
}

/** In-browser models this device can run: no WebGPU-only models on CPU, small ones on ≤ 4 GB RAM. */
export function browserModelsFor(webgpu: boolean, memoryGB: number | undefined): string[] {
  const lowEnd = memoryGB !== undefined && memoryGB <= 4
  return BROWSER_LLMS.filter((m) => (webgpu || !m.webgpuOnly) && (!lowEnd || m.lowEnd)).map((m) => m.id)
}

export function browserProvider(deps: BrowserDeps = realBrowserDeps): Provider {
  return {
    id: 'browser',
    async detect(s) {
      const [webgpu, cached] = await Promise.all([deps.hasWebGPU(), deps.cachedModels()])
      const models = browserModelsFor(webgpu, deps.deviceMemoryGB?.())
      const ready = (s.browserConsent || cached.includes(s.browserModel)) && models.includes(s.browserModel)
      return { id: 'browser', available: ready, models, cached, webgpu, reason: ready ? undefined : 'needs-download' }
    },
    async chat(_s, req) {
      const webgpu = await deps.hasWebGPU()
      const allowed = browserModelsFor(webgpu, deps.deviceMemoryGB?.())
      const model = allowed.includes(req.model) ? req.model : allowed.includes(LLM_ID) ? LLM_ID : allowed[0]
      const messages = /qwen3/i.test(model)
        ? req.messages.map((m, i) => (i === req.messages.length - 1 && m.role === 'user' ? { ...m, content: `${m.content} /no_think` } : m))
        : req.messages
      const text = await deps.generate(messages, {
        model,
        device: webgpu ? 'webgpu' : 'wasm',
        maxNewTokens: req.maxTokens ?? 300,
        onProgress: req.onProgress,
        signal: req.signal,
        onToken: req.onToken,
      })
      return { text, toolCalls: [] }
    },
  }
}

export const browser = browserProvider()

export function providerMap(overrides: Partial<Record<ProviderId, Provider>> = {}): Record<ProviderId, Provider> {
  return { browser, ollama, lmstudio, openrouter, openai, gemini, ...overrides }
}

/** Probe every provider in parallel. Never throws; each status says why it is unavailable. */
export async function detectProviders(
  settings: AgentSettings,
  fetchImpl: FetchLike = (u, i) => fetch(u, i),
  providers: Record<ProviderId, Provider> = providerMap(),
): Promise<ProviderStatus[]> {
  return Promise.all(
    PROVIDER_IDS.map((id) =>
      providers[id].detect(settings, fetchImpl).catch((): ProviderStatus => ({ id, available: false, models: [], reason: 'error' })),
    ),
  )
}

export interface ModelChoice {
  provider: ProviderId
  model: string
}

/** Parse a role assignment: 'auto' | 'rules' | '<provider>:<model>'. */
export function parseAssignment(a: string): ModelChoice | 'auto' | 'rules' {
  if (a === 'rules' || a === 'auto' || !a) return a === 'rules' ? 'rules' : 'auto'
  const i = a.indexOf(':')
  const provider = a.slice(0, i) as ProviderId
  if (i <= 0 || !PROVIDER_IDS.includes(provider)) return 'auto'
  return { provider, model: a.slice(i + 1) }
}

/**
 * Pick the best available model for `auto`: a running local server first (bigger models, no
 * download), then the in-browser model if allowed, then a BYOK cloud, else null (rules).
 * `small` prefers the smallest local model (cheap specialist work).
 */
export function autoChoice(statuses: readonly ProviderStatus[], settings: AgentSettings, small = false): ModelChoice | null {
  const by = new Map(statuses.map((s) => [s.id, s]))
  for (const id of ['ollama', 'lmstudio'] as const) {
    const st = by.get(id)
    if (st?.available && st.models.length) {
      const sorted = small ? [...st.models].sort((a, b) => sizeHint(a) - sizeHint(b)) : st.models
      return { provider: id, model: pickInstruct(sorted) }
    }
  }
  const b = by.get('browser')
  if (b?.available) return { provider: 'browser', model: settings.browserModel }
  for (const id of ['openrouter', 'openai', 'gemini'] as const) {
    const st = by.get(id)
    if (st?.available) return { provider: id, model: st.models[0] }
  }
  return null
}

/** Rough parameter count from a model name ("qwen2.5:1.5b" → 1.5) for ordering. */
export function sizeHint(name: string): number {
  const m = /(\d+(?:\.\d+)?)\s*([bm])\b/i.exec(name.replace(/[-_:]/g, ' '))
  if (!m) return 7
  return m[2].toLowerCase() === 'm' ? Number(m[1]) / 1000 : Number(m[1])
}

function pickInstruct(models: readonly string[]): string {
  return models.find((m) => /instruct|chat|qwen|llama|gemma|mistral|phi|smol/i.test(m)) ?? models[0]
}

export function isLocal(id: ProviderId): boolean {
  return LOCAL_PROVIDERS.has(id)
}
