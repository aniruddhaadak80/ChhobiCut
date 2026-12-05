/**
 * Semantic footage search: shared types.
 *
 * A footage index holds one L2-normalised image embedding per sampled frame of every clip in
 * the user's local library (the project's media bin in the app, a folder of files in the CLI).
 * Text queries are embedded by the same CLIP/SigLIP model, so a cosine score ranks frames by
 * how well they match a sentence. Nothing here touches the network or the DOM.
 */
import type { MediaRef } from '../nle/schema'

/** One sampled frame: `t` seconds into the clip and its unit-length embedding. */
export interface FootageFrame {
  t: number
  v: Float32Array
}

/** One library clip. `media` is the bin entry it maps to (B-roll proposals reference `media.id`). */
export interface FootageClip {
  media: MediaRef
  /** Absolute path (CLI / MCP only; never stored by the browser). */
  path?: string
  /** Size + mtime fingerprint, so re-indexing skips unchanged files. */
  fingerprint?: string
  frames: FootageFrame[]
}

export interface FootageIndex {
  /** Model id the vectors came from (queries must use the same one). */
  model: string
  dim: number
  clips: FootageClip[]
}

/** Text → vector cache prepared before a (synchronous) tool run. */
export type TextVectors = ReadonlyMap<string, Float32Array>

/** What the `find_footage` / `auto_broll` tools read from `ToolContext.footage`. */
export interface FootageContext {
  index: FootageIndex
  /** Embeddings of the query / transcript sentences. Missing texts fall back to keyword matching. */
  vectors?: TextVectors
}

export interface FootageHit {
  mediaId: string
  name: string
  /** Best-matching frame time inside the clip (seconds). */
  t: number
  /** Cosine similarity (or keyword score scaled to the same 0–1 range when no vectors). */
  score: number
  /** 'vector' when a text embedding was used, 'keyword' for the file-name fallback. */
  via: 'vector' | 'keyword'
}

/** Limits that keep an index file, a worker message or an MCP argument from exhausting memory. */
export const FOOTAGE_LIMITS = {
  maxClips: 2000,
  maxFramesPerClip: 600,
  maxFrames: 60_000,
  minDim: 16,
  maxDim: 1536,
  maxQueryChars: 300,
  maxTopK: 50,
  maxSentences: 400,
} as const
