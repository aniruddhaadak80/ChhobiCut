/** Editor actions for the Motion panel: style packs, motion items, grade, LUTs, log detection, reference matching. */
import { audioOf } from '../audio/settings'
import { resolveOverlays } from '../captions/overlays'
import { createFrameProvider } from '../export/decode'
import { deriveEdit, censoredCaptionWords } from '../export/index'
import { fxOf } from '../ai/fx'
import { applyAutoCut } from '../app/actions'
import { keptDuration } from '../engine/cutlist'
import { getMedia } from '../state/media'
import type { Project } from '../state/project'
import { getProject, updateProject } from '../state/store'
import { detectLog, frameStats, type LogGuess } from './grade'
import { LutParseError, MAX_LUT_BYTES, packLut, parseCube } from './lut'
import { getPack, packMotion, type PackContext } from './packs'
import { analyzeReference, matchReference, type ReferenceMatch, type SampleFrame, type StyleProfile } from './reference'
import { motionOf, type Grade, type Look, type MotionItem, type MotionSettings } from './types'

export function patchMotion(fn: (m: MotionSettings) => MotionSettings, key?: string): void {
  updateProject((p) => ({ ...p, motion: fn(motionOf(p)) }), { key })
}

export const patchGrade = (patch: Partial<Grade>, key?: string) => patchMotion((m) => ({ ...m, grade: { ...m.grade, ...patch } }), key)
export const patchLook = (patch: Partial<Look>, key?: string) => patchMotion((m) => ({ ...m, look: { ...m.look, ...patch } }), key)

export function addItem(item: MotionItem): void {
  patchMotion((m) => ({ ...m, items: [...m.items, item].sort((a, b) => a.start - b.start) }))
}

export function updateItem(id: string, patch: Partial<MotionItem>, key?: string): void {
  patchMotion((m) => ({ ...m, items: m.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) }), key)
}

export function removeItem(id: string): void {
  patchMotion((m) => ({ ...m, items: m.items.filter((i) => i.id !== id) }))
}

export function packContext(p: Project): PackContext {
  const { kept, removed } = deriveEdit(p)
  const k = kept.length ? kept : [{ start: 0, end: p.media?.duration ?? 0 }]
  return { words: censoredCaptionWords(p, removed), kept: k, duration: keptDuration(k), title: p.name }
}

/** Apply a style pack to a project (pure): caption style, graphics, transitions, grade, look and music mood. */
export function withPack(p: Project, packId: string): Project {
  const pack = getPack(packId)
  if (!pack) return p
  const current = motionOf(p)
  const motion = packMotion(pack, packContext(p), current.grade.lut)
  const overlays = resolveOverlays(p.overlays)
  const audio = audioOf(p)
  const music =
    pack.music.mood === 'none'
      ? { ...audio.music, enabled: audio.music.enabled && audio.music.source.kind === 'file' }
      : audio.music.source.kind === 'file'
        ? audio.music // never replace the user's own track
        : { ...audio.music, enabled: true, source: { kind: 'bed' as const, id: pack.music.mood }, volumeDb: pack.music.volumeDb }
  return {
    ...p,
    styleId: pack.captionStyle,
    brand: { ...p.brand, positionY: pack.captionY ?? p.brand.positionY, fontFamily: null, textColor: null, activeColor: null, emphasisColor: null },
    overlays: {
      ...overlays,
      progress: pack.progressBar ? { ...overlays.progress, enabled: true, color: pack.progressBar.color, position: pack.progressBar.position } : { ...overlays.progress, enabled: false },
    },
    audio: { ...audio, music },
    motion,
  }
}

export function applyPack(packId: string): void {
  updateProject((p) => withPack(p, packId))
}

/** Remove everything a pack set on the motion layer (keeps captions and a user LUT). */
export function clearMotion(): void {
  patchMotion((m) => ({ items: [], grade: { ...motionOf({}).grade, lut: m.grade.lut, lutStrength: m.grade.lutStrength }, look: motionOf({}).look, packId: null }))
}

// ── LUT import ──

