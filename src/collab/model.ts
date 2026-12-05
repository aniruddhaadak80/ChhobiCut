/**
 * Yjs CRDT model of a ChhobiCut project.
 *
 * The project is plain JSON in the editor store. Here it is mirrored into a Y.Doc so that two
 * people editing at once merge instead of overwriting each other:
 *
 * - Scalar and small top-level fields (name, style, brand, reframe, ...) live in the `fields`
 *   map, one entry per key: the last writer wins per field, not per project.
 * - Collections whose items carry an `id` are split into an id → item map plus an order array,
 *   so concurrent edits to different words, clips, tracks, media or sequences all survive:
 *   `words`, `tl.media`, `tl.sequences`, `tl.tracks:<sequenceId>`, `tl.clips:<trackId>`.
 *
 * `writeProject` diffs against what is already in the doc and only touches what changed, so a
 * one-clip edit sends a few hundred bytes. `readProject` materialises the doc back into a project
 * and repairs what concurrent edits can legitimately produce (an id listed twice, a clip whose
 * media another peer removed, an active sequence another peer deleted). The result is then
 * validated by `validateCollabProject` before it ever reaches the editor.
 */
import * as Y from 'yjs'
import type { Project } from '../state/project'
import { projectBodySchema, timelineSchema, type Clip, type MediaRef, type Sequence, type Timeline, type Track } from '../nle/schema'

type Json = null | boolean | number | string | Json[] | { [k: string]: Json }
type Item = { id: string } & Record<string, unknown>

/** Top-level project keys stored as collections or handled specially, never in `fields`. */
const SPECIAL = new Set(['words', 'timeline'])

const FIELDS = 'fields'
const TL = 'tl'

/** Same value? Cheap structural equality for JSON (key order independent). */
export function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!jsonEqual(a[i], b[i])) return false
    return true
  }
  if (Array.isArray(b)) return false
  const ak = Object.keys(a as object).filter((k) => (a as Record<string, unknown>)[k] !== undefined)
  const bk = Object.keys(b as object).filter((k) => (b as Record<string, unknown>)[k] !== undefined)
  if (ak.length !== bk.length) return false
  for (const k of ak) if (!jsonEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false
  return true
}

/** Drop `undefined` (Yjs cannot store it) by a JSON round trip. */
function toJson(v: unknown): Json {
  return v === undefined ? null : (JSON.parse(JSON.stringify(v)) as Json)
}

function itemsMap(doc: Y.Doc, name: string): Y.Map<Json> {
  return doc.getMap<Json>(`c:${name}`)
}
function orderArray(doc: Y.Doc, name: string): Y.Array<string> {
  return doc.getArray<string>(`o:${name}`)
}

/** Write an id-keyed collection: only changed items are rewritten, order edits are minimal. */
function writeCollection(doc: Y.Doc, name: string, items: readonly Item[]): void {
  const map = itemsMap(doc, name)
  const order = orderArray(doc, name)
  const ids = items.map((i) => i.id)
  const keep = new Set(ids)
  for (const it of items) {
    const prev = map.get(it.id)
    const next = toJson(it)
    if (prev === undefined || !jsonEqual(prev, next)) map.set(it.id, next)
  }
  for (const k of Array.from(map.keys())) if (!keep.has(k)) map.delete(k)
  const current = order.toArray()
  if (current.length === ids.length && current.every((v, i) => v === ids[i])) return
  // Minimal edit: keep the common prefix and suffix, replace the middle.
  let start = 0
  while (start < current.length && start < ids.length && current[start] === ids[start]) start++
  let endCur = current.length
  let endNew = ids.length
  while (endCur > start && endNew > start && current[endCur - 1] === ids[endNew - 1]) {
    endCur--
    endNew--
  }
  if (endCur > start) order.delete(start, endCur - start)
  if (endNew > start) order.insert(start, ids.slice(start, endNew))
}

/** Read a collection in a deterministic order: listed ids first (deduplicated), then strays by id. */
function readCollection<T>(doc: Y.Doc, name: string): T[] {
  const map = itemsMap(doc, name)
  const seen = new Set<string>()
  const out: T[] = []
  for (const id of orderArray(doc, name).toArray()) {
    if (typeof id !== 'string' || seen.has(id)) continue
    const v = map.get(id)
    if (v === undefined || v === null || typeof v !== 'object' || Array.isArray(v)) continue
    seen.add(id)
    out.push({ ...(v as object), id } as unknown as T)
  }
  const strays = Array.from(map.keys())
    .filter((k) => !seen.has(k))
    .sort()
  for (const id of strays) {
    const v = map.get(id)
    if (v && typeof v === 'object' && !Array.isArray(v)) out.push({ ...(v as object), id } as unknown as T)
  }
  return out
}

function clearCollection(doc: Y.Doc, name: string): void {
  writeCollection(doc, name, [])
}

/** Names of every collection a timeline uses (for cleanup of removed sequences / tracks). */
function timelineCollections(tl: Timeline | undefined): Set<string> {
  const out = new Set<string>()
  if (!tl) return out
  for (const s of tl.sequences) {
    out.add(`tl.tracks:${s.id}`)
    for (const t of s.tracks) out.add(`tl.clips:${t.id}`)
  }
  return out
}

