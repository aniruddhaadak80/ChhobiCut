import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runCli } from '../src/cli'
import { createServer } from '../src/mcp'
import { chaptersFor, planClean } from '../src/publish'
import { loadTranscript } from '../src/transcript'
import { FIXTURE_TRANSCRIPT, makeClip } from './helpers'

async function cli(args: string[]) {
  const out: string[] = []
  const err: string[] = []
  const code = await runCli(args, { stdout: (s) => out.push(s), stderr: (s) => err.push(s) })
  return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) }
}

const TOPICS = [
  'Cameras matter. A good camera sensor gives clean video. Camera lenses change the camera look.',
  'Next, lighting. Soft lighting flatters faces. A key light and fill light balance shadows under lighting.',
  'Now audio. Microphone placement beats microphone price. A lavalier microphone stays close to audio.',
]

let dir: string
let lecture: string
let video: string
let clipDir: string
beforeAll(() => {
  ;({ dir: clipDir, video } = makeClip())
  dir = mkdtempSync(join(tmpdir(), 'cc-publish-'))
  const words: { text: string; start: number; end: number }[] = []
  let t = 0
  for (const topic of TOPICS)
    for (let r = 0; r < 5; r++)
      for (const w of topic.split(' ')) {
        words.push({ text: w, start: +t.toFixed(2), end: +(t + 0.25).toFixed(2) })
        t += 0.3
      }
  lecture = join(dir, 'lecture.transcript.json')
  writeFileSync(lecture, JSON.stringify({ version: 1, generator: 'ChhobiCut', transcript: { language: 'en', durationSec: +(t + 0.5).toFixed(2), words: words.map((w, i) => ({ id: `w${i}`, ...w })) } }))
})
afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
  rmSync(clipDir, { recursive: true, force: true })
})

describe('planClean / chaptersFor', () => {
  it('plans every cut kind with ids and honours skip', async () => {
    const t = await loadTranscript(FIXTURE_TRANSCRIPT)
    const plan = planClean(t)
    expect(plan.cuts.length).toBeGreaterThan(0)
    expect(plan.stats.keptSec).toBeLessThan(plan.stats.originalSec)
    const first = plan.cuts[0]
    const skipped = planClean(t, { skip: [first.id] })
    expect(skipped.stats.skipped).toBe(1)
    expect(skipped.stats.keptSec).toBeGreaterThan(plan.stats.keptSec)
  })

  it('finds chapters and builds the YouTube kit', async () => {
    const res = await chaptersFor(await loadTranscript(lecture), { minChapterSec: 10, targetChapterSec: 20 })
    expect(res.chapters.length).toBe(3)
    expect(res.issues).toEqual([])
    expect(res.youtube.description).toMatch(/Chapters\n0:00 /)
    expect(res.titlesBy).toBe('rules')
  })

  it('names chapters with a local Ollama model and rejects remote URLs', async () => {
    const t = await loadTranscript(lecture)
    const replies = ['["Camera gear", "Light it", "Clean sound"]', 'Shoot better videos at home']
    const fetchImpl = (async () => new Response(JSON.stringify({ message: { content: replies.shift() } }))) as unknown as typeof fetch
    const res = await chaptersFor(t, { minChapterSec: 10, targetChapterSec: 20, ollama: { url: 'http://localhost:11434', model: 'x', fetchImpl } })
    expect(res.titlesBy).toBe('ollama')
    expect(res.chapters.map((c) => c.title)).toEqual(['Camera gear', 'Light it', 'Clean sound'])
    expect(res.youtube.titles[0]).toBe('Shoot better videos at home')
    await expect(chaptersFor(t, { ollama: { url: 'https://evil.example', model: 'x', fetchImpl } })).rejects.toThrow(/localhost/)
  })
})

describe('chhobicut clean / chapters', () => {
  it('clean --dry-run --json lists cuts', async () => {
    const r = await cli(['clean', video, '-t', FIXTURE_TRANSCRIPT, '--dry-run', '--json', '--min-pause', '0.4'])
    expect(r.code, r.err).toBe(0)
    const j = r.json()
    expect(j.cuts.length).toBeGreaterThan(0)
    expect(j.cuts[0]).toMatchObject({ id: expect.any(String), kind: expect.any(String), enabled: true })
    expect((await cli(['clean', video, '-t', FIXTURE_TRANSCRIPT, '--dry-run', '--min-pause', '99'])).code).toBe(2)
  })

  it('chapters writes a YouTube description file', async () => {
    const out = join(dir, 'desc.txt')
    const r = await cli(['chapters', lecture, '--min-chapter', '10', '--target-chapter', '20', '-o', out])
    expect(r.code, r.err).toBe(0)
    expect(r.out).toContain('0:00 ')
    expect(readFileSync(out, 'utf8')).toMatch(/Chapters\n0:00 [\s\S]*Tags: /)
    expect((await cli(['chapters', lecture, '--ollama-url', 'http://localhost:1'])).code).toBe(2)
  })
})

describe('MCP clean_media / chapters', () => {
  let client: Client
  beforeAll(async () => {
    const server = createServer({ runnerFactory: async () => { throw new Error('no whisper in this test') } })
    const [a, b] = InMemoryTransport.createLinkedPair()
    client = new Client({ name: 'test', version: '1.0.0' })
    await Promise.all([server.connect(a), client.connect(b)])
  })
  afterAll(async () => client?.close())

  it('returns a cleanup plan and chapters', async () => {
    const plan = (await client.callTool({ name: 'clean_media', arguments: { input: video, transcript: FIXTURE_TRANSCRIPT, dry_run: true } })) as { isError?: boolean; content: { text: string }[] }
    expect(plan.isError).toBeFalsy()
    expect(JSON.parse(plan.content[0].text).cuts.length).toBeGreaterThan(0)
    const ch = (await client.callTool({ name: 'chapters', arguments: { transcript: lecture, min_chapter_sec: 10 } })) as { isError?: boolean; content: { text: string }[] }
    expect(ch.isError).toBeFalsy()
    expect(JSON.parse(ch.content[0].text).youtube.chapterText).toMatch(/^0:00 /)
  })
})
