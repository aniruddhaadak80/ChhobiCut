import { getMedia } from '../state/media'
import { getProject, updateProject } from '../state/store'
import { fxOf, type AiFx } from './fx'
import { recordAiUse } from '../trust/project-tools'

/** Patch the project's AI effect settings (one undo step; slider drags coalesce by `key`). */
export function setFx(patch: Partial<AiFx> | ((fx: AiFx) => Partial<AiFx>), key?: string): void {
  updateProject(
    (p) => {
      const cur = fxOf(p)
      return { ...p, fx: { ...cur, ...(typeof patch === 'function' ? patch(cur) : patch) } }
    },
    key ? { key } : {},
  )
}

export interface TrackResult {
  /** Share of sampled frames with a face (0..1). */
  coverage: number
  points: number
}

/**
 * Detect faces through the video and switch the project to a 9:16 crop that follows them
 * (centre crop when no face is found). The MediaPipe runtime and model load on first use.
 */
export async function runFaceTracking(onProgress: (p: number) => void, signal?: AbortSignal): Promise<TrackResult> {
  const p = getProject()
  const media = getMedia()
  if (!p?.media || !media) throw new Error('No video loaded')
  const { analyzeFaces } = await import('../reframe/analyze')
  const track = await analyzeFaces(media.blob, p.media.duration, { onProgress, signal })
  updateProject((pp) => ({
    ...pp,
    reframe: { ...pp.reframe, aspect: '9:16', fit: 'fill', x: 0.5, y: 0.5 },
    fx: { ...fxOf(pp), track, faceTrack: track.coverage > 0 },
  }))
  recordAiUse({ tool: 'mediapipe-face', task: 'face-tracking reframe', model: 'MediaPipe BlazeFace', kind: 'ai-model', runtime: 'local' })
  return { coverage: track.coverage, points: track.points.length }
}