/** Mirror `project` into `doc` (one transaction). Unchanged parts are left untouched. */
export function writeProject(doc: Y.Doc, project: Project, origin: unknown = null): void {
  doc.transact(() => {
    const fields = doc.getMap<Json>(FIELDS)
    const p = project as unknown as Record<string, unknown>
    for (const [k, v] of Object.entries(p)) {
      if (SPECIAL.has(k) || v === undefined) continue
      const next = toJson(v)
      const prev = fields.get(k)
      if (prev === undefined || !jsonEqual(prev, next)) fields.set(k, next)
    }
    for (const k of Array.from(fields.keys())) if (!(k in p) || p[k] === undefined) fields.delete(k)

    writeCollection(doc, 'words', project.words as unknown as Item[])

    const tlMeta = doc.getMap<Json>(TL)
    const before = readTimelineCollectionNames(doc)
    const tl = project.timeline
    if (!tl) {
      if (tlMeta.get('present') !== false) tlMeta.set('present', false)
      writeCollection(doc, 'tl.media', [])
      writeCollection(doc, 'tl.sequences', [])
      for (const name of before) clearCollection(doc, name)
      return
    }
    if (tlMeta.get('present') !== true) tlMeta.set('present', true)
    if (tlMeta.get('activeSequenceId') !== tl.activeSequenceId) tlMeta.set('activeSequenceId', tl.activeSequenceId)
    writeCollection(doc, 'tl.media', tl.media as unknown as Item[])
    writeCollection(
      doc,
      'tl.sequences',
      tl.sequences.map(({ tracks: _tracks, ...rest }) => rest as Item),
    )
    for (const s of tl.sequences) {
      writeCollection(
        doc,
        `tl.tracks:${s.id}`,
        s.tracks.map(({ clips: _clips, ...rest }) => rest as Item),
      )
      for (const t of s.tracks) writeCollection(doc, `tl.clips:${t.id}`, t.clips as unknown as Item[])
    }
    const now = timelineCollections(tl)
    for (const name of before) if (!now.has(name)) clearCollection(doc, name)
  }, origin)
}

/** Every `tl.tracks:*` / `tl.clips:*` collection that currently holds something. */
function readTimelineCollectionNames(doc: Y.Doc): string[] {
  const out: string[] = []
  for (const key of doc.share.keys()) {
    if (!key.startsWith('c:tl.tracks:') && !key.startsWith('c:tl.clips:')) continue
    if (doc.getMap(key).size > 0) out.push(key.slice(2))
  }
  return out
}

/**
 * Materialise the doc into a project, or null when the doc holds no project yet.
 * Concurrent-edit artefacts are repaired here (see the file comment); anything else that is
 * wrong is left for `validateCollabProject` to refuse.
 */
export function readProject(doc: Y.Doc): Project | null {
  const fields = doc.getMap<Json>(FIELDS)
  if (fields.size === 0 || typeof fields.get('id') !== 'string') return null
  const out: Record<string, unknown> = {}
  for (const [k, v] of fields.entries()) if (!SPECIAL.has(k)) out[k] = v
  out.words = readCollection(doc, 'words')
  const tlMeta = doc.getMap<Json>(TL)
  if (tlMeta.get('present') === true) {
    const media = readCollection<MediaRef>(doc, 'tl.media')
    const mediaIds = new Set(media.map((m) => m.id))
    const usedIds = new Set<string>()
    const sequences: Sequence[] = []
    for (const s of readCollection<Omit<Sequence, 'tracks'>>(doc, 'tl.sequences')) {
      const tracks: Track[] = []
      for (const t of readCollection<Omit<Track, 'clips'>>(doc, `tl.tracks:${s.id}`)) {
        if (usedIds.has(t.id)) continue
        usedIds.add(t.id)
        const clips: Clip[] = []
        for (const c of readCollection<Clip>(doc, `tl.clips:${t.id}`)) {
          // A clip moved to another track by two peers at once: keep the first copy.
          if (usedIds.has(c.id)) continue
          // A clip whose media another peer removed from the bin.
          if (c.source?.type === 'media' && !mediaIds.has(c.source.mediaId)) continue
          usedIds.add(c.id)
          clips.push(c)
        }
        tracks.push({ ...t, clips } as Track)
      }
      if (usedIds.has(s.id)) continue
      usedIds.add(s.id)
      sequences.push({ ...s, tracks } as Sequence)
    }
    if (sequences.length) {
      const active = tlMeta.get('activeSequenceId')
      const activeSequenceId = typeof active === 'string' && sequences.some((s) => s.id === active) ? active : sequences[0].id
      out.timeline = { media, sequences, activeSequenceId }
    }
  }
  return out as unknown as Project
}

const collabProjectSchema = projectBodySchema.extend({ timeline: timelineSchema.optional() })

export class CollabValidationError extends Error {
  override name = 'CollabValidationError'
}

/** Validate a project that came from peers. Throws `CollabValidationError` with the first issue. */
export function validateCollabProject(p: unknown): Project {
  const r = collabProjectSchema.safeParse(p)
  if (!r.success) {
    const issue = r.error.issues[0]
    throw new CollabValidationError(`${issue?.path.join('.') || 'project'}: ${issue?.message ?? 'invalid'}`)
  }
  return p as Project
}
