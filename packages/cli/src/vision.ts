/**
 * Node VisionContext for the CLI and MCP server: frames via ffmpeg (raw RGBA thumbnails, one
 * JPEG for the VLM) and a vision-language model from a local Ollama. Nothing is uploaded.
 */
import { basename } from 'node:path'
import type { VisionContext } from '../../../src/agent/inspect'
import { runCritique, runDescribe, type CritiqueReport } from '../../../src/agent/inspect'
import type { Project } from '../../../src/state/project'
import { detectOllamaVision, ollamaDescribe } from '../../../src/vision/ollama'
import type { Pixels } from '../../../src/vision/stats'
import { ffmpegBin, probe, run } from './media'
import { projectFromTranscript } from './agent'

type Runner = (bin: string, args: readonly string[]) => Promise<Buffer>
type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export interface NodeVisionOptions {
  /** Ollama base URL (localhost / LAN only). */
  ollamaUrl?: string
  /** Vision model name; auto-detected from `ollama list` when omitted. */
  ollamaModel?: string
  /** Do not call Ollama at all (pixel checks only). */
  noVlm?: boolean
  /** Test seams. */
  runner?: Runner
  fetchImpl?: FetchLike
}

const THUMB_W = 96

/** Only loopback / private-network Ollama URLs: frames never go to a remote host. */
export function isLocalUrl(url: string): boolean {
  try {
    const u = new URL(url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
    const h = u.hostname.replace(/^\[|\]$/g, '')
    return h === 'localhost' || h === '::1' || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h.endsWith('.local')
  } catch {
    return false
  }
}

export async function nodeVision(input: string, info: { width: number; height: number }, o: NodeVisionOptions = {}): Promise<VisionContext> {
  const exec: Runner = o.runner ?? ((bin, args) => run(bin, args))
  const w = Math.min(THUMB_W, Math.max(2, info.width || THUMB_W))
  const h = Math.max(2, Math.round(((info.height || 54) * w) / (info.width || 96) / 2) * 2)
  const ctx: VisionContext = {
    async grab(times) {
      const out: Pixels[] = []
      for (const t of times) {
        const buf = await exec(ffmpegBin(), ['-v', 'error', '-nostdin', '-ss', t.toFixed(3), '-i', input, '-frames:v', '1', '-vf', `scale=${w}:${h}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'])
        if (buf.length < w * h * 4) throw new Error(`Could not read a frame at ${t.toFixed(2)} s`)
        out.push({ width: w, height: h, data: new Uint8Array(buf.buffer, buf.byteOffset, w * h * 4) })
      }
      return out
    },
  }
  if (o.noVlm) return ctx
  const url = o.ollamaUrl ?? 'http://localhost:11434'
  if (!isLocalUrl(url)) throw new Error('--ollama-url must point at this machine or your local network')
  const model = o.ollamaModel ?? (await detectOllamaVision(url, o.fetchImpl))
  if (!model) return ctx
  const ask = async (t: number, prompt: string, signal?: AbortSignal) => {
    const jpg = await exec(ffmpegBin(), ['-v', 'error', '-nostdin', '-ss', t.toFixed(3), '-i', input, '-frames:v', '1', '-vf', 'scale=768:-2', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-'])
    return ollamaDescribe(url, model, jpg.toString('base64'), prompt, { fetchImpl: o.fetchImpl, signal })
  }
  ctx.describe = ask
  ctx.review = ask
  ctx.vlmLabel = `ollama:${model}`
  return ctx
}

/** A transcript-less project for a bare video (pixel checks need no captions). */
export async function bareProject(input: string): Promise<Project> {
  const info = await probe(input)
  return projectFromTranscript({ language: 'en', words: [], durationSec: info.duration }, info, basename(input))
}

export async function critiqueVideo(
  input: string,
  project: Project | null,
  args: { samples?: number; vlm?: boolean },
  o: NodeVisionOptions = {},
): Promise<CritiqueReport & { project: Project }> {
  const p = project ?? (await bareProject(input))
  const media = p.media ?? { width: 0, height: 0 }
  const v = await nodeVision(input, { width: media.width, height: media.height }, { ...o, noVlm: o.noVlm || !args.vlm })
  return { ...(await runCritique(p, { samples: args.samples ?? 16, vlm: !!args.vlm }, v)), project: p }
}

export async function describeVideoFrame(input: string, project: Project | null, args: { time_sec: number; detail?: 'short' | 'detailed' }, o: NodeVisionOptions = {}) {
  const p = project ?? (await bareProject(input))
  const media = p.media ?? { width: 0, height: 0 }
  const v = await nodeVision(input, { width: media.width, height: media.height }, o)
  return runDescribe(p, { time_sec: args.time_sec, detail: args.detail ?? 'short' }, v)
}
