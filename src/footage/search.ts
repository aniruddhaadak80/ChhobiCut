/** Pure ranking of library frames against a text query (cosine) with a keyword fallback. */
import { FOOTAGE_LIMITS, type FootageContext, type FootageHit, type FootageIndex } from './types'

export function dot(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length)
  let s = 0
  for (let i = 0; i < n; i++) s += a[i] * b[i]
  return s
}

/** Scale a vector to unit length in place (zero vectors stay zero). */
export function normalize(v: Float32Array): Float32Array {
  let s = 0
  for (let i = 0; i < v.length; i++) s += v[i] * v[i]
  const n = Math.sqrt(s)
  if (n > 0) for (let i = 0; i < v.length; i++) v[i] /= n
  return v
}

/** Lower-cased word tokens (any script) of at least two characters. */
export function tokens(s: string): string[] {
  return (s.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}\p{N}]{2,}/gu) ?? []).slice(0, 64)
}

const STOP = new Set('the and for with from that this into onto over under your our are was were have has had of to in on at by an a is it'.split(' '))

/** Keyword overlap between a query and a clip name, 0–1 (so the fallback ranks on the same scale). */
export function keywordScore(query: string, name: string): number {
  const q = tokens(query).filter((w) => !STOP.has(w))
  if (!q.length) return 0
  const n = tokens(name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_-]+/g, ' '))
  if (!n.length) return 0
  let hit = 0
  for (const w of q) if (n.some((x) => x === w || (w.length >= 4 && (x.startsWith(w) || w.startsWith(x))))) hit++
  return hit / q.length
}

export interface SearchOptions {
  /** Hits to return (one per clip unless `perClip` > 1). */
  topK?: number
  /** Discard weaker matches (cosine; CLIP text↔image scores sit around 0.15–0.35). */
  minScore?: number
  /** Distinct moments per clip (at least `spacingSec` apart). */
  perClip?: number
  spacingSec?: number
  /** Clips to leave out (already used). */
  exclude?: ReadonlySet<string>
}

/** Rank every indexed frame against one query vector. */
export function searchVector(index: FootageIndex, q: Float32Array, o: SearchOptions = {}): FootageHit[] {
  const topK = Math.max(1, Math.min(o.topK ?? 8, FOOTAGE_LIMITS.maxTopK))
  const perClip = Math.max(1, Math.min(o.perClip ?? 1, 10))
  const spacing = o.spacingSec ?? 3
  const minScore = o.minScore ?? -1
  const hits: FootageHit[] = []
  for (const c of index.clips) {
    if (o.exclude?.has(c.media.id)) continue
    const scored = c.frames.map((f) => ({ t: f.t, s: dot(q, f.v) })).sort((a, b) => b.s - a.s)
    const kept: { t: number; s: number }[] = []
    for (const f of scored) {
      if (f.s < minScore || kept.length >= perClip) break
      if (kept.every((k) => Math.abs(k.t - f.t) >= spacing)) kept.push(f)
    }
    for (const k of kept) hits.push({ mediaId: c.media.id, name: c.media.name, t: k.t, score: round(k.s), via: 'vector' })
  }
  return hits.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name) || a.t - b.t).slice(0, topK)
}

/** Keyword fallback: clips whose file name shares words with the query (middle frame). */
export function searchKeyword(index: FootageIndex, query: string, o: SearchOptions = {}): FootageHit[] {
  const topK = Math.max(1, Math.min(o.topK ?? 8, FOOTAGE_LIMITS.maxTopK))
  const minScore = Math.max(0.01, o.minScore ?? 0.01)
  const hits: FootageHit[] = []
  for (const c of index.clips) {
    if (o.exclude?.has(c.media.id)) continue
    const s = keywordScore(query, c.media.name)
    if (s < minScore) continue
    const mid = c.frames.length ? c.frames[Math.floor(c.frames.length / 2)].t : c.media.duration / 2
    hits.push({ mediaId: c.media.id, name: c.media.name, t: round(mid), score: round(s), via: 'keyword' })
  }
  return hits.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, topK)
}

/** Search with the prepared vector for `query` when there is one, else by file name. */
export function searchFootage(ctx: FootageContext, query: string, o: SearchOptions = {}): FootageHit[] {
  const q = query.trim().slice(0, FOOTAGE_LIMITS.maxQueryChars)
  if (!q) return []
  const v = ctx.vectors?.get(q)
  if (v && v.length === ctx.index.dim) return searchVector(ctx.index, v, o)
  // Cosine thresholds mean nothing for keyword overlap: any shared word counts.
  return searchKeyword(ctx.index, q, { ...o, minScore: undefined })
}

const round = (x: number) => Math.round(x * 1e4) / 1e4

export function frameCount(index: FootageIndex): number {
  return index.clips.reduce((n, c) => n + c.frames.length, 0)
}
