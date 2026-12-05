/**
 * Browser side of footage search: opt-in, frame sampling, the IndexedDB index and the context
 * the agent tools read. Frames are decoded from the user's own files on this device, embedded in
 * the worker, and stored only in this browser's IndexedDB (keyed by model + file fingerprint, so
 * a clip used in several projects is indexed once). Nothing is uploaded.
 */
import { createStore as idbStore, get, set, del, keys } from 'idb-keyval'
import { ALL_FORMATS, BlobSource, CanvasSink, Input } from 'mediabunny'
import { getAssetBlob } from '../broll/assets'
import { timelineOf } from '../nle/project'
import type { MediaRef } from '../nle/schema'
import { createStore, useStore } from '../state/store'
import type { Project } from '../state/project'
import { brollQueries } from './autobroll'
import { embedImages, embedTexts, disposeFootageWorker } from './client'
import { DEFAULT_FOOTAGE_MODEL, findFootageModel } from './models'
import { MAX_BATCH, MAX_SIDE, type RgbaFrame } from './protocol'
import { FOOTAGE_LIMITS, type FootageClip, type FootageContext, type FootageIndex } from './types'

const OPT_IN_KEY = 'chhobicut.footage.optIn'
const MODEL_KEY = 'chhobicut.footage.model'

export interface FootageState {
  enabled: boolean
  model: string
  /** Clips indexed so far / to index in the running job. */
  job: { done: number; total: number; download: number | null } | null
  /** Indexed clips of the open project's bin. */
  indexed: number
  error: string | null
}

function readPref(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function writePref(key: string, v: string | null): void {
  try {
    if (v === null) localStorage.removeItem(key)
    else localStorage.setItem(key, v)
  } catch {
    /* private mode: preference lasts for the session */
  }
}

const savedModel = readPref(MODEL_KEY)
export const footageStore = createStore<FootageState>({
  enabled: readPref(OPT_IN_KEY) === '1',
  model: savedModel && findFootageModel(savedModel) ? savedModel : DEFAULT_FOOTAGE_MODEL,
  job: null,
  indexed: 0,
  error: null,
})

export function useFootage<S>(selector: (s: FootageState) => S): S {
  return useStore(footageStore, selector)
}

const patch = (p: Partial<FootageState>) => footageStore.set((s) => ({ ...s, ...p }))

/** The user agreed to the one-time model download. */
export function setFootageEnabled(on: boolean): void {
  writePref(OPT_IN_KEY, on ? '1' : null)
  patch({ enabled: on, error: null })
  if (!on) disposeFootageWorker()
}

export function setFootageModel(id: string): void {
  if (!findFootageModel(id)) return
  writePref(MODEL_KEY, id)
  disposeFootageWorker()
  cache.clear()
  patch({ model: id, indexed: 0 })
}

/** Low-end devices (≤ 4 GB RAM or ≤ 4 cores) sample fewer frames. */
export function isLowEndDevice(): boolean {
  const n = navigator as Navigator & { deviceMemory?: number }
  return (n.deviceMemory ?? 8) <= 4 || (n.hardwareConcurrency ?? 8) <= 4
}

export function samplingPlan(duration: number, lowEnd: boolean): number[] {
  const interval = lowEnd ? 4 : 2
  const max = lowEnd ? 20 : 60
  if (!(duration > 0)) return [0]
  const step = Math.max(interval, duration / max)
  const out: number[] = []
  for (let t = Math.min(0.5, duration / 2); t < duration && out.length < Math.min(max, FOOTAGE_LIMITS.maxFramesPerClip); t += step) out.push(Math.round(t * 100) / 100)
  return out
}

// ── IndexedDB ───────────────────────────────────────────────────────────

let db: ReturnType<typeof idbStore> | null = null
const store = () => (db ??= idbStore('chhobicut-footage', 'frames'))

interface Stored {
  t: number[]
  v: Float32Array[]
}

/** Clip fingerprint: model + name + byte size + duration (no hashing of the whole file). */
export function fingerprintOf(model: string, m: MediaRef, size: number): string {
  return `${model}|${m.name}|${size}|${Math.round(m.duration * 100)}`
}

/** fingerprint → frames, for the clips of the open project. */
const cache = new Map<string, Stored>()

async function load(fp: string): Promise<Stored | undefined> {
  const hit = cache.get(fp)
  if (hit) return hit
  try {
    const s = await get<Stored>(fp, store())
    if (s && Array.isArray(s.t) && Array.isArray(s.v) && s.t.length === s.v.length) cache.set(fp, s)
    return s
  } catch {
    return undefined
  }
}

/** Forget every indexed clip (Settings → clear footage index). */
export async function clearFootageIndex(): Promise<void> {
  cache.clear()
  try {
    for (const k of await keys(store())) await del(k, store())
  } catch {
    /* nothing stored */
  }
  patch({ indexed: 0 })
}

// ── frames ──────────────────────────────────────────────────────────────

function canvasFrame(src: CanvasImageSource, w: number, h: number): RgbaFrame {
  const scale = Math.min(1, 336 / Math.max(w, h), MAX_SIDE / Math.max(w, h))
  const cw = Math.max(1, Math.round(w * scale))
  const ch = Math.max(1, Math.round(h * scale))
  const canvas = new OffscreenCanvas(cw, ch)
  const g = canvas.getContext('2d', { willReadFrequently: true })
  if (!g) throw new Error('Canvas is not available')
  g.drawImage(src, 0, 0, cw, ch)
  const img = g.getImageData(0, 0, cw, ch)
  return { width: cw, height: ch, data: img.data }
}

async function imageFrames(blob: Blob): Promise<{ t: number; f: RgbaFrame }[]> {
  const bmp = await createImageBitmap(blob)
  try {
    return [{ t: 0, f: canvasFrame(bmp, bmp.width, bmp.height) }]
  } finally {
    bmp.close()
  }
}

/** Decode frames with mediabunny (WebCodecs): no media element or object URL in the DOM. */
async function videoFrames(blob: Blob, times: number[], signal?: AbortSignal): Promise<{ t: number; f: RgbaFrame }[]> {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track) throw new Error('This file has no video track')
    const w = track.displayWidth || 320
    const h = track.displayHeight || 180
    const scale = Math.min(1, 336 / Math.max(w, h))
    const sink = new CanvasSink(track, { width: Math.max(2, Math.round((w * scale) / 2) * 2), height: Math.max(2, Math.round((h * scale) / 2) * 2), poolSize: 2 })
    const out: { t: number; f: RgbaFrame }[] = []
    let i = 0
    for await (const c of sink.canvasesAtTimestamps(times)) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      const t = times[i++]
      if (c) out.push({ t, f: canvasFrame(c.canvas, c.canvas.width, c.canvas.height) })
    }
    return out
  } finally {
    input.dispose()
  }
}

