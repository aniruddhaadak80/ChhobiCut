/**
 * Local vision-language models served by Ollama (moondream, llava, qwen2.5vl, gemma3, …).
 * Shared by the app and the CLI. Only localhost / LAN URLs the user configured are called, and
 * only one JPEG frame per request is sent there; nothing goes to a cloud.
 */
type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export const VISION_MODEL_RE = /moondream|llava|bakllava|vision|qwen2(\.5)?-?vl|qwen3-?vl|gemma3|minicpm-v|smolvlm|granite3\.2-vision/i

function stripSlashes(v: string): string {
  let end = v.length
  while (end > 0 && v.charCodeAt(end - 1) === 47) end--
  return v.slice(0, end)
}

function base(url: string): string | null {
  if (typeof url !== 'string' || url.length > 2048) return null
  try {
    const u = new URL(url.trim())
    return u.protocol === 'http:' || u.protocol === 'https:' ? stripSlashes(u.toString()) : null
  } catch {
    return null
  }
}

/** Pick the smallest-looking vision model Ollama has pulled (moondream first), or null. */
export async function detectOllamaVision(url: string, fetchImpl: FetchLike = (u, i) => fetch(u, i), timeoutMs = 1500): Promise<string | null> {
  const b = base(url)
  if (!b) return null
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetchImpl(`${b}/api/tags`, { signal: ctrl.signal })
    if (!res.ok) return null
    const json = (await res.json()) as { models?: { name?: unknown }[] }
    const names = (json.models ?? []).map((m) => m?.name).filter((n): n is string => typeof n === 'string' && VISION_MODEL_RE.test(n))
    const rank = (n: string) => (/moondream/i.test(n) ? 0 : /smolvlm|gemma3:?(1b|4b)/i.test(n) ? 1 : /llava|qwen/i.test(n) ? 2 : 3)
    return names.sort((x, y) => rank(x) - rank(y))[0] ?? null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** Ask an Ollama vision model about one base64 JPEG/PNG frame. */
export async function ollamaDescribe(
  url: string,
  model: string,
  imageBase64: string,
  prompt: string,
  opts: { fetchImpl?: FetchLike; signal?: AbortSignal } = {},
): Promise<string> {
  const b = base(url)
  if (!b) throw new Error('Invalid Ollama URL')
  const fetchImpl = opts.fetchImpl ?? ((u, i) => fetch(u, i))
  const res = await fetchImpl(`${b}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, stream: false, options: { temperature: 0 }, messages: [{ role: 'user', content: prompt, images: [imageBase64] }] }),
    signal: opts.signal,
  })
  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`)
  const json = (await res.json()) as { message?: { content?: unknown } }
  const text = json?.message?.content
  return typeof text === 'string' ? stripThink(text.slice(0, 20_000)).trim().slice(0, 1200) : ''
}

/** Drop <think>…</think> blocks some models emit (index scan, no backtracking regex). */
export function stripThink(text: string): string {
  const lower = text.toLowerCase()
  let out = ''
  let i = 0
  for (;;) {
    const open = lower.indexOf('<think>', i)
    if (open < 0) return out + text.slice(i)
    out += text.slice(i, open)
    const close = lower.indexOf('</think>', open)
    if (close < 0) return out
    i = close + 8
  }
}
