import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runCli, type CliIO } from '../src/cli'
import { planCuts, editedTranscript } from '../src/cuts'
import { fontPackage } from '../src/fonts'
import { loadTranscript } from '../src/transcript'
import { PRESETS } from '../../../src/captions/presets'
import { FIXTURE_TRANSCRIPT, fakeRunner, makeClip, probeJson } from './helpers'

function io(extra: Partial<CliIO> = {}) {
  const out: string[] = []
  const err: string[] = []
  return { io: { stdout: (s: string) => out.push(s), stderr: (s: string) => err.push(s), ...extra }, out: () => out.join(''), err: () => err.join('') }
}
async function cli(args: string[], extra: Partial<CliIO> = {}) {
  const h = io(extra)
  const code = await runCli(args, h.io)
  return { code, out: h.out(), err: h.err(), json: () => JSON.parse(h.out()) }
}

let dir: string
let video: string
beforeAll(() => ({ dir, video } = makeClip()))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('chhobicut CLI: basics', () => {
  it('prints help and version', async () => {
    const h = await cli(['--help'])
    expect(h.code).toBe(0)
    expect(h.out).toContain('chhobicut <command>')
    expect((await cli(['--version'])).out.trim()).toMatch(/^\d+\.\d+\.\d+$/)
    expect((await cli([])).code).toBe(2)
  })

  it('rejects unknown commands, options and values with exit 2', async () => {
    expect((await cli(['frobnicate'])).code).toBe(2)
    expect((await cli(['styles', '--nope'])).code).toBe(2)
    const bad = await cli(['caption', video, '-t', FIXTURE_TRANSCRIPT, '--aspect', '3:2', '--json'])
    expect(bad.code).toBe(2)
    expect(bad.json().error).toMatch(/--aspect/)
  })

  it('lists every style as JSON, and filters', async () => {
    const all = (await cli(['styles', '--json'])).json()
    expect(all.count).toBe(PRESETS.length)
    expect(all.styles.map((s: { id: string }) => s.id)).toContain('hormozi')
    const neon = (await cli(['styles', 'neon', '--category', 'neon', '--json'])).json()
    expect(neon.count).toBeGreaterThan(0)
    expect(neon.count).toBeLessThan(all.count)
    expect((await cli(['styles'])).out).toMatch(/^hormozi\s+bold\s+Hormozi/m)
  })

  it('maps style fonts to @fontsource packages', () => {
    expect(fontPackage('Luckiest Guy')).toBe('@fontsource/luckiest-guy')
    expect(fontPackage('Geist Variable')).toBe('@fontsource-variable/geist')
  })
})

describe('chhobicut CLI: transcripts and subtitles', () => {
  it('transcribes with the Whisper pipeline (fake runner) and marks fillers', async () => {
    const runner = fakeRunner()
    const out = join(dir, 't.json')
    const r = await cli(['transcribe', video, '-o', out, '--json', '-q'], { runner })
    expect(r.code, r.err).toBe(0)
    expect(runner.calls).toBe(1)
    const res = r.json()
    expect(res).toMatchObject({ output: out, language: 'en', words: 6, fillers: 1 })
    const t = await loadTranscript(out)
    expect(t.words[0]).toMatchObject({ text: 'Um', isFiller: true })
    expect(t.durationSec).toBeCloseTo(4, 1)
  })

  it('exports SRT, VTT, ASS and JSON with a style\u2019s line rules', async () => {
    const srt = (await cli(['export', FIXTURE_TRANSCRIPT, '-f', 'srt'])).out
    expect(srt).toMatch(/^1\n00:00:00,200 --> /)
    expect(srt).toContain('So today I')
    const vtt = (await cli(['export', FIXTURE_TRANSCRIPT, '-f', 'vtt', '--word-timestamps'])).out
    expect(vtt.startsWith('WEBVTT')).toBe(true)
    expect(vtt).toMatch(/<00:00:0\d\.\d{3}>/)
    const ass = (await cli(['export', FIXTURE_TRANSCRIPT, '-f', 'ass', '-s', 'beast'])).out
    expect(ass).toContain('[V4+ Styles]')
    expect(ass).toContain('Luckiest Guy')
    const out = join(dir, 'subs.json')
    const r = await cli(['export', FIXTURE_TRANSCRIPT, '-o', out, '--json'])
    expect(r.json()).toEqual({ format: 'json', output: out })
    expect(JSON.parse(readFileSync(out, 'utf8')).pages.length).toBeGreaterThan(1)
    // One-word-per-line style → more cues than the 3-word default.
    const one = (await cli(['export', FIXTURE_TRANSCRIPT, '-f', 'srt', '-s', 'hormozi'])).out.split('-->').length
    expect(one).toBeGreaterThan(2)
  })

  it('exports the edited timeline with --cut-all (bad take and filler gone, times rebased)', async () => {
    const srt = (await cli(['export', FIXTURE_TRANSCRIPT, '-f', 'srt', '--cut-all'])).out
    expect(srt).not.toContain('um')
    expect(srt.match(/So today/g)).toHaveLength(1)
    expect(srt).toMatch(/^1\n00:00:00,\d{3} --> /)
  })

  it('reports unknown styles', async () => {
    const r = await cli(['export', FIXTURE_TRANSCRIPT, '-s', 'nope', '--json'])
    expect(r.code).toBe(1)
    expect(r.json().error).toMatch(/Unknown style "nope"/)
  })
})

