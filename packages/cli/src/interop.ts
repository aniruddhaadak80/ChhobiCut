/**
 * NLE interchange, chapters and Content Credentials for the CLI / MCP server, on the exact same
 * writers and manifest code as the web app (src/interop, src/trust/provenance).
 */
import { readFile, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { MODEL_IDS } from '../../../src/engine/models'
import type { ModelSize, Transcript } from '../../../src/engine/types'
import {
  buildChapters,
  buildTimeline,
  formatChapters,
  framesToSec,
  MAX_IMPORT_BYTES,
  parseTimeline,
  planImport,
  TIMELINE_INFO,
  writeTimeline,
  type Chapter,
  type ChapterFormat,
  type ImportPlan,
  type TimelineFormat,
} from '../../../src/interop/index'
import { outputSize, type AspectId } from '../../../src/render/frame'
import { isSpaced } from '../../../src/ai/translate'
import { buildManifest, embedProvenance, readProvenance, sha256Hex, type AiToolUse, type ProvenanceAction, type ProvenanceCheck, type ProvenanceManifest } from '../../../src/trust/provenance'
import { editedTranscript, planCuts, type CutOptions } from './cuts'
import { probe } from './media'
import { VERSION } from './version'

export interface TimelineExportOptions {
  format: TimelineFormat
  /** Source media (probed for size, fps, duration, audio). Optional with a transcript. */
  media?: string
  transcript?: Transcript
  cuts?: CutOptions | null
  /** Sequence frame rate (default: the media's, else 30). */
  fps?: number
  aspect?: AspectId
  /** Chapter markers (default true when there is a transcript). */
  chapters?: boolean
  name?: string
}

/** Chapters on the edited timeline. */
export function chaptersFor(t: Transcript, cuts?: CutOptions | null): Chapter[] {
  const edited = cuts ? editedTranscript(t, planCuts(t, cuts)) : t
  return buildChapters(edited.words, edited.durationSec || (edited.words.at(-1)?.end ?? 0), { spaced: isSpaced(t.language) })
}

export async function exportTimeline(opts: TimelineExportOptions): Promise<{ content: string; extension: string; clips: number; durationSec: number }> {
  const info = opts.media ? await probe(opts.media) : null
  const t = opts.transcript
  const duration = info?.duration || t?.durationSec || (t?.words.at(-1)?.end ?? 0)
  if (!(duration > 0)) throw new Error('Give a media file (or a transcript with a duration) to export a timeline')
  const fps = opts.fps ?? info?.fps ?? 30
  const srcW = info?.width || 1920
  const srcH = info?.height || 1080
  const size = outputSize(opts.aspect ?? 'original', srcW, srcH, Math.min(srcW, srcH))
  const kept = t && opts.cuts ? planCuts({ ...t, durationSec: duration }, opts.cuts).kept : [{ start: 0, end: duration }]
  const chapters = t && opts.chapters !== false ? chaptersFor({ ...t, durationSec: duration }, opts.cuts) : []
  const mediaName = opts.media ? basename(opts.media) : `${(opts.name ?? 'media').replace(/\.[^.]+$/, '')}.mp4`
  const tl = buildTimeline({
    name: opts.name ?? mediaName.replace(/\.[^.]+$/, ''),
    fps,
    width: size.width,
    height: size.height,
    media: { name: mediaName, path: opts.media, duration, width: srcW, height: srcH, hasVideo: info ? info.hasVideo : true, hasAudio: info ? info.hasAudio : true },
    kept,
    markers: chapters.map((c) => ({ time: c.start, name: c.title, chapter: true })),
  })
  const metadata =
    opts.format === 'otio'
      ? { provenance: buildManifest({ title: `${tl.name}.otio`, format: 'application/json', source: { title: mediaName }, tools: cliTools({ transcript: !!t, cuts: opts.cuts }), generatorVersion: VERSION }) }
      : undefined
  return { content: writeTimeline(tl, opts.format, { metadata }), extension: TIMELINE_INFO[opts.format].extension, clips: tl.clips.length, durationSec: Math.round(framesToSec(tl.duration, tl.rate) * 1000) / 1000 }
}

export function exportChapters(t: Transcript, format: ChapterFormat, cuts?: CutOptions | null, title?: string) {
  const chapters = chaptersFor(t, cuts)
  return { chapters, ...formatChapters(chapters, format, title) }
}

/** Read an .otio / .edl / .fcpxml / Premiere .xml and plan the cut for `media` (name match + duration clamp). */
export async function importTimeline(file: string, opts: { media?: string; fps?: number } = {}): Promise<ImportPlan & { name: string; format: string; fps: number; clips: number }> {
  const text = await readFile(file, 'utf8')
  if (text.length > MAX_IMPORT_BYTES) throw new Error('Timeline file is too large')
  const imported = parseTimeline(file, text, { fps: opts.fps })
  if (!imported.clips.length) throw new Error(['No clips found in this timeline', ...imported.warnings.slice(0, 3)].join(': '))
  const info = opts.media ? await probe(opts.media) : null
  const media = opts.media ? basename(opts.media) : (imported.clips.find((c) => c.media)?.media ?? '')
  const plan = planImport(imported, media, info?.duration ?? Math.max(...imported.clips.map((c) => c.sourceOut)))
  return { ...plan, name: imported.name, format: imported.format, fps: imported.fps, clips: imported.clips.length }
}

// ── Content Credentials ─────────────────────────────────────────────────

/** AI tools a CLI run used: Whisper when this run transcribed, plus cutting. */
export function cliTools(o: { model?: ModelSize; transcript?: boolean; cuts?: CutOptions | null; captions?: boolean }): AiToolUse[] {
  const tools: AiToolUse[] = []
  if (o.model) tools.push({ tool: 'whisper', task: 'transcription', model: MODEL_IDS[o.model], kind: 'ai-model', runtime: 'local', at: Date.now() })
  else if (o.transcript) tools.push({ tool: 'speech-recognition', task: 'transcription', kind: 'ai-model', runtime: 'local' })
  if (o.cuts && (o.cuts.silences || o.cuts.fillers || o.cuts.badTakes))
    tools.push({ tool: 'silence-detector', task: ['silences', 'fillers', 'bad takes'].filter((_, i) => [o.cuts!.silences, o.cuts!.fillers, o.cuts!.badTakes][i] !== false).join(', ') + ' cutting', kind: 'algorithmic', runtime: 'local' })
  return tools
}

export interface WriteProvenanceOptions {
  source?: string
  tools: AiToolUse[]
  actions?: ProvenanceAction[]
  badge?: boolean
  /** Embed in the MP4 too (default true). The sidecar is always written. */
  embed?: boolean
}

const MIME_BY_EXT: Record<string, string> = { mp4: 'video/mp4', m4a: 'audio/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', mp3: 'audio/mpeg', wav: 'audio/wav', gif: 'image/gif' }

/** Hash the output, embed the manifest (MP4/MOV) and write `<output>.c2pa.json` next to it. */
export async function writeProvenance(output: string, o: WriteProvenanceOptions): Promise<{ manifest: ProvenanceManifest; sidecar: string; embedded: boolean }> {
  const bytes = new Uint8Array(await readFile(output))
  const ext = output.toLowerCase().split('.').pop() ?? ''
  const input = {
    title: basename(output),
    format: MIME_BY_EXT[ext] ?? 'application/octet-stream',
    source: o.source ? { title: basename(o.source), format: MIME_BY_EXT[o.source.toLowerCase().split('.').pop() ?? ''] } : undefined,
    tools: o.tools,
    generatorVersion: VERSION,
    actions: o.actions,
    badge: o.badge,
  }
  const res = o.embed === false ? { bytes, manifest: buildManifest({ ...input, hash: await sha256Hex(bytes), hashScope: 'file' }), embedded: false } : await embedProvenance(bytes, input)
  if (res.embedded) await writeFile(output, res.bytes)
  const sidecar = `${output}.c2pa.json`
  await writeFile(sidecar, `${JSON.stringify(res.manifest, null, 2)}\n`)
  return { manifest: res.manifest, sidecar, embedded: res.embedded }
}

/** Verify a file's embedded manifest (or a sidecar next to it). */
export async function checkProvenance(file: string, sidecar?: string): Promise<ProvenanceCheck & { source: 'embedded' | 'sidecar' | 'none' }> {
  const bytes = new Uint8Array(await readFile(file))
  const embedded = await readProvenance(bytes)
  if (embedded.found && !sidecar) return { ...embedded, source: 'embedded' }
  const path = sidecar ?? `${file}.c2pa.json`
  let text: string | null = null
  try {
    text = await readFile(path, 'utf8')
  } catch {
    /* no sidecar */
  }
  if (text != null) return { ...(await readProvenance(bytes, text)), source: 'sidecar' }
  return { ...embedded, source: embedded.found ? 'embedded' : 'none' }
}
