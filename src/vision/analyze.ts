/**
 * One analysis pass over a media item: sample frames, build signatures (shots, black frames,
 * motion), and, when footage search is on, CLIP-embed a subset of frames in the vision worker.
 * Results are cached in IndexedDB per media item, so a second run (or a reload) is instant.
 */
import type { Device, EngineProgress } from '../engine/types'
import type { TimeRange } from '../engine/types'
import { ANALYSIS_VERSION, loadAnalysis, saveAnalysis } from './db'
import { embedFrames } from './client'
import { abortError, imageFrame, sampleTimes, toFrameData, VideoFrameReader } from './frames'
import { CLIP_ID, samplingPlan, type VisionProfile } from './models'
import type { FrameData } from './protocol'
import { changeSeries, detectBlackRanges, detectBoundaries, frameSignature, motionSeries, shotsFromBoundaries, type FrameSig, type Shot, type ShotBoundary } from './shots'
import { noveltySeries, packIndex } from './vector'

export interface MediaAnalysis {
  version: number
  key: string
  duration: number
  profile: VisionProfile
  /** Analysis sample times and per-sample series (same length). */
  times: number[]
  change: number[]
  motion: number[]
  /** Mean luma per sample (0..1), for black checks and the critic. */
  mean: number[]
  boundaries: ShotBoundary[]
  shots: Shot[]
  blacks: TimeRange[]
  /** CLIP index (absent when search was off). */
  embed?: { model: string; dim: number; data: Float32Array; times: number[] }
  /** Visual novelty per analysis sample (CLIP drift when embedded, else histogram change). */
  novelty: number[]
}

export interface AnalyzeInput {
  key: string
  blob: Blob
  kind: 'video' | 'image'
  duration: number
  profile: VisionProfile
  /** Also build the CLIP search index. */
  embed: boolean
  device: Device
  onProgress?: (p: EngineProgress) => void
  signal?: AbortSignal
  /** Reuse a cached result when it covers what is asked (default true). */
  cache?: boolean
}

const BATCH = 8

/** Analyse (or load from cache) one media item. */
export async function analyzeMedia(input: AnalyzeInput): Promise<MediaAnalysis> {
  if (input.cache !== false) {
    const cached = await loadAnalysis(input.key)
    if (cached && cached.profile === input.profile && (!input.embed || cached.embed?.model === CLIP_ID)) return cached
  }
  const report = (stage: string, progress: number, detail?: string) => input.onProgress?.({ stage, progress, detail })
  const embedQueue: { t: number; frame: FrameData }[] = []
  const embedRows: { t: number; v: Float32Array }[] = []
  const flush = async () => {
    if (!embedQueue.length) return
    const batch = embedQueue.splice(0, embedQueue.length)
    const res = await embedFrames(
      batch.map((b) => b.frame),
      { device: input.device, profile: input.profile, signal: input.signal, onProgress: (p) => (p.stage === 'download' ? report('download', p.progress) : undefined) },
    )
    res.rows.forEach((v, i) => embedRows.push({ t: batch[i].t, v }))
  }

  const sigs: FrameSig[] = []
  if (input.kind === 'image') {
    const f = await imageFrame(input.blob)
    sigs.push(frameSignature(0, f.image.data, f.image.width, f.image.height))
    if (input.embed) {
      embedQueue.push({ t: 0, frame: toFrameData(f.image) })
      await flush()
    }
  } else {
    // CLIP looks at 224 px; without the search index a smaller frame is enough for signatures.
    const short = input.embed ? 224 : samplingPlan(input.profile, input.duration || 60).size
    const reader = await new VideoFrameReader(input.blob, short).open()
    try {
      const duration = input.duration || reader.duration
      const plan = samplingPlan(input.profile, duration)
      const times = sampleTimes(duration, plan.fps)
      let nextEmbed = 0
      for (let i = 0; i < times.length; i++) {
        if (input.signal?.aborted) throw abortError()
        const f = await reader.frameAt(times[i])
        sigs.push(frameSignature(f.t, f.image.data, f.image.width, f.image.height))
        if (input.embed && f.t >= nextEmbed) {
          embedQueue.push({ t: f.t, frame: toFrameData(f.image) })
          nextEmbed = f.t + plan.embedEvery - 1e-6
          if (embedQueue.length >= BATCH) await flush()
        }
        report('analyze', (i + 1) / times.length)
      }
      if (input.embed) await flush()
    } finally {
      reader.close()
    }
  }

  const duration = input.kind === 'image' ? 0 : input.duration || (sigs.length ? sigs[sigs.length - 1].t : 0)
  const boundaries = input.kind === 'image' ? [] : detectBoundaries(sigs)
  const change = changeSeries(sigs)
  let novelty: number[] = change.map((c) => Math.min(1, c * 2))
  let embed: MediaAnalysis['embed']
  if (embedRows.length) {
    const index = packIndex(embedRows)
    embed = { model: CLIP_ID, dim: index.dim, data: index.data, times: index.times }
    // Spread CLIP novelty onto the analysis samples (hold the latest embedded value).
    const nov = noveltySeries(index)
    let j = 0
    novelty = sigs.map((s) => {
      while (j + 1 < index.times.length && index.times[j + 1] <= s.t) j++
      return nov[j] ?? 0
    })
  }
  const result: MediaAnalysis = {
    version: ANALYSIS_VERSION,
    key: input.key,
    duration,
    profile: input.profile,
    times: sigs.map((s) => s.t),
    change,
    motion: Array.from(motionSeries(sigs, boundaries)),
    mean: sigs.map((s) => s.mean),
    boundaries,
    shots: input.kind === 'image' ? [] : shotsFromBoundaries(boundaries, duration),
    blacks: input.kind === 'image' ? [] : detectBlackRanges(sigs),
    embed,
    novelty,
  }
  await saveAnalysis(result)
  return result
}
