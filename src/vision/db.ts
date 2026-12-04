/**
 * IndexedDB cache for vision analysis (embeddings, motion, shots) per media item, in its own
 * database so clearing it never touches projects. Falls back to memory without IndexedDB.
 */
import { createStore as createIdb, del, get, keys, set } from 'idb-keyval'
import type { MediaAnalysis } from './analyze'

const db = typeof indexedDB !== 'undefined' ? createIdb('chhobicut-vision', 'kv') : undefined
const mem = new Map<string, MediaAnalysis>()

/** Bump when the stored shape or the analysis maths changes. */
export const ANALYSIS_VERSION = 1

export async function loadAnalysis(key: string): Promise<MediaAnalysis | null> {
  const m = mem.get(key)
  if (m) return m
  if (!db) return null
  try {
    const a = await get<MediaAnalysis>(`a:${key}`, db)
    if (!a || a.version !== ANALYSIS_VERSION) return null
    mem.set(key, a)
    return a
  } catch {
    return null
  }
}

export async function saveAnalysis(a: MediaAnalysis): Promise<void> {
  mem.set(a.key, a)
  if (!db) return
  try {
    await set(`a:${a.key}`, a, db)
  } catch (err) {
    console.warn('[vision] could not cache analysis', err)
  }
}

/** Drop the cached analysis of every media item of a project (prefix match on the key). */
export async function clearAnalyses(prefix: string): Promise<void> {
  for (const k of [...mem.keys()]) if (k.startsWith(prefix)) mem.delete(k)
  if (!db) return
  try {
    for (const k of await keys(db)) if (typeof k === 'string' && k.startsWith(`a:${prefix}`)) await del(k, db)
  } catch {
    /* ignore */
  }
}
