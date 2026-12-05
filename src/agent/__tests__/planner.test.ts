import { describe, expect, it, vi } from 'vitest'
import { extractJson, parseDirector, parsePlan, plannerMessages, projectSummary } from '../planner/llm'
import { parseDuration, planWithRules } from '../planner/rules'
import { resolveRole, runSwarm } from '../planner/swarm'
import { browserProvider, providerMap } from '../providers'
import type { AgentSettings, ChatRequest, FetchLike, Provider, ProviderStatus } from '../providers/types'
import { DEFAULT_SETTINGS } from '../settings'
import { TOOLS, toolsForRole } from '../tools'
import { fixtureProject } from './fixture'

const tools = (req: string) => planWithRules(req).map((c) => c.tool)

describe('rule planner (zero models)', () => {
  it('maps common English requests', () => {
    expect(tools('cut the silences and the ums')).toEqual(['cut_silences', 'remove_fillers'])
    expect(tools('make it a 30 second vertical short')).toEqual(['trim_to_length', 'reframe'])
    expect(planWithRules('make it a 30 second vertical short')[0].args).toEqual({ seconds: 30 })
    expect(tools('add upbeat music and punch-in zooms')).toEqual(['add_music', 'auto_zoom'])
    expect(planWithRules('add upbeat music')[0].args).toMatchObject({ bed: 'upbeat' })
    expect(tools('neon captions, highlight key words')).toEqual(['set_caption_style', 'emphasize_keywords'])
    expect(tools('remove bad takes')).toEqual(['remove_bad_takes'])
    expect(tools('bleep the swear words')).toEqual(['censor_profanity'])
    expect(tools('remove background noise')).toEqual(['clean_audio'])
    expect(tools('put the captions at the top')).toEqual(['caption_position'])
    expect(tools('make it square for instagram')).toEqual(['reframe'])
    expect(planWithRules('make it square')[0].args).toMatchObject({ aspect: '1:1' })
    expect(tools('yellow captions')).toEqual(['caption_colors'])
  })

  it('handles negation', () => {
    expect(tools('remove the music')).toEqual(['remove_music'])
    expect(planWithRules('no zoom please')[0]).toMatchObject({ tool: 'auto_zoom', args: { enabled: false } })
  })

  it('understands Bengali and Hindi', () => {
    expect(tools('নীরবতা আর ফিলার শব্দ কেটে দাও')).toEqual(['cut_silences', 'remove_fillers'])
    expect(tools('৩০ সেকেন্ডের ভার্টিকাল শর্ট বানাও')).toEqual(['trim_to_length', 'reframe'])
    expect(tools('जोश वाला म्यूजिक और ज़ूम जोड़ो')).toEqual(['add_music', 'auto_zoom'])
    expect(tools('साइलेंस और फिलर शब्द काट दो')).toEqual(['cut_silences', 'remove_fillers'])
  })

  it('falls back to a polish bundle for vague requests and nothing for chit-chat', () => {
    expect(tools('make it viral')).toEqual(['cut_silences', 'remove_fillers', 'emphasize_keywords', 'auto_zoom'])
    expect(tools('hello, who are you?')).toEqual([])
  })

  it('limits plans to a role', () => {
    expect(planWithRules('cut silences and add music', { roles: ['sound'] }).map((c) => c.tool)).toEqual(['add_music'])
  })

  it('parses durations in several scripts and formats', () => {
    expect(parseDuration('1 min 30 sec')).toBe(90)
    expect(parseDuration('৪৫ সেকেন্ড')).toBe(45)
    expect(parseDuration('१ मिनट')).toBe(60)
    expect(parseDuration('make it 0:45')).toBe(45)
    expect(parseDuration('no numbers')).toBeNull()
  })

  it('every planned call validates against the registry', () => {
    for (const req of ['cut silences', 'make it 45 seconds', 'karaoke captions', 'lofi music quiet', 'strong zoom', 'whoosh sound effects', 'captions in the middle']) {
      for (const c of planWithRules(req)) expect(TOOLS.map((t) => t.name)).toContain(c.tool)
    }
  })
})