describe('chhobicut CLI: cutting', () => {
  it('plans silences, fillers and bad takes', async () => {
    const t = await loadTranscript(FIXTURE_TRANSCRIPT)
    const plan = planCuts(t)
    expect(plan.stats.badTakes).toBe(1)
    expect(plan.stats.fillers).toBe(1)
    expect(plan.badTakes[0].text).toBe('So today I want to')
    expect(plan.stats.keptSec).toBeGreaterThan(1.4)
    expect(plan.stats.keptSec).toBeLessThan(2.6)
    const edited = editedTranscript(t, plan)
    expect(edited.words.map((w) => w.text).join(' ')).toBe('So today I want to show you this.')
    expect(edited.words[0].start).toBeLessThan(0.3)
    // Each removal can be switched off.
    expect(planCuts(t, { badTakes: false, fillers: false, silences: false }).kept).toEqual([{ start: 0, end: 4 }])
  })

  it('cut --dry-run --json returns the plan without writing', async () => {
    const r = await cli(['cut', video, '-t', FIXTURE_TRANSCRIPT, '--dry-run', '--json'])
    expect(r.code, r.err).toBe(0)
    const res = r.json()
    expect(res.stats).toMatchObject({ badTakes: 1, fillers: 1 })
    expect(res.badTakes[0].text).toBe('So today I want to')
    expect(res.output).toBeUndefined()
    expect(existsSync(join(dir, 'clip.cut.mp4'))).toBe(false)
  })

  it('cut writes the trimmed video and a re-timed transcript', async () => {
    const r = await cli(['cut', video, '-t', FIXTURE_TRANSCRIPT, '--json', '--no-silences'])
    expect(r.code, r.err).toBe(0)
    const res = r.json()
    expect(res.stats.silences).toBe(0)
    const info = probeJson(res.output)
    expect(info.streams.map((s) => s.codec_type).sort()).toEqual(['audio', 'video'])
    expect(Number(info.format.duration)).toBeCloseTo(res.stats.keptSec, 0)
    const t = await loadTranscript(res.transcript)
    expect(t.words.map((w) => w.text).join(' ')).toBe('So today I want to show you this.')
  })
})

describe('chhobicut CLI: caption burn-in', () => {
  it('renders a 9:16 captioned MP4 with audio, cutting bad takes', async () => {
    const out = join(dir, 'captioned.mp4')
    const r = await cli(['caption', video, '-t', FIXTURE_TRANSCRIPT, '-o', out, '--aspect', '9:16', '--resolution', '144', '-s', 'beast', '--cut-bad-takes', '--cut-fillers', '--json', '-q'])
    expect(r.code, r.err).toBe(0)
    const res = r.json()
    expect(res).toMatchObject({ width: 144, height: 256, style: 'beast', fps: 10 })
    expect(res.cuts.badTakes).toBe(1)
    const info = probeJson(out)
    const v = info.streams.find((s) => s.codec_type === 'video')!
    expect([v.width, v.height]).toEqual([144, 256])
    expect(info.streams.some((s) => s.codec_type === 'audio')).toBe(true)
    expect(Number(info.format.duration)).toBeCloseTo(res.durationSec, 0)
  })

  it('draws the captions (frame differs from the uncaptioned source at the same time)', async () => {
    const out = join(dir, 'plain.mp4')
    const r = await cli(['caption', video, '-t', FIXTURE_TRANSCRIPT, '-o', out, '-s', 'hormozi', '--json', '-q'])
    expect(r.code, r.err).toBe(0)
    const grab = (f: string, t: number) =>
      execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', f, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'])
    // Pixels that changed a lot (caption text), not just re-encode noise.
    const changed = (a: Buffer, b: Buffer) => a.reduce((n, x, i) => n + (Math.abs(x - b[i]) > 60 ? 1 : 0), 0)
    // 3.4 s: "you this." is on screen. 0.05 s: nothing yet.
    expect(changed(grab(out, 3.4), grab(video, 3.4))).toBeGreaterThan(100)
    expect(changed(grab(out, 0.05), grab(video, 0.05))).toBeLessThan(10)
  })
})

describe('chhobicut CLI: clips', () => {
  it('finds clips in a transcript', async () => {
    const none = (await cli(['clips', FIXTURE_TRANSCRIPT, '--json'])).json()
    expect(none.count).toBe(0)
    const some = (await cli(['clips', FIXTURE_TRANSCRIPT, '--min', '1', '--max', '4', '--json'])).json()
    expect(some.count).toBeGreaterThan(0)
    expect(some.clips[0]).toHaveProperty('reason')
  })
})

describe('chhobicut CLI: beat-sync', () => {
  it('detects the beat of a click track, plans and renders a montage', async () => {
    const song = join(dir, 'click.wav')
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='if(lt(mod(t,0.5),0.02),sin(2*PI*1000*t),0)':s=22050:d=8", song])
    const plan = await cli(['beat-sync', song, '--montage', video, '--length', '2', '--dry-run', '--json'])
    expect(plan.code).toBe(0)
    const j = plan.json()
    expect(Math.abs(j.bpm - 120)).toBeLessThan(3)
    expect(j.montage.shots.length).toBeGreaterThan(0)
    const out = join(dir, 'reel.mp4')
    const r = await cli(['beat-sync', song, '--montage', video, '--length', '2', '--width', '160', '--height', '90', '-o', out, '--json'])
    expect(r.code).toBe(0)
    expect(existsSync(out)).toBe(true)
    expect(Number(probeJson(out).format.duration)).toBeGreaterThan(1.5)
    expect((await cli(['beat-sync', song, '--grid', 'nope'])).code).toBe(2)
  })
})
