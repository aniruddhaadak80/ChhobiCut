/**
 * Footage search for the CLI / MCP: index a folder of clips with CLIP on this machine (frames
 * decoded by ffmpeg, embedded by transformers.js), search it by text and lay auto B-roll on a
 * project's V2 track. The same pure ranking and planning code as the web app (src/footage).
 */
import { createHash } from 'node:crypto'
import { open, stat, writeFile } from 'node:fs/promises'
import { basename, extname, resolve } from 'node:path'
import { loadEmbedder, type TransformersLike } from '../../../src/footage/embed'
import { DEFAULT_FOOTAGE_MODEL, findFootageModel } from '../../../src/footage/models'
import type { RgbaFrame } from '../../../src/footage/protocol'
import { searchFootage } from '../../../src/footage/search'
import { brollQueries } from '../../../src/footage/autobroll'
import { parseFootage, serializeFootage } from '../../../src/footage/serialize'
import { FOOTAGE_LIMITS, type FootageClip, type FootageContext, type FootageHit, type FootageIndex } from '../../../src/footage/types'
import type { MediaRef } from '../../../src/nle/schema'
import { ffmpegBin, probe, run } from './media'

export interface FootageModels {
  model: string
  images(frames: RgbaFrame[]): Promise<Float32Array[]>
  texts(texts: string[]): Promise<Float32Array[]>
}

const SIDE = 224
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif'])

/** CLIP on the CPU through transformers.js (downloaded once into the cache dir). */
export function nodeFootageModels(cacheDir: string, model = DEFAULT_FOOTAGE_MODEL): FootageModels {
  if (!findFootageModel(model)) throw new Error(`Unknown footage model ${model}`)
  let embedder: ReturnType<typeof loadEmbedder> | null = null
  const get = () =>
    (embedder ??= (async () => {
      const tf = await import('@huggingface/transformers')
      tf.env.cacheDir = cacheDir
      return loadEmbedder(tf as unknown as TransformersLike, model, ['cpu'])
    })())
  return {
    model,
    images: async (f) => (await get()).images(f),
    texts: async (t) => (await get()).texts(t),
  }
}

/** One square RGBA frame at `t` seconds (ffmpeg scales and centre-crops to 224 px). */
export async function grabFrame(file: string, t: number): Promise<RgbaFrame> {
  const buf = await run(ffmpegBin(), [
    '-v', 'error', '-ss', String(Math.max(0, t)), '-i', file, '-frames:v', '1',
    '-vf', `scale=${SIDE}:${SIDE}:force_original_aspect_ratio=increase,crop=${SIDE}:${SIDE}`,
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-',
  ])
  if (buf.length < SIDE * SIDE * 4) throw new Error(`Could not read a frame of ${basename(file)} at ${t}s`)
  return { width: SIDE, height: SIDE, data: new Uint8ClampedArray(buf.buffer, buf.byteOffset, SIDE * SIDE * 4) }
}

export function sampleTimes(duration: number, interval: number, max: number): number[] {
  if (!(duration > 0)) return [0]
  const step = Math.max(interval, duration / max)
  const out: number[] = []
  for (let t = Math.min(0.5, duration / 2); t < duration && out.length < max; t += step) out.push(Math.round(t * 100) / 100)
  return out
}

export interface IndexOptions {
  files: string[]
  output: string
  /** Seconds between sampled frames (default 2). */
  interval?: number
  maxFramesPerClip?: number
  models: FootageModels
  onProgress?: (done: number, total: number) => void
}

