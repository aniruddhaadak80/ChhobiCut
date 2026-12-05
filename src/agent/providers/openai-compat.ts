/**
 * OpenAI-compatible chat completions: Ollama (/v1), LM Studio, llama.cpp server, OpenRouter,
 * OpenAI and Gemini (its OpenAI endpoint) all accept the same request. One implementation,
 * different base URLs and headers.
 */
import type { ChatRequest, ChatResponse, FetchLike, RawToolCall } from './types'

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message)
    this.name = 'ProviderError'
  }
}

/** Abort after `ms` (detection must never hang the UI) while honouring an outer signal. */
export function timeoutSignal(ms: number, outer?: AbortSignal): AbortSignal {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(new DOMException('Timed out', 'TimeoutError')), ms)
  outer?.addEventListener('abort', () => ctrl.abort(outer.reason), { once: true })
  ctrl.signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
  return ctrl.signal
}

export function trimSlash(url: string): string {
  return url.trim().replace(/\/+$/, '')
}

/** Only http(s) URLs: a typo'd or hostile setting can't make us fetch file:// or javascript:. */
export function safeBaseUrl(url: string): string | null {
  try {
    const u = new URL(trimSlash(url))
    return u.protocol === 'http:' || u.protocol === 'https:' ? trimSlash(u.toString()) : null
  } catch {
    return null
  }
}

interface WireToolCall {
  function?: { name?: unknown; arguments?: unknown }
}

function parseArgs(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw ?? {}
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

export function readChoice(json: unknown): ChatResponse {
  const msg = (json as { choices?: { message?: { content?: unknown; tool_calls?: WireToolCall[] } }[] })?.choices?.[0]?.message
  const text = typeof msg?.content === 'string' ? msg.content : ''
  const toolCalls: RawToolCall[] = []
  for (const c of msg?.tool_calls ?? []) {
    const name = c?.function?.name
    if (typeof name === 'string') toolCalls.push({ name, arguments: parseArgs(c.function?.arguments) })
  }
  return { text, toolCalls }
}

export async function chatCompletions(
  fetchImpl: FetchLike,
  baseUrl: string,
  req: ChatRequest,
  headers: Record<string, string> = {},
): Promise<ChatResponse> {
  const base = safeBaseUrl(baseUrl)
  if (!base) throw new ProviderError('Invalid server URL')
  const body: Record<string, unknown> = {
    model: req.model,
    messages: req.messages,
    temperature: 0,
    max_tokens: req.maxTokens ?? 600,
    stream: !!req.onToken,
  }
  if (req.tools?.length) {
    body.tools = req.tools
    body.tool_choice = 'auto'
  }
  const send = (b: Record<string, unknown>) =>
    fetchImpl(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(b),
      signal: req.signal,
    })
  let res = await send(body)
  // Many small local models reject `tools` ("does not support tools"): retry as plain chat and
  // let the planner read JSON from the text instead.
  if (!res.ok && body.tools && (res.status === 400 || res.status === 422 || res.status === 500)) {
    delete body.tools
    delete body.tool_choice
    res = await send(body)
  }
  if (!res.ok) {
    let detail = ''
    try {
      detail = (await res.text()).slice(0, 200)
    } catch {
      /* ignore */
    }
    throw new ProviderError(`HTTP ${res.status}${detail ? `: ${detail}` : ''}`, res.status)
  }
  if (req.onToken && res.body && /event-stream/i.test(res.headers.get('content-type') ?? '')) return readStream(res.body, req.onToken)
  return readChoice(await res.json())
}

interface StreamDelta {
  content?: unknown
  tool_calls?: { index?: unknown; function?: { name?: unknown; arguments?: unknown } }[]
}

/**
 * Read an OpenAI-style server-sent-event stream: text deltas go to `onToken` as they arrive,
 * tool-call fragments are stitched per index. Malformed lines are skipped, never thrown.
 */
export async function readStream(body: ReadableStream<Uint8Array>, onToken: (text: string) => void): Promise<ChatResponse> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  let text = ''
  const calls: { name: string; args: string }[] = []
  const take = (line: string): boolean => {
    const l = line.trim()
    if (!l.startsWith('data:')) return false
    const data = l.slice(5).trim()
    if (data === '[DONE]') return true
    let json: { choices?: { delta?: StreamDelta }[] }
    try {
      json = JSON.parse(data)
    } catch {
      return false
    }
    const d = json?.choices?.[0]?.delta
    if (typeof d?.content === 'string' && d.content) {
      text += d.content
      onToken(d.content)
    }
    for (const tc of Array.isArray(d?.tool_calls) ? d.tool_calls : []) {
      const i = typeof tc?.index === 'number' && tc.index >= 0 && tc.index < 32 ? tc.index : calls.length
      calls[i] ??= { name: '', args: '' }
      if (typeof tc.function?.name === 'string') calls[i].name += tc.function.name
      if (typeof tc.function?.arguments === 'string') calls[i].args += tc.function.arguments
    }
    return false
  }
  let done = false
  while (!done) {
    const r = await reader.read()
    if (r.done) break
    buf += decoder.decode(r.value, { stream: true })
    if (buf.length > 4_000_000) throw new ProviderError('Response too large')
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl)
      buf = buf.slice(nl + 1)
      if (take(line)) {
        done = true
        break
      }
    }
  }
  if (!done && buf) take(buf)
  reader.cancel().catch(() => undefined)
  const toolCalls: RawToolCall[] = calls.filter((c) => c?.name).map((c) => ({ name: c.name, arguments: parseArgs(c.args) }))
  return { text, toolCalls }
}
