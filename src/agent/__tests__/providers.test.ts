import { describe, expect, it, vi } from 'vitest'
import { autoChoice, browserProvider, detectProviders, parseAssignment, providerMap, sizeHint } from '../providers'
import { chatCompletions, readChoice, safeBaseUrl } from '../providers/openai-compat'
import type { AgentSettings, FetchLike, ProviderStatus } from '../providers/types'
import { DEFAULT_SETTINGS, sanitizeSettings } from '../settings'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** A fake network: Ollama and/or LM Studio "running" with the given models; everything else refused. */
function fakeNet(opts: { ollama?: string[]; lmstudio?: string[] }): FetchLike & { calls: string[] } {
  const calls: string[] = []
  const f = (async (url: string) => {
    calls.push(url)
    if (url === 'http://localhost:11434/api/tags' && opts.ollama) return json({ models: opts.ollama.map((name) => ({ name })) })
    if (url === 'http://localhost:1234/v1/models' && opts.lmstudio) return json({ data: opts.lmstudio.map((id) => ({ id })) })
    throw new TypeError('Failed to fetch')
  }) as FetchLike & { calls: string[] }
  f.calls = calls
  return f
}

const noBrowser = browserProvider({ hasWebGPU: async () => false, cachedModels: async () => [], generate: async () => '' })
const providers = providerMap({ browser: noBrowser })
const settings = (patch: Partial<AgentSettings> = {}): AgentSettings => ({ ...DEFAULT_SETTINGS, ...patch })
const byId = (st: ProviderStatus[], id: string) => st.find((s) => s.id === id)!

describe('provider detection', () => {
  it('finds nothing when no server runs and no key is set (zero-key mode)', async () => {
    const st = await detectProviders(settings(), fakeNet({}), providers)
    expect(st.map((s) => s.id)).toEqual(['browser', 'ollama', 'lmstudio', 'openrouter', 'openai', 'gemini'])
    expect(st.every((s) => !s.available)).toBe(true)
    expect(byId(st, 'ollama').reason).toBe('not-running')
    expect(byId(st, 'browser').reason).toBe('needs-download')
    expect(byId(st, 'openai').reason).toBe('no-key')
    expect(autoChoice(st, settings())).toBeNull()
  })

  it('detects Ollama and LM Studio models, ignoring embedding models', async () => {
    const st = await detectProviders(settings(), fakeNet({ ollama: ['qwen2.5:7b', 'qwen2.5:0.5b'], lmstudio: ['nomic-embed-text', 'llama-3.2-3b-instruct'] }), providers)
    expect(byId(st, 'ollama')).toMatchObject({ available: true, models: ['qwen2.5:7b', 'qwen2.5:0.5b'] })
    expect(byId(st, 'lmstudio')).toMatchObject({ available: true, models: ['llama-3.2-3b-instruct'] })
  })

  it('reports a running Ollama with no models pulled', async () => {
    const st = await detectProviders(settings(), fakeNet({ ollama: [] }), providers)
    expect(byId(st, 'ollama')).toMatchObject({ available: false, reason: 'no-models' })
  })

  it('never sends cloud traffic during detection, and needs both opt-in and a key', async () => {
    const net = fakeNet({})
    const st = await detectProviders(settings({ keys: { openai: 'sk-test' } }), net, providers)
    expect(byId(st, 'openai').available).toBe(false)
    const st2 = await detectProviders(settings({ allowCloud: true, keys: { openai: 'sk-test' } }), net, providers)
    expect(byId(st2, 'openai')).toMatchObject({ available: true, models: ['gpt-4o-mini'] })
    expect(net.calls.some((u) => new URL(u).hostname === 'api.openai.com')).toBe(false)
    expect(net.calls.every((u) => ['localhost', '127.0.0.1'].includes(new URL(u).hostname))).toBe(true)
  })

  it('in-browser model is available once cached or consented, 1.5B only with WebGPU', async () => {
    const gpu = browserProvider({ hasWebGPU: async () => true, cachedModels: async () => [DEFAULT_SETTINGS.browserModel], generate: async () => '' })
    const st = await gpu.detect(settings(), fakeNet({}))
    expect(st).toMatchObject({ available: true, webgpu: true })
    expect(st.models).toContain('onnx-community/Qwen2.5-1.5B-Instruct')
    const cpu = await noBrowser.detect(settings({ browserConsent: true }), fakeNet({}))
    expect(cpu.available).toBe(true)
    expect(cpu.models).not.toContain('onnx-community/Qwen2.5-1.5B-Instruct')
  })

  it('low-end mode (≤ 4 GB) offers only the small models', async () => {
    const phone = browserProvider({ hasWebGPU: async () => false, deviceMemoryGB: () => 4, cachedModels: async () => [], generate: async () => '' })
    const st = await phone.detect(settings({ browserConsent: true }), fakeNet({}))
    expect(st.models).toEqual(['HuggingFaceTB/SmolLM2-360M-Instruct', 'onnx-community/Qwen2.5-0.5B-Instruct'])
    const big = await phone.detect(settings({ browserConsent: true, browserModel: 'onnx-community/Qwen3-0.6B-ONNX' }), fakeNet({}))
    expect(big.available).toBe(false)
  })

  it('auto picks local servers first, the smallest for specialists, then browser, then cloud', () => {
    const st: ProviderStatus[] = [
      { id: 'browser', available: true, models: [] },
      { id: 'ollama', available: true, models: ['qwen2.5:7b', 'qwen2.5:0.5b'] },
      { id: 'openai', available: true, models: ['gpt-4o-mini'] },
    ]
    expect(autoChoice(st, settings())).toEqual({ provider: 'ollama', model: 'qwen2.5:7b' })
    expect(autoChoice(st, settings(), true)).toEqual({ provider: 'ollama', model: 'qwen2.5:0.5b' })
    expect(autoChoice(st.filter((s) => s.id !== 'ollama'), settings())).toEqual({ provider: 'browser', model: DEFAULT_SETTINGS.browserModel })
    expect(autoChoice([st[2]], settings())).toEqual({ provider: 'openai', model: 'gpt-4o-mini' })
  })

  it('parses role assignments and model size hints', () => {
    expect(parseAssignment('rules')).toBe('rules')
    expect(parseAssignment('auto')).toBe('auto')
    expect(parseAssignment('ollama:qwen2.5:1.5b')).toEqual({ provider: 'ollama', model: 'qwen2.5:1.5b' })
    expect(parseAssignment('evil:model')).toBe('auto')
    expect(sizeHint('qwen2.5:1.5b')).toBe(1.5)
    expect(sizeHint('smollm2:360m')).toBeCloseTo(0.36)
    expect(sizeHint('llama3.2:3b')).toBe(3)
  })
})