describe('LLM output parsing', () => {
  it('extracts JSON from think blocks, fences and prose', () => {
    expect(extractJson('<think>hmm {"no":1}</think>Sure! ```json\n{"calls":[{"tool":"reframe","args":{"aspect":"9:16"}}]}\n```')).toEqual({ calls: [{ tool: 'reframe', args: { aspect: '9:16' } }] })
    expect(extractJson('Here: [{"tool":"add_emoji"}] done')).toEqual([{ tool: 'add_emoji' }])
    expect(extractJson('{"a": "brace } in string"}')).toEqual({ a: 'brace } in string' })
    expect(extractJson('nothing here')).toBeNull()
  })

  it('validates calls and drops invented tools or bad args', () => {
    const editor = toolsForRole('editor')
    const r = parsePlan(
      { text: '{"calls":[{"tool":"cut_silences","args":{"min_gap_sec":"0.4"},"reason":"tighter"},{"tool":"delete_everything"},{"tool":"trim_to_length","args":{"seconds":1}},{"tool":"add_music"}]}', toolCalls: [] },
      editor,
    )
    expect(r.calls).toEqual([{ tool: 'cut_silences', args: { min_gap_sec: 0.4, pad_sec: 0.1 }, reason: 'tighter' }])
    expect(r.errors).toHaveLength(3)
  })

  it('prefers native tool calls', () => {
    const r = parsePlan({ text: 'ignored', toolCalls: [{ name: 'reframe', arguments: { aspect: '1:1' } }] }, TOOLS)
    expect(r.calls[0]).toMatchObject({ tool: 'reframe', args: { aspect: '1:1' } })
  })

  it('reads a Director plan and ignores unknown roles', () => {
    expect(parseDirector('{"reply":"On it","tasks":[{"role":"Editor","instruction":"cut silences"},{"role":"hacker","instruction":"x"}]}', ['editor'])).toEqual({
      reply: 'On it',
      tasks: [{ role: 'editor', instruction: 'cut silences' }],
    })
    expect(parseDirector('no json', ['editor'])).toBeNull()
  })

  it('keeps prompts small and grounded in the project', () => {
    const p = fixtureProject()
    const msgs = plannerMessages({ role: 'editor', tools: toolsForRole('editor'), request: 'tighten it', project: p })
    expect(msgs[0].content).toContain('cut_silences(')
    expect(msgs[0].content).not.toContain('add_music(')
    expect(msgs[0].content.length).toBeLessThan(3000)
    expect(projectSummary(p)).toMatch(/Talk.*s long/)
  })
})

/** A provider that answers from a script (and records requests). */
function scripted(answers: Record<string, string | Error>): Provider & { requests: ChatRequest[] } {
  const requests: ChatRequest[] = []
  return {
    id: 'ollama',
    requests,
    detect: async () => ({ id: 'ollama', available: true, models: ['tiny'] }),
    async chat(_s, req) {
      requests.push(req)
      const sys = req.messages[0].content
      const key = Object.keys(answers).find((k) => sys.includes(k)) ?? ''
      const a = answers[key]
      if (a instanceof Error) throw a
      return { text: a ?? '{"calls":[]}', toolCalls: [] }
    },
  }
}

const online: ProviderStatus[] = [{ id: 'ollama', available: true, models: ['qwen2.5:1.5b'] }]
const offline: ProviderStatus[] = []
const settings = (roles: Partial<AgentSettings['roles']> = {}): AgentSettings => ({ ...DEFAULT_SETTINGS, roles: { ...DEFAULT_SETTINGS.roles, director: 'auto', editor: 'auto', captioner: 'auto', sound: 'auto', colorist: 'auto', ...roles } })
const noFetch: FetchLike = async () => {
  throw new Error('network disabled in tests')
}

