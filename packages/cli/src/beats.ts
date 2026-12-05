/**
 * Beat sync from Node: analyse a music file, snap a ChhobiCut project to its beats, and plan or
 * render an energy-based highlight montage. Same pure code as the web app (src/beat).
 */
import { readFile, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { detectBeats, type BeatAnalysis, type DetectOptions } from '../../../src/beat/detect'
import { planMontage, type MontageOptions, type MontagePlan } from '../../../src/beat/montage'
import { beatSync, type BeatSyncOptions, type BeatSyncReport } from '../../../src/beat/sync'
import { envOf } from '../../../src/nle/project'
import { parseProjectFile, serializeProject } from '../../../src/nle/serialize'
import { ffmpegBin, MediaError, probe, run } from './media'

export const BEAT_RATE = 22050

/** Decode any media to mono float PCM at `rate` (ffmpeg; nothing leaves the machine). */
export async function decodeMono(file: string, rate = BEAT_RATE): Promise<Float32Array> {
  const buf = await run(ffmpegBin(), ['-v', 'error', '-nostdin', '-i', file, '-vn', '-ac', '1', '-ar', String(rate), '-f', 'f32le', '-'])
  const copy = new Uint8Array(buf.byteLength)
  copy.set(buf)
  return new Float32Array(copy.buffer, 0, Math.floor(copy.byteLength / 4))
}

export async function analyzeFile(file: string, opts: DetectOptions = {}): Promise<BeatAnalysis> {
  return detectBeats(await decodeMono(file), BEAT_RATE, opts)
}

/** Short summary for JSON output (full beat list, onsets and energy trimmed). */
export function summarizeAnalysis(a: BeatAnalysis, full = false): Record<string, unknown> {
  return {
    bpm: a.bpm,
    confidence: a.confidence,
    duration: a.duration,
    beatCount: a.beats.length,
    beats: full ? a.beats : a.beats.slice(0, 64),
    downbeats: full ? a.downbeats : a.downbeats.slice(0, 16),
    onsetCount: a.onsets.length,
  }
}

export interface SyncProjectResult {
  output: string
  report: BeatSyncReport
  ops: number
}

/** Read a `.chhobicut.json` project, beat-sync its active (or given) sequence, write it back out. */
export async function syncProjectFile(projectPath: string, output: string, analysis: BeatAnalysis, opts: BeatSyncOptions): Promise<SyncProjectResult> {
  const project = parseProjectFile(await readFile(projectPath, 'utf8')).project
  const res = beatSync(project.timeline, analysis, opts, envOf(project as unknown as Parameters<typeof envOf>[0]))
  await writeFile(output, serializeProject({ ...project, timeline: res.timeline } as Parameters<typeof serializeProject>[0]))
  return { output, report: res.report, ops: res.ops.length }
}

export interface MontageFileOptions extends MontageOptions {
  sources: string[]
}

/** Plan a montage from video files (energy from their audio). */
export async function planMontageFiles(music: BeatAnalysis, o: MontageFileOptions): Promise<MontagePlan> {
  const sources = []
  for (const file of o.sources) {
    const info = await probe(file)
    if (!info.hasVideo) throw new MediaError(`${basename(file)} has no video stream`)
    const energy = info.hasAudio ? detectBeats(await decodeMono(file), BEAT_RATE, { maxSeconds: 3600 }).energy : { hop: 0.1, values: [] }
    sources.push({ id: file, duration: info.duration, energy })
  }
  return planMontage(music, sources, o)
}

/** Render a montage plan with ffmpeg: shots scaled to `width`x`height`, the music under them. */
export async function renderMontage(plan: MontagePlan, music: string, output: string, o: { width?: number; height?: number; fps?: number } = {}): Promise<void> {
  if (!plan.shots.length) throw new MediaError('The montage has no shots')
  const w = Math.max(16, Math.round((o.width ?? 1280) / 2) * 2)
  const h = Math.max(16, Math.round((o.height ?? 720) / 2) * 2)
  const fps = Math.max(1, Math.min(60, o.fps ?? 30))
  const inputs: string[] = []
  const files = [...new Set(plan.shots.map((s) => s.source))]
  for (const f of files) inputs.push('-i', f)
  inputs.push('-i', music)
  const parts = plan.shots.map((s, i) => {
    const idx = files.indexOf(s.source)
    return `[${idx}:v]trim=start=${s.in.toFixed(3)}:duration=${s.duration.toFixed(3)},setpts=PTS-STARTPTS,scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},fps=${fps},setsar=1[v${i}]`
  })
  const concat = `${plan.shots.map((_, i) => `[v${i}]`).join('')}concat=n=${plan.shots.length}:v=1:a=0[vout]`
  const audio = `[${files.length}:a]atrim=start=${plan.musicIn.toFixed(3)}:duration=${plan.duration.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=out:st=${Math.max(0, plan.duration - 0.5).toFixed(3)}:d=0.5[aout]`
  await run(ffmpegBin(), [
    '-v', 'error', '-nostdin', '-y',
    ...inputs,
    '-filter_complex', [...parts, concat, audio].join(';'),
    '-map', '[vout]', '-map', '[aout]',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-c:a', 'aac', '-shortest',
    output,
  ])
}
