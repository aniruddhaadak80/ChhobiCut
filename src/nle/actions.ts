/** Editor actions of the multi-track timeline (media import, text, sequences, project files). */
import { ALL_FORMATS, BlobSource, Input } from 'mediabunny'
import { setAssetBlob } from '../broll/assets'
import { probeVideo, downloadBlob, safeFileName } from '../lib/media'
import { saveAsset, saveMedia } from '../state/persist'
import { getProject, loadProject } from '../state/store'
import { t } from '../i18n'
import { toast } from '../app/toast'
import { findClip, getSequence, nid } from './model'
import { addClip, addMedia, addSequence, addTrack, type NewClip } from './ops'
import { assertFileSize, LIMITS } from '../security/limits'
import { parseProjectFile, ProjectFileError, serializeProject } from './serialize'
import type { MediaRef, Sequence, Timeline, TrackKind } from './schema'
import { editTimeline, nleUi, setNleUi } from './state'

export function mediaKindOf(file: { type: string; name: string }): MediaRef['kind'] | null {
  const type = file.type.toLowerCase()
  const name = file.name.toLowerCase()
  if (type.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif|bmp)$/.test(name)) return 'image'
  if (type.startsWith('audio/') || /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac)$/.test(name)) return 'audio'
  if (type.startsWith('video/') || /\.(mp4|mov|webm|m4v|mkv)$/.test(name)) return 'video'
  return null
}

/**
 * Audio duration read from the container with Mediabunny (no DOM media element, no object URL,
 * no full decode, so a long file stays cheap on low-end devices).
 */
async function probeAudio(blob: Blob): Promise<number> {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS })
  try {
    const duration = await input.computeDuration()
    return Number.isFinite(duration) && duration > 0 ? duration : 0
  } catch {
    throw new Error('unreadable')
  } finally {
    input.dispose()
  }
}

async function probeImage(blob: Blob): Promise<{ width: number; height: number }> {
  const bmp = await createImageBitmap(blob)
  const out = { width: bmp.width, height: bmp.height }
  bmp.close()
  return out
}

/** Read a file into a media-bin entry (does not touch the timeline). */
export async function probeMedia(file: File): Promise<MediaRef> {
  const kind = mediaKindOf(file)
  if (!kind) throw new Error(t('nle.mediaFailed', { name: file.name }))
  const id = nid('med')
  const base = { id, name: file.name.slice(0, 400), kind, mime: file.type || 'application/octet-stream' }
  if (kind === 'image') return { ...base, duration: 0, ...(await probeImage(file)) }
  if (kind === 'audio') return { ...base, duration: await probeAudio(file), width: 0, height: 0, hasAudio: true }
  const info = await probeVideo(file, file.name)
  return { ...base, duration: info.duration, width: info.width, height: info.height, hasAudio: true }
}

function firstTrack(seq: Sequence, kind: TrackKind | 'visual'): string | null {
  const ok = (k: TrackKind) => (kind === 'visual' ? k !== 'audio' && k !== 'text' : k === kind)
  // Prefer the top-most unlocked visual track that is free at the playhead.
  const list = seq.tracks.filter((tr) => ok(tr.kind) && !tr.locked)
  return (kind === 'audio' ? list[0] : list[list.length - 1])?.id ?? null
}

/**
 * Add files to the media bin and drop them at the playhead: videos and images on a new top
 * video track (so they layer over the main edit), audio on an audio track, with a video's sound
 * linked on an audio track.
 */
