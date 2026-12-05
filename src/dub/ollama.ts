/**
 * Optional translation through a local Ollama / LM Studio style server. Only loopback URLs are
 * accepted so transcripts never leave the machine through this path.
 */
export interface OllamaConfig {
  /** e.g. http://localhost:11434 */
  url: string
  /** e.g. qwen2.5:3b */
  model: string
}

export function isLoopbackUrl(raw: string): boolean {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return false
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
  const h = u.hostname.replace(/^\[|\]$/g, '')
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.localhost')
}

const LANG_NAMES: Record<string, string> = {
  en: 'English', hi: 'Hindi', bn: 'Bengali', es: 'Spanish', fr: 'French', de: 'German', pt: 'Portuguese', ru: 'Russian',
  ar: 'Arabic', vi: 'Vietnamese', ko: 'Korean', ro: 'Romanian', ta: 'Tamil', te: 'Telugu', mr: 'Marathi', ur: 'Urdu',
}
export const langName = (c: string) => LANG_NAMES[c.split('-')[0]] ?? c

/** One prompt per line so a reply can never shift lines out of sync with the timeline. */
export function translationPrompt(text: string, src: string, tgt: string): string {
  return (
    `Translate this ${langName(src)} line spoken in a video into natural spoken ${langName(tgt)}. ` +
    `Keep it about the same length so it fits the same time. Reply with the translation only, no quotes or notes.\n\n${text}`
  )
}

/** Strip quotes / labels small local models like to add. */
export function cleanReply(s: string): string {
  return s
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)[0]
    ?.replace(/^(translation|অনুবাদ|अनुवाद)\s*[:：]\s*/i, '')
    .replace(/^["'“”«»]+|["'“”«»]+$/g, '')
    .trim() ?? ''
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

export async function ollamaTranslate(
  cfg: OllamaConfig,
  texts: readonly string[],
  src: string,
  tgt: string,
  opts: { fetch?: FetchLike; signal?: AbortSignal; onProgress?: (p: number) => void } = {},
): Promise<string[]> {
  if (!isLoopbackUrl(cfg.url)) throw new Error('Ollama URL must be on this machine (localhost)')
  if (!/^[\w.:/-]{1,128}$/.test(cfg.model)) throw new Error('Invalid Ollama model name')
  const f = opts.fetch ?? (globalThis.fetch as unknown as FetchLike)
  let base = cfg.url
  while (base.endsWith('/')) base = base.slice(0, -1)
  const out: string[] = []
  for (let i = 0; i < texts.length; i++) {
    const res = await f(`${base}/api/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: cfg.model, prompt: translationPrompt(texts[i], src, tgt), stream: false, options: { temperature: 0.2 } }),
      signal: opts.signal,
    })
    if (!res.ok) throw new Error(`Ollama answered ${res.status}`)
    const j = (await res.json()) as { response?: unknown }
    out.push(typeof j.response === 'string' ? cleanReply(j.response) : '')
    opts.onProgress?.((i + 1) / texts.length)
  }
  return out
}
