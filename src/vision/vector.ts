/**
 * Small vector maths for semantic footage search (pure, worker-safe): normalisation, cosine
 * similarity over a packed embedding matrix, and a top-k search that keeps results spread out in
 * time so one long shot cannot fill the whole result list.
 */

/** L2-normalise in place and return the same array. Zero vectors stay zero. */
export function normalize(v: Float32Array): Float32Array {
  let s = 0
  for (let i = 0; i < v.length; i++) s += v[i] * v[i]
  const n = Math.sqrt(s)
  if (n > 0) for (let i = 0; i < v.length; i++) v[i] /= n
  return v
}

export function dot(a: ArrayLike<number>, b: ArrayLike<number>, bOffset = 0, len = a.length): number {
  let s = 0
  for (let i = 0; i < len; i++) s += a[i] * b[bOffset + i]
  return s
}

/** Cosine similarity of two vectors (any scale). */
export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length || !a.length) return 0
  let ab = 0
  let aa = 0
  let bb = 0
  for (let i = 0; i < a.length; i++) {
    ab += a[i] * b[i]
    aa += a[i] * a[i]
    bb += b[i] * b[i]
  }
  return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0
}

/** Average of several vectors, normalised (prompt ensembling). */
export function meanVector(vs: readonly Float32Array[]): Float32Array {
  const dim = vs[0]?.length ?? 0
  const out = new Float32Array(dim)
  for (const v of vs) for (let i = 0; i < dim; i++) out[i] += v[i]
  return normalize(out)
}

/** A packed set of normalised embeddings for one media item, with the time of each row. */
export interface EmbeddingIndex {
  dim: number
  /** Row-major, `times.length * dim` values, each row unit length. */
  data: Float32Array
  times: number[]
}

export interface SearchHit {
  /** Row in the index. */
  row: number
  t: number
  score: number
}

export interface SearchOptions {
  k?: number
  /** Hits closer than this many seconds to a better hit are dropped (default 2 s). */
  minGapSec?: number
  /** Ignore hits below this cosine score. */
  minScore?: number
  /** Extra per-row score added before ranking (e.g. transcript matches). */
  boost?: (t: number, row: number) => number
}

/** Cosine score of every row against a unit query. */
export function scoreAll(index: EmbeddingIndex, query: Float32Array): Float32Array {
  const n = index.times.length
  const out = new Float32Array(n)
  if (query.length !== index.dim) return out
  for (let r = 0; r < n; r++) out[r] = dot(query, index.data, r * index.dim, index.dim)
  return out
}

/** Best rows for a query, spread at least `minGapSec` apart, best first. */
export function searchIndex(index: EmbeddingIndex, query: Float32Array, opts: SearchOptions = {}): SearchHit[] {
  const k = opts.k ?? 12
  const gap = opts.minGapSec ?? 2
  const minScore = opts.minScore ?? -Infinity
  const scores = scoreAll(index, query)
  const all: SearchHit[] = []
  for (let r = 0; r < scores.length; r++) {
    const score = scores[r] + (opts.boost?.(index.times[r], r) ?? 0)
    if (score >= minScore) all.push({ row: r, t: index.times[r], score })
  }
  all.sort((a, b) => b.score - a.score || a.t - b.t)
  const out: SearchHit[] = []
  for (const h of all) {
    if (out.length >= k) break
    if (out.some((o) => Math.abs(o.t - h.t) < gap)) continue
    out.push(h)
  }
  return out
}

/** Pack rows into one index (rows are normalised on the way in). */
export function packIndex(rows: readonly { t: number; v: Float32Array }[]): EmbeddingIndex {
  const dim = rows[0]?.v.length ?? 0
  const sorted = [...rows].sort((a, b) => a.t - b.t)
  const data = new Float32Array(sorted.length * dim)
  sorted.forEach((r, i) => data.set(normalize(Float32Array.from(r.v)), i * dim))
  return { dim, data, times: sorted.map((r) => r.t) }
}

/** Row `i` of an index as its own vector (a view, no copy). */
export function rowOf(index: EmbeddingIndex, i: number): Float32Array {
  return index.data.subarray(i * index.dim, (i + 1) * index.dim)
}

/**
 * Visual novelty per row: 1 − cosine to the running mean of the previous `window` rows. A new
 * place, person or angle scores high; a static talking head scores near 0.
 */
export function noveltySeries(index: EmbeddingIndex, window = 8): Float32Array {
  const n = index.times.length
  const out = new Float32Array(n)
  const { dim } = index
  const acc = new Float32Array(dim)
  for (let r = 0; r < n; r++) {
    const from = Math.max(0, r - window)
    const count = r - from
    if (count > 0) {
      const sim = dot(acc, index.data, r * dim, dim) / count
      out[r] = Math.max(0, Math.min(1, 1 - sim))
    }
    for (let i = 0; i < dim; i++) acc[i] += index.data[r * dim + i]
    if (r - window >= 0) for (let i = 0; i < dim; i++) acc[i] -= index.data[(r - window) * dim + i]
  }
  return out
}