/** Index files (reusing unchanged clips from an existing index at `output`). */
export async function indexFootage(o: IndexOptions): Promise<{ output: string; clips: number; frames: number; reused: number }> {
  if (o.files.length > FOOTAGE_LIMITS.maxClips) throw new Error(`At most ${FOOTAGE_LIMITS.maxClips} files per index`)
  const dim = findFootageModel(o.models.model)?.dim ?? 512
  let old: FootageIndex | null = null
  try {
    const prev = await readFootageIndex(o.output)
    if (prev.model === o.models.model) old = prev
  } catch {
    /* new index */
  }
  const clips: FootageClip[] = []
  let reused = 0
  for (const [i, f] of o.files.entries()) {
    const path = resolve(f)
    const st = await stat(path)
    const fingerprint = `${st.size}:${Math.round(st.mtimeMs)}`
    const prev = old?.clips.find((c) => c.path === path && c.fingerprint === fingerprint)
    if (prev) {
      clips.push(prev)
      reused++
      o.onProgress?.(i + 1, o.files.length)
      continue
    }
    const image = IMAGE_EXT.has(extname(path).toLowerCase())
    const info = image ? { duration: 0, width: 0, height: 0, hasAudio: false } : await probe(path)
    const media: MediaRef = {
      id: `med_${createHash('sha1').update(path).digest('hex').slice(0, 10)}`,
      name: basename(path).slice(0, 400),
      kind: image ? 'image' : 'video',
      mime: image ? `image/${extname(path).slice(1).toLowerCase().replace('jpg', 'jpeg')}` : 'video/mp4',
      duration: info.duration,
      width: info.width,
      height: info.height,
      ...(image ? {} : { hasAudio: info.hasAudio }),
    }
    const times = image ? [0] : sampleTimes(info.duration, o.interval ?? 2, Math.min(o.maxFramesPerClip ?? 60, FOOTAGE_LIMITS.maxFramesPerClip))
    const frames: FootageClip['frames'] = []
    for (let k = 0; k < times.length; k += 8) {
      const batch = times.slice(k, k + 8)
      const imgs = await Promise.all(batch.map((t) => grabFrame(path, t)))
      const vecs = await o.models.images(imgs)
      batch.forEach((t, j) => frames.push({ t, v: vecs[j] }))
    }
    clips.push({ media, path, fingerprint, frames })
    o.onProgress?.(i + 1, o.files.length)
  }
  const index: FootageIndex = { model: o.models.model, dim, clips }
  await writeFile(o.output, serializeFootage(index))
  return { output: o.output, clips: clips.length, frames: clips.reduce((n, c) => n + c.frames.length, 0), reused }
}

export async function readFootageIndex(path: string): Promise<FootageIndex> {
  // One open handle for the size check and the read (no check-then-use race on the path).
  const fh = await open(path, 'r')
  try {
    if ((await fh.stat()).size > 80 * 1024 * 1024) throw new Error('Footage index is larger than 80 MB')
    return parseFootage(await fh.readFile('utf8'))
  } finally {
    await fh.close()
  }
}

/** Embed texts (deduplicated, capped) into a footage context for the synchronous tools. */
export async function footageContextFor(index: FootageIndex, texts: readonly string[], models: FootageModels | null): Promise<FootageContext> {
  const uniq = [...new Set(texts.map((s) => s.trim().slice(0, FOOTAGE_LIMITS.maxQueryChars)).filter(Boolean))].slice(0, FOOTAGE_LIMITS.maxSentences)
  const vectors = new Map<string, Float32Array>()
  if (models && uniq.length) {
    if (models.model !== index.model) throw new Error(`Index was built with ${index.model}; search with the same model`)
    for (let i = 0; i < uniq.length; i += 64) {
      const batch = uniq.slice(i, i + 64)
      const vecs = await models.texts(batch)
      batch.forEach((s, j) => vectors.set(s, vecs[j]))
    }
  }
  return { index, vectors }
}

export async function searchIndex(index: FootageIndex, query: string, topK: number, models: FootageModels | null): Promise<(FootageHit & { path?: string })[]> {
  const ctx = await footageContextFor(index, [query], models)
  const paths = new Map(index.clips.map((c) => [c.media.id, c.path]))
  return searchFootage(ctx, query, { topK }).map((h) => ({ ...h, path: paths.get(h.mediaId) }))
}

export { brollQueries }
