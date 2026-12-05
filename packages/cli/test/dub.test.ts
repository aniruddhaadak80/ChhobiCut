import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runCli } from '../src/cli'
import { dubVideo, resolveVoice, type DubModels } from '../src/dub'
import { createServer } from '../src/mcp'
import { loadTranscript } from '../src/transcript'
import { FIXTURE_TRANSCRIPT, makeClip, probeJson } from './helpers'

/** Fake on-device models: a "translation" prefix and a 300 Hz tone per line. */
function fakeModels(): DubModels & { calls: { translate: number; synth: number } } {
  const calls = { translate: 0, synth: 0 }
  return {
    calls,
    translate: async (texts: string[], _s: string, t: string) => {
      calls.translate++
      return texts.map((x) => `${t}: ${x}`)
    },
    synth: async (text: string) => {
      calls.synth++
      const sr = 16000
      return {
        audio: Float32Array.from({ length: Math.round(text.length * 0.05 * sr) }, (_, i) => 0.4 * Math.sin((2 * Math.PI * 300 * i) / sr)),
        sampleRate: sr,
      }
    },
  }
}

let dir: string
let video: string
beforeAll(() => ({ dir, video } = makeClip()))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('dubVideo', () => {
  it('muxes a dubbed audio track, keeps the video and writes the dub SRT', async () => {
    const models = fakeModels()
    const output = join(dir, 'clip.bn.dub.mp4')
    const res = await dubVideo({
      input: video,
      output,
      transcript: await loadTranscript(FIXTURE_TRANSCRIPT, 4),
      target: 'bn',
      consent: { rights: true, disclose: true, nonCommercial: true },
      models,
    })
    expect(existsSync(output)).toBe(true)
    const p = probeJson(output)
    expect(p.streams.map((s) => s.codec_type).sort()).toEqual(['audio', 'video'])
    expect(Number(p.format.duration)).toBeGreaterThan(3.5)
    expect(res.lines).toBeGreaterThan(0)
    expect(res.licence).toBe('CC-BY-NC-4.0')
    expect(models.calls.translate).toBe(1)
    expect(models.calls.synth).toBe(res.lines)
    expect(readFileSync(res.srt!, 'utf8')).toMatch(/bn: /)
  })

  it('writes WAV when asked and needs consent / a known voice', async () => {
    const out = join(dir, 'voice.wav')
    const t = await loadTranscript(FIXTURE_TRANSCRIPT, 4)
    const res = await dubVideo({ input: video, output: out, transcript: t, target: 'en', consent: { rights: true, disclose: true, nonCommercial: true }, models: fakeModels(), srt: false })
    expect(readFileSync(out).subarray(0, 4).toString()).toBe('RIFF')
    expect(res.voice).toBe('Xenova/mms-tts-eng')
    expect(res.srt).toBeNull()
    await expect(
      dubVideo({ input: video, output: out, transcript: t, target: 'hi', consent: { rights: true, disclose: true }, models: fakeModels() }),
    ).rejects.toThrow(/consent/)
    expect(() => resolveVoice('xx')).toThrow(/No on-device voice/)
    expect(() => resolveVoice('en', 'nope')).toThrow(/Unknown voice/)
  })
})

describe('chhobicut dub', () => {
  const run = async (args: string[]) => {
    const out: string[] = []
    const err: string[] = []
    const code = await runCli(args, { stdout: (s) => out.push(s), stderr: (s) => err.push(s), dubModels: fakeModels() })
    return { code, out: out.join(''), err: err.join('') }
  }
  it('requires --to and --consent', async () => {
    expect((await run(['dub', video, '-t', FIXTURE_TRANSCRIPT])).code).toBe(2)
    const r = await run(['dub', video, '-t', FIXTURE_TRANSCRIPT, '--to', 'hi'])
    expect(r.code).toBe(2)
    expect(r.err).toMatch(/--consent/)
  })
  it('dubs with --json', async () => {
    const output = join(dir, 'cli.hi.mp4')
    const r = await run(['dub', video, '-t', FIXTURE_TRANSCRIPT, '--to', 'hi', '--consent', '--accept-license', '-o', output, '--json', '-q'])
    expect(r.code).toBe(0)
    const j = JSON.parse(r.out)
    expect(j.output).toBe(output)
    expect(j.target).toBe('hi')
    expect(existsSync(output)).toBe(true)
  })
  it('lists dub in --help', async () => {
    expect((await run(['--help'])).out).toMatch(/dub <video>/)
  })
})

describe('MCP dub tool', () => {
  let client: Client
  beforeAll(async () => {
    const server = createServer({ dubModels: fakeModels() })
    const [a, b] = InMemoryTransport.createLinkedPair()
    client = new Client({ name: 'test', version: '1.0.0' })
    await Promise.all([server.connect(a), client.connect(b)])
  })
  afterAll(() => client?.close())
  type R = { isError?: boolean; content: { text: string }[] }
  it('refuses without consent and dubs with it', async () => {
    const no = (await client.callTool({ name: 'dub', arguments: { input: video, transcript: FIXTURE_TRANSCRIPT, target: 'en', consent: false, accept_license: true } })) as R
    expect(no.isError).toBe(true)
    const nc = (await client.callTool({ name: 'dub', arguments: { input: video, transcript: FIXTURE_TRANSCRIPT, target: 'bn', consent: true } })) as R
    expect(nc.isError).toBe(true)
    expect(nc.content[0].text).toMatch(/nonCommercial/)
    const output = join(dir, 'mcp.bn.mp4')
    const yes = (await client.callTool({
      name: 'dub',
      arguments: { input: video, transcript: FIXTURE_TRANSCRIPT, target: 'bn', consent: true, accept_license: true, output, duck: 0.2 },
    })) as R
    expect(yes.isError).toBeFalsy()
    expect(JSON.parse(yes.content[0].text).output).toBe(output)
  })
})