// ── index ───────────────────────────────────────────────────────────────

function libraryMedia(p: Project): MediaRef[] {
  return timelineOf(p).media.filter((m) => m.kind === 'video' || m.kind === 'image').slice(0, FOOTAGE_LIMITS.maxClips)
}

/** Index every video and image in the project's bin that is not indexed yet. */
export async function indexLibrary(p: Project, opts: { signal?: AbortSignal } = {}): Promise<number> {
  const { model, enabled } = footageStore.get()
  if (!enabled) throw new Error('Turn on footage search first')
  const media = libraryMedia(p)
  const lowEnd = isLowEndDevice()
  patch({ job: { done: 0, total: media.length, download: null }, error: null })
  let done = 0
  try {
    for (const m of media) {
      if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      const blob = getAssetBlob(m.id)
      if (blob) {
        const fp = fingerprintOf(model, m, blob.size)
        if (!(await load(fp))) {
          const frames = m.kind === 'image' ? await imageFrames(blob) : await videoFrames(blob, samplingPlan(m.duration, lowEnd), opts.signal)
          const stored: Stored = { t: [], v: [] }
          for (let i = 0; i < frames.length; i += MAX_BATCH) {
            const batch = frames.slice(i, i + MAX_BATCH)
            const vecs = await embedImages(
              model,
              batch.map((x) => x.f),
              { signal: opts.signal, onDownload: (d) => patch({ job: { done, total: media.length, download: d } }) },
            )
            batch.forEach((x, j) => {
              stored.t.push(x.t)
              stored.v.push(vecs[j])
            })
          }
          cache.set(fp, stored)
          await set(fp, stored, store()).catch(() => undefined)
        }
      }
      done++
      patch({ job: { done, total: media.length, download: null } })
    }
  } catch (e) {
    if ((e as Error).name !== 'AbortError') patch({ error: e instanceof Error ? e.message : String(e) })
    throw e
  } finally {
    patch({ job: null })
    await refreshIndexed(p)
  }
  return done
}

/** The index of the open project's bin, from what is stored (no model needed). */
export async function footageIndexOf(p: Project): Promise<FootageIndex> {
  const model = footageStore.get().model
  const clips: FootageClip[] = []
  for (const m of libraryMedia(p)) {
    const blob = getAssetBlob(m.id)
    if (!blob) continue
    const s = await load(fingerprintOf(model, m, blob.size))
    if (s?.t.length) clips.push({ media: m, frames: s.t.map((t, i) => ({ t, v: s.v[i] })) })
  }
  return { model, dim: findFootageModel(model)?.dim ?? clips[0]?.frames[0]?.v.length ?? 512, clips }
}

export async function refreshIndexed(p: Project | null): Promise<void> {
  if (!p) return patch({ indexed: 0 })
  const idx = await footageIndexOf(p)
  patch({ indexed: idx.clips.length })
}

let lastContext: FootageContext | null = null

/** Footage context for the (synchronous) agent tools: the last one prepared. */
export function footageContext(): FootageContext | null {
  return lastContext
}

/** Build the index and embed `texts` (query, transcript sentences) so tools can run synchronously. */
export async function prepareFootageContext(p: Project, texts: readonly string[], signal?: AbortSignal): Promise<FootageContext | null> {
  const index = await footageIndexOf(p)
  if (!index.clips.length) return (lastContext = null)
  const vectors = new Map(lastContext?.index.model === index.model ? lastContext.vectors ?? [] : [])
  const todo = [...new Set(texts.map((s) => s.trim().slice(0, FOOTAGE_LIMITS.maxQueryChars)).filter((s) => s && !vectors.has(s)))]
  if (footageStore.get().enabled) {
    for (let i = 0; i < todo.length; i += 64) {
      const batch = todo.slice(i, i + 64)
      const vecs = await embedTexts(index.model, batch, { signal })
      batch.forEach((s, j) => vectors.set(s, vecs[j]))
    }
  }
  lastContext = { index, vectors }
  return lastContext
}

/** Prepare everything the agent's footage tools might need for this project. */
export function prepareForAgent(p: Project, extra: readonly string[] = [], signal?: AbortSignal): Promise<FootageContext | null> {
  return prepareFootageContext(p, [...extra, ...brollQueries(p)], signal)
}