describe('agent swarm', () => {
  const project = fixtureProject()

  it('works with zero providers: rules plan every role', async () => {
    const r = await runSwarm('cut the silences, add lofi music and make it vertical', project, { settings: settings(), statuses: offline, fetchImpl: noFetch })
    expect(r.rulesOnly).toBe(true)
    expect(r.calls.map((c) => [c.tool, c.role, c.by])).toEqual([
      ['cut_silences', 'editor', 'rules'],
      ['add_music', 'sound', 'rules'],
      ['reframe', 'colorist', 'rules'],
    ])
  })

  it('Director delegates to specialists that call tools on their own model', async () => {
    const llm = scripted({
      Director: '{"reply":"Tightening and adding music.","tasks":[{"role":"editor","instruction":"remove pauses"},{"role":"sound","instruction":"calm music"}]}',
      'You are the editor': '{"calls":[{"tool":"cut_silences","args":{"min_gap_sec":0.3},"reason":"pauses"}]}',
      'You are the sound': '{"calls":[{"tool":"add_music","args":{"bed":"ambient","volume_db":-22}}]}',
    })
    const r = await runSwarm('make it tighter with calm music', project, { settings: settings(), statuses: online, providers: providerMap({ ollama: llm }), fetchImpl: noFetch })
    expect(r.rulesOnly).toBe(false)
    expect(r.reply).toBe('Tightening and adding music.')
    expect(r.calls).toEqual([
      expect.objectContaining({ tool: 'cut_silences', args: { min_gap_sec: 0.3, pad_sec: 0.1 }, role: 'editor', by: 'ollama:qwen2.5:1.5b' }),
      expect.objectContaining({ tool: 'add_music', args: { bed: 'ambient', volume_db: -22, duck: true }, role: 'sound' }),
    ])
    // Specialists only ever see their own tools.
    const soundReq = llm.requests.find((q) => q.messages[0].content.includes('You are the sound'))!
    expect(soundReq.tools?.map((t) => t.function.name).sort()).toEqual(toolsForRole('sound').map((t) => t.name).sort())
  })

  it('falls back to rules per role when a model fails or talks nonsense', async () => {
    const llm = scripted({ Director: new Error('connection reset'), 'You are the editor': 'I think you should cut stuff!', 'You are the colorist': '{"calls":[{"tool":"reframe","args":{"aspect":"9:16"}}]}' })
    const events: string[] = []
    const r = await runSwarm('cut the silences and make it vertical', project, {
      settings: settings(),
      statuses: online,
      providers: providerMap({ ollama: llm }),
      fetchImpl: noFetch,
      onEvent: (e) => events.push(`${e.role}:${e.kind}`),
    })
    expect(r.calls.map((c) => [c.tool, c.by])).toEqual([
      ['cut_silences', 'rules'],
      ['reframe', 'ollama:qwen2.5:1.5b'],
    ])
    expect(events).toEqual(['director:start', 'director:fallback', 'editor:start', 'editor:fallback', 'colorist:start', 'colorist:done'])
  })

  it('honours per-role assignments ("rules" never calls a model)', async () => {
    const llm = scripted({})
    const s = settings({ director: 'rules', editor: 'rules', captioner: 'rules', sound: 'rules', colorist: 'rules' })
    const r = await runSwarm('add emoji', project, { settings: s, statuses: online, providers: providerMap({ ollama: llm }), fetchImpl: noFetch })
    expect(llm.requests).toHaveLength(0)
    expect(r.calls.map((c) => c.tool)).toEqual(['add_emoji'])
    expect(resolveRole('editor', s, online)).toBeNull()
    expect(resolveRole('editor', settings({ editor: 'lmstudio:gone' }), online)).toEqual({ provider: 'ollama', model: 'qwen2.5:1.5b' })
  })

  it('runs the in-browser model with JSON prompting (no native tools)', async () => {
    const generate = vi.fn(async (messages: { content: string }[]) =>
      messages[0].content.includes('Director') ? '{"reply":"ok","tasks":[{"role":"captioner","instruction":"karaoke captions"}]}' : '```json\n{"calls":[{"tool":"set_caption_style","args":{"style":"karaoke"}}]}\n```',
    )
    const b = browserProvider({ hasWebGPU: async () => true, cachedModels: async () => [], generate })
    const st: ProviderStatus[] = [{ id: 'browser', available: true, models: [] }]
    const r = await runSwarm('karaoke style please', project, { settings: settings(), statuses: st, providers: providerMap({ browser: b }), fetchImpl: noFetch })
    expect(r.calls).toEqual([expect.objectContaining({ tool: 'set_caption_style', args: { style: 'karaoke' }, by: `browser:${DEFAULT_SETTINGS.browserModel}` })])
  })
})
