import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer, siblingPath } from '../src/mcp'
import { TOOLS } from '../../../src/agent/tools'
import { FIXTURE_TRANSCRIPT, fakeRunner, makeClip, probeJson } from './helpers'

let dir: string
let video: string
let client: Client
const runner = fakeRunner()
let factoryCalls = 0

beforeAll(async () => {
  ;({ dir, video } = makeClip())
  const server = createServer({
    runnerFactory: async () => {
      factoryCalls++
      return runner
    },
  })
  const [a, b] = InMemoryTransport.createLinkedPair()
  client = new Client({ name: 'test', version: '1.0.0' })
  await Promise.all([server.connect(a), client.connect(b)])
})
afterAll(async () => {
  await client?.close()
  rmSync(dir, { recursive: true, force: true })
})

type ToolResult = { isError?: boolean; content: { type: string; text: string }[] }
async function call(name: string, args: Record<string, unknown>) {
  const r = (await client.callTool({ name, arguments: args })) as ToolResult
  return { ...r, data: r.isError ? null : JSON.parse(r.content[0].text) }
}

describe('MCP server', () => {
  it('exposes the file tools and the shared edit tools with input schemas', async () => {
    const { tools } = await client.listTools()
    const names = tools.map((t) => t.name)
    expect(names).toEqual(expect.arrayContaining(['beat_sync', 'caption_video', 'cut_silences', 'export_subtitles', 'find_clips', 'list_styles', 'transcribe', 'dub', 'export_chapters', 'export_timeline', 'import_timeline', 'read_provenance', 'clean_media', 'chapters', 'index_footage']))
    expect(names).toEqual(expect.arrayContaining(['edit_tools', 'plan_edit', 'render_project', ...TOOLS.map((t) => `edit_${t.name}`)]))
    expect(names).toHaveLength(15 + 3 + 2 + TOOLS.length)
    expect(tools.find((t) => t.name === 'edit_auto_broll')!.inputSchema.properties).toHaveProperty('footage_index')
    const trim = tools.find((t) => t.name === 'edit_trim_to_length')!
    expect(trim.inputSchema.required).toEqual(['seconds'])
    expect(trim.inputSchema.properties?.seconds).toMatchObject({ type: 'number', minimum: 5, maximum: 600 })
    const caption = tools.find((t) => t.name === 'caption_video')!
    expect(caption.inputSchema.required).toEqual(['input'])
    expect(Object.keys(caption.inputSchema.properties ?? {})).toEqual(expect.arrayContaining(['style', 'aspect', 'transcript', 'cut_bad_takes']))
  })

  it('list_styles', async () => {
    const r = await call('list_styles', { query: 'karaoke' })
    expect(r.data.count).toBeGreaterThan(0)
    expect(r.data.styles[0]).toHaveProperty('id')
  })

  it('transcribe saves a transcript next to the input and reuses the loaded model', async () => {
    const r = await call('transcribe', { input: video })
    expect(r.isError).toBeFalsy()
    expect(r.data).toMatchObject({ transcript: siblingPath(video, '.transcript.json'), words: 6, fillers: 1, language: 'en' })
    expect(existsSync(r.data.transcript)).toBe(true)
    await call('transcribe', { input: video, output: join(dir, 'again.json') })
    expect(factoryCalls).toBe(1)
  })

  it('export_subtitles returns content and honours cut flags', async () => {
    const r = await call('export_subtitles', { transcript: FIXTURE_TRANSCRIPT, format: 'srt' })
    expect(r.data.content).toContain('want to So')
    expect(r.data.content).toContain(' um ')
    const cut = await call('export_subtitles', { transcript: FIXTURE_TRANSCRIPT, format: 'vtt', cut_bad_takes: true, cut_fillers: true, output: join(dir, 'x.vtt') })
    expect(cut.data.content.match(/So/g)).toHaveLength(1)
    expect(cut.data.content).not.toContain('um')
    expect(existsSync(join(dir, 'x.vtt'))).toBe(true)
  })

  it('cut_silences dry run returns the bad takes', async () => {
    const r = await call('cut_silences', { input: video, transcript: FIXTURE_TRANSCRIPT, dry_run: true })
    expect(r.data.stats).toMatchObject({ badTakes: 1, fillers: 1 })
    expect(r.data.badTakes[0].text).toBe('So today I want to')
    expect(r.data.output).toBeUndefined()
  })

  it('caption_video renders an MP4', async () => {
    const out = join(dir, 'mcp.mp4')
    const r = await call('caption_video', { input: video, transcript: FIXTURE_TRANSCRIPT, output: out, aspect: '1:1', resolution: 144, style: 'neon', cut_bad_takes: true })
    expect(r.isError, r.content[0].text).toBeFalsy()
    expect(r.data).toMatchObject({ width: 144, height: 144, style: 'neon' })
    expect(probeJson(out).streams.length).toBe(2)
  })

  it('find_clips', async () => {
    const r = await call('find_clips', { transcript: FIXTURE_TRANSCRIPT, min_sec: 1, max_sec: 4 })
    expect(r.data.count).toBeGreaterThan(0)
  })

  it('edit tools: create a project from the transcript, dry-run, apply, plan and render', async () => {
    const project = siblingPath(video, '.chhobicut.json')
    const dry = await call('edit_remove_fillers', { input: video, transcript: FIXTURE_TRANSCRIPT, dry_run: true })
    expect(dry.isError, dry.content[0].text).toBeFalsy()
    expect(dry.data.changes.map((c: { key: string }) => c.key)).toContain('length')
    expect(existsSync(project)).toBe(false)

    const bad = await call('edit_remove_bad_takes', { input: video, transcript: FIXTURE_TRANSCRIPT })
    expect(bad.data).toMatchObject({ project, tool: 'remove_bad_takes' })
    expect(existsSync(project)).toBe(true)

    const style = await call('edit_set_caption_style', { project, style: 'neon' })
    expect(style.data.changes).toEqual([expect.objectContaining({ key: 'style', to: 'Neon' })])

    const invalid = await call('edit_trim_to_length', { project, seconds: 1 })
    expect(invalid.isError).toBe(true)

    const plan = await call('plan_edit', { project, request: 'remove the ums and make it square', apply: true })
    expect(plan.data.calls.map((c: { tool: string }) => c.tool)).toEqual(['remove_fillers', 'reframe'])
    expect(plan.data.errors).toEqual([])

    const tools = await call('edit_tools', {})
    expect(tools.data.tools).toHaveLength(TOOLS.length)

    const out = join(dir, 'edited.mp4')
    const r = await call('render_project', { project, input: video, output: out, resolution: 144 })
    expect(r.isError, r.content[0].text).toBeFalsy()
    expect(r.data).toMatchObject({ width: 144, height: 144, style: 'neon' })
    expect(Number(probeJson(out).format.duration)).toBeLessThan(3.9)
  })

  it('returns tool errors instead of throwing', async () => {
    const r = await call('caption_video', { input: video, transcript: FIXTURE_TRANSCRIPT, style: 'nope' })
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toMatch(/Unknown style/)
    const missing = await call('find_clips', {})
    expect(missing.isError).toBe(true)
  })
})
