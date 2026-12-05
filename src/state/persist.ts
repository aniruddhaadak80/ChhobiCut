import { createStore as createIdb, del, get, keys, set } from 'idb-keyval'
import type { Project } from './project'
import { projectStore } from './store'
import { checkStorageHeadroom, reportStorageError, reportStorageOk } from './storage-health'

const db = typeof indexedDB !== 'undefined' ? createIdb('chhobicut', 'kv') : undefined

export interface ProjectSummary {
  id: string
  name: string
  updatedAt: number
  duration: number
  styleId: string
  words: number
}

const INDEX_KEY = 'projects'

export async function listProjects(): Promise<ProjectSummary[]> {
  if (!db) return []
  return ((await get<ProjectSummary[]>(INDEX_KEY, db)) ?? []).sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function saveProject(p: Project): Promise<void> {
  if (!db) return
  await set(`project:${p.id}`, p, db)
  const index = (await get<ProjectSummary[]>(INDEX_KEY, db)) ?? []
  const summary: ProjectSummary = {
    id: p.id,
    name: p.name,
    updatedAt: p.updatedAt,
    duration: p.media?.duration ?? 0,
    styleId: p.styleId,
    words: p.words.length,
  }
  await set(INDEX_KEY, [summary, ...index.filter((s) => s.id !== p.id)].slice(0, 30), db)
}

export async function loadStoredProject(id: string): Promise<{ project: Project; media: Blob | null } | null> {
  if (!db) return null
  const project = await get<Project>(`project:${id}`, db)
  if (!project) return null
  const media = (await get<Blob>(`media:${id}`, db)) ?? null
  return { project, media }
}

export async function saveMedia(id: string, blob: Blob): Promise<void> {
  if (!db) return
  try {
    await set(`media:${id}`, blob, db)
  } catch (err) {
    // Quota exceeded: the project still saves, the video just has to be re-dropped.
    reportStorageError(err)
    console.warn('[chhobicut] could not store media', err)
  }
}

/** Uploaded background-music file for a project (Audio panel). */
const musicMem = new Map<string, Blob>()
export async function saveMusic(id: string, blob: Blob): Promise<void> {
  musicMem.set(id, blob)
  if (!db) return
  try {
    await set(`music:${id}`, blob, db)
  } catch (err) {
    reportStorageError(err)
    console.warn('[chhobicut] could not store music', err)
  }
}

export async function loadMusic(id: string): Promise<Blob | null> {
  const m = musicMem.get(id)
  if (m) return m
  if (!db) return null
  const b = (await get<Blob>(`music:${id}`, db)) ?? null
  if (b) musicMem.set(id, b)
  return b
}

export async function deleteProject(id: string): Promise<void> {
  if (!db) return
  await del(`project:${id}`, db)
  await del(`media:${id}`, db)
  await del(`thumb:${id}`, db)
  await del(`music:${id}`, db)
  await deleteAssets(id)
  const index = (await get<ProjectSummary[]>(INDEX_KEY, db)) ?? []
  await set(INDEX_KEY, index.filter((s) => s.id !== id), db)
}

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'
let status: SaveStatus = 'idle'
const statusListeners = new Set<(s: SaveStatus) => void>()
export function onSaveStatus(fn: (s: SaveStatus) => void): () => void {
  statusListeners.add(fn)
  fn(status)
  return () => {
    statusListeners.delete(fn)
  }
}
function setStatus(s: SaveStatus) {
  status = s
  statusListeners.forEach((f) => f(s))
}

let flushPending: (() => void) | null = null

/** Save a pending autosave right away (e.g. when leaving the editor). */
export function flushAutosave(): void {
  flushPending?.()
}

/** Debounced autosave of the open project to IndexedDB. Returns an unsubscribe. */
export function startAutosave(delay = 700): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let last: Project | null = projectStore.get().project
  let pending: Project | null = null
  const save = () => {
    clearTimeout(timer)
    const p = pending
    pending = null
    if (!p) return
    saveProject(p)
      .then(() => {
        reportStorageOk()
        setStatus('saved')
        void checkStorageHeadroom()
      })
      .catch((err) => {
        reportStorageError(err)
        setStatus('error')
      })
  }
  flushPending = save
  const unsub = projectStore.subscribe(() => {
    const p = projectStore.get().project
    if (!p || p === last) return
    last = p
    pending = p
    clearTimeout(timer)
    setStatus('saving')
    timer = setTimeout(save, delay)
  })
  // Closing the tab, switching apps on a phone or the OS freezing the page used to drop the
  // last edits still waiting on the debounce: write them straight away instead.
  const onHide = () => save()
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') save()
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', onHide)
    document.addEventListener('visibilitychange', onVisibility)
  }
  return () => {
    clearTimeout(timer)
    if (flushPending === save) flushPending = null
    unsub()
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', onHide)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }
}

