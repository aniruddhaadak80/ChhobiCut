/**
 * Subject-aware reframe and caption avoidance (DOM side).
 *
 * `trackSubjects` samples the main video, prefers a detected face and falls back to the salient
 * subject (motion + contrast) so B-roll, products, pets and sports get a crop path too. The path
 * feeds the existing face-tracking crop (`fx.track`), so preview and export follow it unchanged.
 *
 * `avoidCaptions` maps the subject boxes into the output frame and moves the captions to the
 * height that covers the subject least.
 */
import { buildFxPlan, fxOf, reframeAt } from '../ai/fx'
import { isSpaced } from '../ai/translate'
import type { EngineProgress } from '../engine/types'
import { deriveEdit } from '../export'
import { getPreset } from '../captions/presets'
import { outputSize } from '../render/frame'
import { smoothTrack, type FaceSample } from '../reframe/track'
import { getMedia } from '../state/media'
import { getProject, updateProject } from '../state/store'
import { abortError, sampleTimes, VideoFrameReader } from './frames'
import { samplingPlan } from './models'
import { frameSignature, type FrameSig } from './shots'
import { chooseCaptionY, mergeSubject, salientSubject, sourceToOutput, type CaptionPlacement, type Rect, type SubjectBox } from './subjects'
import { visionStore } from './store'

export interface SubjectSample {
  t: number
  box: SubjectBox | null
}

let lastSamples: { projectId: string; samples: SubjectSample[] } | null = null

/** Sample the main video and find the subject in each frame (faces first, then saliency). */
export async function trackSubjects(onProgress?: (p: EngineProgress) => void, signal?: AbortSignal): Promise<SubjectSample[]> {
  const p = getProject()
  const media = getMedia()
  if (!p?.media || !media) throw new Error('No video loaded')
  const { profile } = visionStore.get()
  const fps = Math.min(3, samplingPlan(profile, p.media.duration).fps)
  const times = sampleTimes(p.media.duration, fps)
  const detector = await import('../reframe/detector')
  const det = await detector.loadFaceDetector().catch(() => null)
  const reader = await new VideoFrameReader(media.blob, profile === 'low' ? 192 : 288).open()
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D unavailable')
  const out: SubjectSample[] = []
  let prev: FrameSig | null = null
  try {
    for (let i = 0; i < times.length; i++) {
      if (signal?.aborted) throw abortError()
      const f = await reader.frameAt(times[i])
      const sig = frameSignature(f.t, f.image.data, f.image.width, f.image.height)
      let faces: SubjectBox[] = []
      if (det) {
        canvas.width = f.image.width
        canvas.height = f.image.height
        ctx.putImageData(f.image, 0, 0)
        faces = detector.detectFaces(det, canvas, canvas.width, canvas.height).map((d) => {
          const h = d.size
          const w = (d.size * canvas.height * 0.8) / canvas.width
          return { x: d.x, y: d.y, w, h, score: d.score, kind: 'face' as const }
        })
      }
      out.push({ t: f.t, box: mergeSubject(faces, salientSubject(sig, prev)) })
      prev = sig
      onProgress?.({ stage: 'track', progress: (i + 1) / times.length })
    }
  } finally {
    reader.close()
  }
  lastSamples = { projectId: p.id, samples: out }
  return out
}

/** Turn subject samples into the face-track crop path and switch the project to a 9:16 follow crop. */
export function applySubjectTrack(samples: readonly SubjectSample[]): { coverage: number; faces: number } {
  const fs: FaceSample[] = samples.map((s) =>
    s.box ? { t: s.t, x: s.box.x, y: s.box.y, size: s.box.h, score: s.box.kind === 'face' ? Math.max(0.5, s.box.score) : 0.5 + s.box.score * 0.4 } : { t: s.t, x: 0.5, y: 0.5, size: 0, score: 0 },
  )
  // Salient subjects jitter more than faces: a wider dead zone and slower camera.
  const track = smoothTrack(fs, { deadZone: 0.06, tau: 0.6, maxSpeed: 0.5 })
  updateProject((pp) => ({
    ...pp,
    reframe: { ...pp.reframe, aspect: pp.reframe.aspect === 'original' || pp.reframe.aspect === '16:9' ? '9:16' : pp.reframe.aspect, fit: 'fill', x: 0.5, y: 0.5 },
    fx: { ...fxOf(pp), track, faceTrack: track.coverage > 0 },
  }))
  return { coverage: track.coverage, faces: samples.filter((s) => s.box?.kind === 'face').length }
}

/** Find the subject and reframe to follow it. */
export async function runSubjectReframe(onProgress?: (p: EngineProgress) => void, signal?: AbortSignal) {
  return applySubjectTrack(await trackSubjects(onProgress, signal))
}

/**
 * Move the captions to the height that covers the subject least (one undo step). Reuses the
 * subjects of the last reframe pass, or samples them now.
 */
export async function avoidCaptions(onProgress?: (p: EngineProgress) => void, signal?: AbortSignal): Promise<CaptionPlacement & { moved: boolean }> {
  const p = getProject()
  if (!p?.media) throw new Error('No video loaded')
  const samples = lastSamples?.projectId === p.id ? lastSamples.samples : await trackSubjects(onProgress, signal)
  const { width: W, height: H } = outputSize(p.reframe.aspect, p.media.width, p.media.height, 720)
  const { words } = { words: p.words }
  const fx = buildFxPlan({ fx: fxOf(p), words, meta: p.meta, styleEmphasis: getPreset(p.styleId).emphasis, spaced: isSpaced(p.language) })
  const { kept } = deriveEdit(p)
  const inEdit = (t: number) => kept.some((r) => t >= r.start && t < r.end)
  const rects: (Rect | null)[] = samples
    .filter((s) => inEdit(s.t))
    .map((s) => (s.box ? sourceToOutput(s.box, reframeAt(p.reframe, fx, s.t, p.media!.width, p.media!.height, W, H), p.media!.width, p.media!.height, W, H) : null))
  const style = getPreset(p.styleId)
  // Caption block height grows with the font size and the number of lines.
  const captionH = Math.min(0.3, style.font.size * p.brand.scale * (Math.min(W, H) / H) * 2.6)
  const pick = chooseCaptionY(rects, W, H, { captionH, current: p.brand.positionY })
  const moved = Math.abs(pick.positionY - p.brand.positionY) > 1e-3
  if (moved) updateProject((pp) => ({ ...pp, brand: { ...pp.brand, positionY: pick.positionY } }))
  return { ...pick, moved }
}