export async function addMediaFiles(files: readonly File[]): Promise<void> {
  const p = getProject()
  if (!p) return
  for (const file of files) {
    let ref: MediaRef
    try {
      ref = await probeMedia(file)
    } catch {
      toast(t('nle.mediaFailed', { name: file.name }), { kind: 'error' })
      continue
    }
    setAssetBlob(ref.id, file)
    void saveAsset(p.id, ref.id, file)
    const at = nleUi.get().time
    editTimeline((tl, env) => {
      let next = addMedia(tl, ref)
      const link = ref.kind === 'video' && ref.hasAudio ? nid('lnk') : undefined
      const clip: NewClip = { source: { type: 'media', mediaId: ref.id }, start: at, ...(ref.kind === 'image' ? { duration: 4 } : {}), ...(link ? { link } : {}) }
      let clipId: string | undefined
      if (ref.kind !== 'audio') {
        const trackId = nid('trk')
        next = addTrack(next, { kind: 'video', id: trackId })
        clipId = nid('clp')
        next = addClip(next, { track: trackId, clip: { ...clip, id: clipId } }, env)
      }
      if (ref.kind === 'audio' || link) {
        let trackId = firstFreeAudio(getSequence(next), at, ref.duration)
        if (!trackId) {
          trackId = nid('trk')
          next = addTrack(next, { kind: 'audio', id: trackId })
        }
        const added = clipId ? findClip(getSequence(next), clipId)?.clip : undefined
        next = addClip(next, { track: trackId, clip: { ...clip, id: nid('clp'), ...(added ? { duration: added.duration } : {}) } }, env)
      }
      return next
    })
  }
}

/** An unlocked audio track with nothing in [at, at + dur), other than the main audio track. */
function firstFreeAudio(seq: Sequence, at: number, dur: number): string | null {
  for (const tr of seq.tracks) {
    if (tr.kind !== 'audio' || tr.locked) continue
    if (tr.clips.some((c) => c.source.type === 'main')) continue
    if (!tr.clips.some((c) => c.start < at + dur && c.start + c.duration > at)) return tr.id
  }
  return null
}

/** Put a text clip at the playhead on the top text track (creating one when needed). */
export function addTextAtPlayhead(text = t('nle.defaultText')): void {
  const at = nleUi.get().time
  const id = nid('clp')
  const ok = editTimeline((tl, env) => {
    let next = tl
    let trackId = firstTrack(getSequence(next), 'text')
    if (!trackId || getSequence(next).tracks.find((x) => x.id === trackId)?.clips.some((c) => c.start < at + 3 && c.start + c.duration > at)) {
      trackId = nid('trk')
      next = addTrack(next, { kind: 'text', id: trackId })
    }
    return addClip(next, { track: trackId, clip: { id, source: { type: 'text', text, size: 0.08, weight: 800, color: '#ffffff', background: 'rgba(0,0,0,0.55)' }, start: at, duration: 3, transform: { x: 0.5, y: 0.22, scale: 1, rotation: 0, opacity: 1 } } }, env)
  })
  if (ok) setNleUi({ selection: [id] })
}

/** A 9:16 short (or any shape) cut from the active sequence: same clips and media, its own frame. */
export function newSequenceFrom(aspect: Sequence['aspect'], name: string): void {
  editTimeline((tl) => addSequence(tl, { name, aspect, from: tl.activeSequenceId }))
  setNleUi({ selection: [], time: 0, playing: false })
}

// ── project files ───────────────────────────────────────────────────────

/** Download the open project as a pretty, diffable JSON file (media stays on the device). */
export function downloadProjectFile(): void {
  const p = getProject()
  if (!p) return
  const text = serializeProject(p as unknown as Record<string, unknown> & { timeline?: Timeline })
  downloadBlob(new Blob([text], { type: 'application/json' }), `${safeFileName(p.name || 'project')}.chhobicut.json`)
}

/**
 * Load a project file over the open project. The media files are not in the JSON: the main video
 * stays, and media-bin files that are already on this device keep working.
 */
export async function openProjectFile(file: File): Promise<void> {
  const current = getProject()
  try {
    assertFileSize(file, LIMITS.projectChars, 'The project file')
  } catch (e) {
    throw new ProjectFileError((e as Error).message)
  }
  const parsed = parseProjectFile(await file.text())
  const project = { ...(parsed.project as unknown as NonNullable<ReturnType<typeof getProject>>), updatedAt: Date.now() }
  if (current && project.id !== current.id) {
    // Keep the open video for a file from another project (or another device).
    const media = (await import('../state/media')).getMedia()
    if (media) void saveMedia(project.id, media.blob)
  }
  loadProject(project)
  setNleUi({ selection: [], time: 0, playing: false })
  toast(t('nle.openedProject'), { kind: 'success' })
}