// ── project dashboard helpers ──────────────────────────────────────────

/** Rename a stored project without opening it. */
export async function renameStoredProject(id: string, name: string): Promise<void> {
  if (!db) return
  const p = await get<Project>(`project:${id}`, db)
  if (!p) return
  await saveProject({ ...p, name, updatedAt: Date.now() })
}

/** Copy a stored project (and its video and thumbnail) under a new id. Returns the new summary id. */
export async function duplicateStoredProject(id: string, newId: string, name: string): Promise<string | null> {
  if (!db) return null
  const p = await get<Project>(`project:${id}`, db)
  if (!p) return null
  const now = Date.now()
  const [media, thumb] = await Promise.all([get<Blob>(`media:${id}`, db), get<Blob>(`thumb:${id}`, db)])
  if (media) await saveMedia(newId, media)
  if (thumb) await set(`thumb:${newId}`, thumb, db)
  const music = await get<Blob>(`music:${id}`, db)
  if (music) await saveMusic(newId, music)
  for (const assetId of projectAssetIds(p)) {
    const b = await get<Blob>(`asset:${id}:${assetId}`, db)
    if (b) await saveAsset(newId, assetId, b)
  }
  await saveProject({ ...structuredClone(p), id: newId, name, createdAt: now, updatedAt: now })
  return newId
}

export async function loadStoredMedia(id: string): Promise<Blob | null> {
  if (!db) return null
  return (await get<Blob>(`media:${id}`, db)) ?? null
}

export async function getThumb(id: string): Promise<Blob | null> {
  if (!db) return null
  return (await get<Blob>(`thumb:${id}`, db)) ?? null
}

export async function saveThumb(id: string, blob: Blob): Promise<void> {
  if (!db) return
  try {
    await set(`thumb:${id}`, blob, db)
  } catch {
    /* quota: thumbnails are a nicety */
  }
}

// ── B-roll media and timeline media bin ─────────────────────────────

/** Ids of every extra media file a project keeps (B-roll assets and the timeline's media bin). */
export function projectAssetIds(p: Pick<Project, 'broll' | 'timeline'>): string[] {
  return [...new Set([...(p.broll?.assets ?? []).map((a) => a.id), ...(p.timeline?.media ?? []).map((m) => m.id)])]
}

export async function saveAsset(projectId: string, assetId: string, blob: Blob): Promise<void> {
  if (!db) return
  try {
    await set(`asset:${projectId}:${assetId}`, blob, db)
  } catch (err) {
    reportStorageError(err)
    console.warn('[chhobicut] could not store B-roll media', err)
  }
}

export async function loadAssets(projectId: string, ids: readonly string[]): Promise<Record<string, Blob>> {
  const out: Record<string, Blob> = {}
  if (!db) return out
  for (const id of ids) {
    const b = await get<Blob>(`asset:${projectId}:${id}`, db)
    if (b) out[id] = b
  }
  return out
}

async function deleteAssets(projectId: string): Promise<void> {
  if (!db) return
  const prefix = `asset:${projectId}:`
  for (const k of await keys(db)) if (typeof k === 'string' && k.startsWith(prefix)) await del(k, db)
}