describe('OpenAI-compatible chat', () => {
  it('reads native tool calls (arguments as JSON strings)', () => {
    const r = readChoice({ choices: [{ message: { content: null, tool_calls: [{ function: { name: 'reframe', arguments: '{"aspect":"9:16"}' } }] } }] })
    expect(r).toEqual({ text: '', toolCalls: [{ name: 'reframe', arguments: { aspect: '9:16' } }] })
  })

  it('retries without tools when the model does not support them', async () => {
    const bodies: Record<string, unknown>[] = []
    const f: FetchLike = async (_url, init) => {
      const body = JSON.parse(String(init?.body))
      bodies.push(body)
      if (body.tools) return json({ error: 'model does not support tools' }, 400)
      return json({ choices: [{ message: { content: '{"calls":[]}' } }] })
    }
    const r = await chatCompletions(f, 'http://localhost:11434/v1', { model: 'm', messages: [{ role: 'user', content: 'hi' }], tools: [{ type: 'function', function: { name: 'x', description: 'x', parameters: {} } }] })
    expect(bodies).toHaveLength(2)
    expect(bodies[1].tools).toBeUndefined()
    expect(r.text).toBe('{"calls":[]}')
  })

  it('sends BYOK keys only to their own provider', async () => {
    const seen: { url: string; auth: string | null }[] = []
    const f: FetchLike = async (url, init) => {
      seen.push({ url, auth: new Headers(init?.headers).get('authorization') })
      return json({ choices: [{ message: { content: 'ok' } }] })
    }
    const s = settings({ allowCloud: true, keys: { openrouter: 'or-key', gemini: 'g-key' } })
    await providers.openrouter.chat(s, { model: 'm', messages: [] }, f)
    await providers.gemini.chat(s, { model: 'm', messages: [] }, f)
    await providers.ollama.chat(s, { model: 'm', messages: [] }, f)
    expect(seen).toEqual([
      { url: 'https://openrouter.ai/api/v1/chat/completions', auth: 'Bearer or-key' },
      { url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', auth: 'Bearer g-key' },
      { url: 'http://localhost:11434/v1/chat/completions', auth: null },
    ])
    await expect(providers.openai.chat(s, { model: 'm', messages: [] }, f)).rejects.toThrow(/key/)
  })

  it('refuses non-http server URLs', async () => {
    expect(safeBaseUrl('javascript:alert(1)')).toBeNull()
    expect(safeBaseUrl('file:///etc/passwd')).toBeNull()
    expect(safeBaseUrl('http://localhost:1234/v1/')).toBe('http://localhost:1234/v1')
    const f = vi.fn<FetchLike>()
    await expect(chatCompletions(f, 'ftp://x', { model: 'm', messages: [] })).rejects.toThrow(/Invalid/)
    expect(f).not.toHaveBeenCalled()
  })

  it('browser provider asks Qwen3 not to think and passes the model through', async () => {
    const generate = vi.fn(async () => '{"calls":[]}')
    const p = browserProvider({ hasWebGPU: async () => false, cachedModels: async () => [], generate })
    await p.chat(settings(), { model: 'onnx-community/Qwen3-0.6B-ONNX', messages: [{ role: 'user', content: 'cut silences' }] }, fakeNet({}))
    expect(generate).toHaveBeenCalledWith([{ role: 'user', content: 'cut silences /no_think' }], expect.objectContaining({ model: 'onnx-community/Qwen3-0.6B-ONNX', device: 'wasm' }))
  })
})

describe('settings', () => {
  it('sanitizes stored settings', () => {
    const s = sanitizeSettings({ ollamaUrl: 42, browserModel: 'evil/model', roles: { director: 'ollama:x', editor: 7 }, keys: { openai: 'k', other: 'x' }, allowCloud: 'yes' })
    expect(s.ollamaUrl).toBe(DEFAULT_SETTINGS.ollamaUrl)
    expect(s.browserModel).toBe(DEFAULT_SETTINGS.browserModel)
    expect(s.roles.director).toBe('ollama:x')
    expect(s.roles.editor).toBe('auto')
    expect(s.keys).toEqual({ openai: 'k' })
    expect(s.allowCloud).toBe(false)
  })
})
