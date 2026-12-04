import { probeVideo } from '../lib/media'
import { t } from '../i18n'
import { toast } from '../app/toast'
import { saveAsset } from '../state/persist'
import { newId } from '../state/project'
import { getProject, setUi, uiStore, updateProject } from '../state/store'
import { removedRanges } from '../timeline/edit'
import { setAssetBlob } from './assets'
import { decodeStill, disposeStill } from './stills'
import { suggestBroll } from './suggest'
import { kindOf, newClip, resolveBroll, type Broll, type BrollAsset, type BrollClip } from './types'

export const BROLL_ACCEPT = 'image/*,video/*,.gif'

function patchBroll(fn: (b: Broll) => Broll, key?: string): void {
  updateProject((p) => ({ ...p, broll: fn(resolveBroll(p.broll)) }), { key })
}

/** Read a media file's size and length. Rejects files that are neither image, GIF nor video. */
export async function probeAsset(file: Blob, name: string): Promise<BrollAsset> {
  const kind = kindOf({ type: file.type, name })
  if (!kind) throw new Error(`${name}: not an image, GIF or video`)
  const id = newId()
  if (kind === 'video') {
    const info = await probeVideo(file, name)
    if (!info.width || !info.height) throw new Error(`${name}: no video track`)
    return { id, name, kind, mime: file.type || 'video/mp4', width: info.width, height: info.height, duration: info.duration }
  }
  const still = await decodeStill(file, kind)
  const asset: BrollAsset = { id, name, kind, mime: file.type || (kind === 'gif' ? 'image/gif' : 'image/png'), width: still.width, height: still.height, duration: still.total }
  disposeStill(still)
  return asset
}

/**
 * Add media files. With `clipId` the first file fills that clip (a placeholder or a replacement);
 * otherwise each file becomes a new full-screen clip at the playhead, one after another.
 */
export async function addBrollFiles(files: readonly File[], opts: { clipId?: string; at?: number } = {}): Promise<number> {
  const p = getProject()
  if (!p?.media) return 0
  const assets: { asset: BrollAsset; blob: Blob }[] = []
  for (const f of files) {
    try {
      assets.push({ asset: await probeAsset(f, f.name), blob: f })
    } catch (e) {
      console.warn('[broll]', (e as Error).message)
    }
  }
  if (!assets.length) return 0
  for (const { asset, blob } of assets) {
    setAssetBlob(asset.id, blob)
    void saveAsset(p.id, asset.id, blob)
  }
  const duration = p.media.duration
  let at = opts.at ?? uiStore.get().time
  const created: BrollClip[] = []
  let fillId: string | undefined = opts.clipId
  patchBroll((b) => {
    let clips = b.clips
    for (const { asset } of assets) {
      if (fillId) {
        const id = fillId
        clips = clips.map((c) => (c.id === id ? { ...c, assetId: asset.id } : c))
        fillId = undefined
        continue
      }
      const len = asset.kind === 'video' ? Math.max(1, Math.min(5, asset.duration || 3)) : 3
      const start = Math.max(0, Math.min(at, Math.max(0, duration - 0.5)))
      const end = Math.min(duration, start + len)
      const clip = newClip({ id: newId(), assetId: asset.id, start, end })
      created.push(clip)
      clips = [...clips, clip]
      at = end
    }
    return { assets: [...b.assets, ...assets.map((a) => a.asset)], clips }
  })
  setUi({ brollId: opts.clipId ?? created[created.length - 1]?.id ?? null })
  return assets.length
}

/** Place placeholders at transcript keywords. Returns how many were added. */
export function suggestBrollPlaceholders(): number {
  const p = getProject()
  if (!p?.media || !p.words.length) return 0
  const b = resolveBroll(p.broll)
  const sugg = suggestBroll(p.words, p.meta, {
    duration: p.media.duration,
    removed: removedRanges(p.words, p.autoCuts),
    existing: b.clips.map((c) => ({ start: c.start, end: c.end })),
  })
  if (!sugg.length) return 0
  patchBroll((x) => ({ ...x, clips: [...x.clips, ...sugg.map((s) => newClip({ id: newId(), start: s.start, end: s.end, keyword: s.keyword }))].sort((a, c) => a.start - c.start) }))
  return sugg.length
}

export function updateClip(id: string, patch: Partial<BrollClip>, key?: string): void {
  patchBroll((b) => ({ ...b, clips: b.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)) }), key)
}

export function removeClip(id: string): void {
  patchBroll((b) => ({ ...b, clips: b.clips.filter((c) => c.id !== id) }))
  if (uiStore.get().brollId === id) setUi({ brollId: null })
}

export function clearPlaceholders(): void {
  patchBroll((b) => ({ ...b, clips: b.clips.filter((c) => c.assetId) }))
}

/** Move a clip on the timeline (keeps its length) or trim one edge, clamped to the video. */
export function moveClip(id: string, edge: 'move' | 'start' | 'end', delta: number, base: { start: number; end: number }): void {
  const dur = getProject()?.media?.duration ?? 0
  let { start, end } = base
  if (edge === 'move') {
    const len = end - start
    start = Math.max(0, Math.min(dur - len, start + delta))
    end = start + len
  } else if (edge === 'start') start = Math.max(0, Math.min(end - 0.3, start + delta))
  else end = Math.min(dur, Math.max(start + 0.3, end + delta))
  updateClip(id, { start, end }, `broll-time-${id}`)
}

/** The clip under the playhead that new media should fill (selected first, then a placeholder). */
export function clipAt(t: number): BrollClip | null {
  const b = resolveBroll(getProject()?.broll)
  const sel = uiStore.get().brollId
  const here = b.clips.filter((c) => t >= c.start && t < c.end)
  return here.find((c) => c.id === sel) ?? here.find((c) => !c.assetId) ?? here[here.length - 1] ?? null
}

/** "Suggest B-roll" with a toast (B-roll panel and command palette). */
export function runSuggestBroll(): void {
  const n = suggestBrollPlaceholders()
  toast(n ? t('broll.suggested', { count: n }) : t('broll.noSuggestions'), { kind: n ? 'success' : 'info' })
}
