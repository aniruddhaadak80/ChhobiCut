import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runCli } from '../src/cli'
import { createServer } from '../src/mcp'
import { FIXTURE_TRANSCRIPT, fakeRunner, makeClip, probeJson } from './helpers'

async function cli(args: string[]) {
  const out: string[] = []
  const err: string[] = []
  const code = await runCli(args, { stdout: (s) => out.push(s), stderr: (s) => err.push(s), runner: fakeRunner() })
  return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) }
}

let dir: string
let video: string
beforeAll(() => ({ dir, video } = makeClip()))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('CLI: NLE timelines, chapters, import and Content Credentials', () => {
  it('exports every timeline format from media + transcript, with cuts', async () => {
    for (const [fmt, ext, needle] of [
      ['fcpxml', 'fcpxml', '<fcpxml version="1.10">'],
      ['xmeml', 'xml', '<xmeml version="4">'],
      ['edl', 'edl', 'FCM: NON-DROP FRAME'],
      ['otio', 'otio', '"OTIO_SCHEMA": "Timeline.1"'],
    ] as const) {
      const out = join(dir, `clip.${ext}`)
      const r = await cli(['export', video, '-t', FIXTURE_TRANSCRIPT, '-f', fmt, '--cut-all', '-o', out, '--json'])
      expect(r.code, r.err).toBe(0)
      expect(r.json()).toMatchObject({ format: fmt, output: out })
      expect(r.json().clips).toBeGreaterThan(0)
      expect(readFileSync(out, 'utf8')).toContain(needle)
    }
    // The extension picks the format; .xml means Premiere XML.
    const viaExt = await cli(['export', video, '-o', join(dir, 'auto.xml')])
    expect(viaExt.code, viaExt.err).toBe(0)
    expect(readFileSync(join(dir, 'auto.xml'), 'utf8')).toContain('<xmeml')
  })

  it('round-trips OTIO: export the cut, import it and render the same length', async () => {
    const otio = join(dir, 'rt.otio')
    expect((await cli(['export', video, '-t', FIXTURE_TRANSCRIPT, '-f', 'otio', '--cut-silences', '-o', otio])).code).toBe(0)
    const imp = await cli(['import', otio, '--media', video, '--json'])
    expect(imp.code, imp.err).toBe(0)
    const plan = imp.json()
    expect(plan.format).toBe('otio')
    expect(plan.kept.length).toBeGreaterThan(0)
    const exported = JSON.parse(readFileSync(otio, 'utf8'))
    const v1 = exported.tracks.children[0].children
    expect(plan.kept).toHaveLength(v1.length)
    const out = join(dir, 'recut.mp4')
    const r = await cli(['import', otio, '--media', video, '-o', out, '--json'])
    expect(r.code, r.err).toBe(0)
    const keptSec = plan.kept.reduce((s: number, k: { start: number; end: number }) => s + k.end - k.start, 0)
    expect(Number(probeJson(out).format.duration)).toBeCloseTo(keptSec, 0)
    // Rendered cuts carry Content Credentials.
    const prov = await cli(['provenance', out, '--json'])
    expect(prov.code, prov.out).toBe(0)
    expect(prov.json()).toMatchObject({ found: true, source: 'embedded', intact: true, problems: [] })
  })

  it('imports an EDL from another editor', async () => {
    const edl = join(dir, 'cut.edl')
    writeFileSync(edl, 'TITLE: t\nFCM: NON-DROP FRAME\n\n001  AX       V     C        00:00:01:00 00:00:03:00 01:00:00:00 01:00:02:00\n* FROM CLIP NAME: clip.mp4\n')
    const r = await cli(['import', edl, '--media', video, '--fps', '10', '--json'])
    expect(r.code, r.err).toBe(0)
    expect(r.json().kept).toEqual([{ start: 1, end: 3 }])
  })

  it('exports chapters', async () => {
    const r = await cli(['export', FIXTURE_TRANSCRIPT, '-f', 'chapters', '--chapter-format', 'ffmetadata'])
    expect(r.code, r.err).toBe(0)
    expect(r.out.startsWith(';FFMETADATA1')).toBe(true)
    expect(r.out).toContain('[CHAPTER]')
    const yt = await cli(['export', FIXTURE_TRANSCRIPT, '-f', 'chapters', '--json'])
    expect(yt.json().chapters[0].start).toBe(0)
  })

  it('attaches Content Credentials to captioned videos and detects edits', async () => {
    const out = join(dir, 'cred.mp4')
    const r = await cli(['caption', video, '-t', FIXTURE_TRANSCRIPT, '-o', out, '--resolution', '144', '--ai-badge', '--json', '-q'])
    expect(r.code, r.err).toBe(0)
    expect(r.json().provenance).toMatchObject({ sidecar: `${out}.c2pa.json`, embedded: true })
    expect(probeJson(out).streams.some((s) => s.codec_type === 'video')).toBe(true)
    const manifest = JSON.parse(readFileSync(`${out}.c2pa.json`, 'utf8'))
    expect(manifest.claim_generator).toMatch(/^ChhobiCut\//)
    expect(manifest.ai.tools.map((t: { tool: string }) => t.tool)).toContain('speech-recognition')
    expect(manifest.assertions[1].data.visibleBadge).toBe(true)
    const ok = await cli(['provenance', out])
    expect(ok.code).toBe(0)
    expect(ok.out).toContain('intact')
    // Flip a byte inside the video data: the hash no longer matches.
    const bytes = readFileSync(out)
    bytes[Math.floor(bytes.length / 2)] ^= 0xff
    writeFileSync(out, bytes)
    const bad = await cli(['provenance', out, '--json'])
    expect(bad.code).toBe(1)
    expect(bad.json().intact).toBe(false)
    // --no-provenance leaves no sidecar.
    const plain = join(dir, 'plain.mp4')
    expect((await cli(['caption', video, '-t', FIXTURE_TRANSCRIPT, '-o', plain, '--resolution', '144', '--no-provenance', '-q'])).code).toBe(0)
    expect(existsSync(`${plain}.c2pa.json`)).toBe(false)
    expect((await cli(['provenance', plain])).code).toBe(1)
  })
})

describe('MCP: export_timeline, import_timeline, read_provenance', () => {
  let client: Client
  beforeAll(async () => {
    const server = createServer({ runnerFactory: async () => fakeRunner() })
    const [a, b] = InMemoryTransport.createLinkedPair()
    client = new Client({ name: 'test', version: '1.0.0' })
    await Promise.all([server.connect(a), client.connect(b)])
  })
  afterAll(async () => client?.close())
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] }
    return { error: r.isError ? r.content[0].text : null, data: r.isError ? null : JSON.parse(r.content[0].text) }
  }

  it('exports, imports and verifies like the CLI', async () => {
    const otio = join(dir, 'mcp.otio')
    const ex = await call('export_timeline', { format: 'otio', input: video, transcript: FIXTURE_TRANSCRIPT, cut_fillers: true, output: otio })
    expect(ex.error).toBeNull()
    expect(ex.data.clips).toBeGreaterThan(0)
    const fcp = await call('export_timeline', { format: 'fcpxml', input: video })
    expect(fcp.data.content).toContain('<asset-clip')
    const imp = await call('import_timeline', { file: otio, media: video })
    expect(imp.error).toBeNull()
    expect(imp.data.kept.length).toBe(ex.data.clips)
    const out = join(dir, 'mcp-recut.mp4')
    const render = await call('import_timeline', { file: otio, media: video, output: out })
    expect(render.data.provenance.embedded).toBe(true)
    const prov = await call('read_provenance', { file: out })
    expect(prov.data).toMatchObject({ found: true, intact: true })
    const ch = await call('export_chapters', { transcript: FIXTURE_TRANSCRIPT, format: 'vtt' })
    expect(ch.data.content.startsWith('WEBVTT')).toBe(true)
  })
})