export async function importLut(file: File): Promise<void> {
  if (file.size > MAX_LUT_BYTES) throw new LutParseError('LUT file is too large')
  if (!/\.cube$/i.test(file.name)) throw new LutParseError('Choose a .cube file')
  const lut = parseCube(await file.text())
  const stored = packLut(lut, lut.title || file.name.replace(/\.cube$/i, ''))
  patchGrade({ lut: stored, lutStrength: 1, enabled: true })
}

// ── frame sampling (on-device) ──

const SAMPLE_W = 96

async function mediaDuration(blob: Blob): Promise<number> {
  const url = URL.createObjectURL(blob)
  try {
    const v = document.createElement('video')
    v.muted = true
    v.preload = 'metadata'
    v.src = url
    await new Promise<void>((res, rej) => {
      v.onloadedmetadata = () => res()
      v.onerror = () => rej(new Error('Could not read the video'))
    })
    return Number.isFinite(v.duration) ? v.duration : 0
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Small RGBA frames of a video at `fps`, up to `maxSec` seconds. */
export async function sampleFrames(blob: Blob, fps: number, maxSec: number, onProgress?: (x: number) => void, signal?: AbortSignal): Promise<SampleFrame[]> {
  const duration = Math.min(maxSec, await mediaDuration(blob))
  const times: number[] = []
  for (let t = 0; t < duration; t += 1 / fps) times.push(Math.round(t * 1000) / 1000)
  if (!times.length) return []
  const provider = await createFrameProvider(blob)
  const w = SAMPLE_W
  const h = Math.max(2, Math.round((provider.height / Math.max(1, provider.width)) * w))
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h })
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
  const out: SampleFrame[] = []
  try {
    let i = 0
    for await (const f of provider.frames(times)) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      const img = f.image()
      if (img) {
        ctx.drawImage(img, 0, 0, w, h)
        out.push({ t: times[i], width: w, height: h, data: ctx.getImageData(0, 0, w, h).data })
      }
      i++
      onProgress?.(i / times.length)
      if (i >= times.length) break
    }
  } finally {
    provider.dispose()
  }
  return out
}

// ── auto log detection ──

export async function detectProjectLog(): Promise<LogGuess> {
  const media = getMedia()
  const p = getProject()
  if (!media || !p) return { isLog: false, confidence: 0, profile: 'none' }
  const frames = await sampleFrames(media.blob, 0.5, 20)
  return detectLog(frames.map((f) => frameStats(f.data)), p.media?.name ?? '')
}

// ── edit mine like this ──

export interface ReferenceResult {
  profile: StyleProfile
  match: ReferenceMatch
}

export async function analyzeReferenceFile(file: Blob, onProgress?: (x: number) => void, signal?: AbortSignal): Promise<ReferenceResult> {
  const frames = await sampleFrames(file, 4, 90, (x) => onProgress?.(x * 0.8), signal)
  if (frames.length < 4) throw new Error('The reference video is too short to analyse')
  const profile = analyzeReference(frames)
  let own: StyleProfile | undefined
  const media = getMedia()
  if (media) {
    const mine = await sampleFrames(media.blob, 0.5, 30, (x) => onProgress?.(0.8 + x * 0.2), signal)
    if (mine.length) own = analyzeReference(mine)
  }
  onProgress?.(1)
  return { profile, match: matchReference(profile, own) }
}

/** Apply a reference match: the nearest pack, then the measured pacing and colour on top. */
export function withReference(p: Project, m: ReferenceMatch): Project {
  const next = withPack(p, m.packId)
  const motion = motionOf(next)
  const fx = fxOf(next)
  return {
    ...next,
    cutSettings: { ...next.cutSettings, ...m.cutSettings, silences: true },
    fx: { ...fx, zoom: { enabled: m.zoom > 0.15, intensity: Math.max(0.15, m.zoom) } },
    motion: { ...motion, grade: { ...motion.grade, ...m.grade }, look: { ...motion.look, transition: m.transition } },
  }
}

export function applyReference(m: ReferenceMatch): void {
  updateProject((p) => withReference(p, m))
  // Re-run the silence cut with the reference's tighter (or looser) pacing.
  const p = getProject()
  if (p?.words.length && p.media) applyAutoCut()
}
