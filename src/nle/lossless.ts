/**
 * Lossless mode: cut, merge and remux without re-encoding (packets are copied as they are),
 * keyframe-aware. A video cut can only start on a keyframe; when a segment starts between
 * keyframes the copy starts at the keyframe before it, and `keyframeWarning` says so up front.
 *
 * Runs in the browser with Mediabunny (MPL-2.0); nothing is uploaded.
 */
import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  MkvOutputFormat,
  MovOutputFormat,
  Mp4OutputFormat,
  Output,
  WebMOutputFormat,
  type AudioCodec,
  type EncodedPacket,
  type InputAudioTrack,
  type InputVideoTrack,
  type OutputFormat,
  type VideoCodec,
} from 'mediabunny'

export interface LosslessSegment {
  id: string
  start: number
  end: number
  name?: string
  /** Unticked segments are kept in the list but not exported. */
  enabled?: boolean
}

export type LosslessContainer = 'mp4' | 'mov' | 'mkv' | 'webm'

export interface LosslessProbe {
  duration: number
  /** Keyframe (sync sample) times of the video track, ascending. Empty for audio-only files. */
  keyframes: number[]
  videoCodec: VideoCodec | null
  audioCodec: AudioCodec | null
  width: number
  height: number
  /** Input container name (e.g. "MP4"). */
  container: string
  /** Best container for a lossless copy of these codecs. */
  suggested: LosslessContainer
}

export class LosslessError extends Error {
  override name = 'LosslessError'
  constructor(
    readonly code: 'no_tracks' | 'incompatible' | 'codec' | 'empty' | 'aborted',
    message: string,
  ) {
    super(message)
  }
}

const formats: Record<LosslessContainer, () => OutputFormat> = {
  mp4: () => new Mp4OutputFormat({ fastStart: 'in-memory' }),
  mov: () => new MovOutputFormat({ fastStart: 'in-memory' }),
  mkv: () => new MkvOutputFormat(),
  webm: () => new WebMOutputFormat(),
}

export const MIME: Record<LosslessContainer, string> = { mp4: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska', webm: 'video/webm' }

/** Can `container` hold these codecs without re-encoding? */
export function containerSupports(container: LosslessContainer, video: string | null, audio: string | null): boolean {
  const ok = formats[container]().getSupportedCodecs() as string[]
  return (!video || ok.includes(video)) && (!audio || ok.includes(audio))
}

function suggest(inputName: string, video: string | null, audio: string | null): LosslessContainer {
  const n = inputName.toLowerCase()
  const order: LosslessContainer[] = n.includes('webm') || n.includes('matroska') ? ['webm', 'mkv', 'mp4'] : n.includes('quicktime') ? ['mov', 'mp4', 'mkv'] : ['mp4', 'mov', 'mkv']
  return order.find((c) => containerSupports(c, video, audio)) ?? 'mkv'
}

async function openInput(blob: Blob) {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS })
  const video = await input.getPrimaryVideoTrack()
  const audio = await input.getPrimaryAudioTrack()
  if (!video && !audio) {
    input.dispose()
    throw new LosslessError('no_tracks', 'This file has no video or audio track')
  }
  return { input, video, audio }
}

/** Read duration, codecs and every keyframe time (metadata only, no decoding). */
export async function probeLossless(blob: Blob): Promise<LosslessProbe> {
  const { input, video, audio } = await openInput(blob)
  try {
    const keyframes: number[] = []
    if (video) {
      const sink = new EncodedPacketSink(video)
      for await (const p of sink.packets(undefined, undefined, { metadataOnly: true })) if (p.type === 'key') keyframes.push(round(p.timestamp))
      keyframes.sort((a, b) => a - b)
    }
    const videoCodec = video ? await video.getCodec() : null
    const audioCodec = audio ? await audio.getCodec() : null
    const container = (await input.getFormat()).name
    return {
      duration: await input.computeDuration(),
      keyframes,
      videoCodec,
      audioCodec,
      width: video ? await video.getDisplayWidth() : 0,
      height: video ? await video.getDisplayHeight() : 0,
      container,
      suggested: suggest(container, videoCodec, audioCodec),
    }
  } finally {
    input.dispose()
  }
}

const round = (n: number) => Math.round(n * 1e6) / 1e6

/** The keyframe at or before `t` (where a lossless copy really starts), and the next one. */
export function nearestKeyframes(keyframes: readonly number[], t: number): { before: number | null; after: number | null } {
  let before: number | null = null
  let after: number | null = null
  for (const k of keyframes) {
    if (k <= t + 1e-4) before = k
    else {
      after = k
      break
    }
  }
  return { before, after }
}

/** Null when the segment starts on a keyframe (or the file has no video); otherwise where the copy will really start. */
export function keyframeWarning(keyframes: readonly number[], seg: Pick<LosslessSegment, 'start'>, tolerance = 0.02): { actualStart: number; shift: number; next: number | null } | null {
  if (!keyframes.length) return null
  const { before, after } = nearestKeyframes(keyframes, seg.start)
  const actual = before ?? keyframes[0]
  if (Math.abs(actual - seg.start) <= tolerance) return null
  return { actualStart: actual, shift: round(seg.start - actual), next: after }
}

/** Snap a time to the nearest keyframe (either side). */
export function snapToKeyframe(keyframes: readonly number[], t: number): number {
  let best = t
  let d = Infinity
  for (const k of keyframes) {
    const dd = Math.abs(k - t)
    if (dd < d) {
      d = dd
      best = k
    }
  }
  return best
}

export interface CutSource {
  blob: Blob
  start: number
  end: number
}

export interface LosslessResult {
  blob: Blob
  container: LosslessContainer
  /** Real (keyframe-aligned) start of each input piece, and where it lands in the output. */
  pieces: { requestedStart: number; actualStart: number; end: number; outStart: number; outEnd: number }[]
  duration: number
}

interface Reader {
  input: Input
  video: InputVideoTrack | null
  audio: InputAudioTrack | null
  vsink: EncodedPacketSink | null
  asink: EncodedPacketSink | null
}

/**
 * Copy one or more (file, range) pieces back to back into a single new file without re-encoding.
 * Every piece must share codecs (e.g. segments of the same recording, or files from the same camera).
 */
export async function concatLossless(
  pieces: readonly CutSource[],
  opts: { container?: LosslessContainer; onProgress?: (p: number) => void; signal?: AbortSignal } = {},
): Promise<LosslessResult> {
  const valid = pieces.filter((p) => p.end > p.start + 1e-3)
  if (!valid.length) throw new LosslessError('empty', 'Nothing to export: every segment is empty')
  const readers = new Map<Blob, Reader>()
  const reader = async (blob: Blob): Promise<Reader> => {
    let r = readers.get(blob)
    if (!r) {
      const { input, video, audio } = await openInput(blob)
      r = { input, video, audio, vsink: video ? new EncodedPacketSink(video) : null, asink: audio ? new EncodedPacketSink(audio) : null }
      readers.set(blob, r)
    }
    return r
  }
  try {
    const first = await reader(valid[0].blob)
    const vCodec = first.video ? await first.video.getCodec() : null
    const aCodec = first.audio ? await first.audio.getCodec() : null
    if (first.video && !vCodec) throw new LosslessError('codec', 'Unknown video codec: this file cannot be copied losslessly')
    if (first.audio && !aCodec) throw new LosslessError('codec', 'Unknown audio codec: this file cannot be copied losslessly')
    const vConfig = first.video ? await first.video.getDecoderConfig() : null
    const aConfig = first.audio ? await first.audio.getDecoderConfig() : null
    for (const p of valid) {
      const r = await reader(p.blob)
      if (r === first) continue
      const v = r.video ? await r.video.getDecoderConfig() : null
      const a = r.audio ? await r.audio.getDecoderConfig() : null
      if (!!v !== !!vConfig || !!a !== !!aConfig || v?.codec !== vConfig?.codec || a?.codec !== aConfig?.codec || v?.codedWidth !== vConfig?.codedWidth || a?.sampleRate !== aConfig?.sampleRate)
        throw new LosslessError('incompatible', 'These files use different codecs or settings, so they cannot be merged without re-encoding')
    }
    const container = opts.container ?? suggest((await first.input.getFormat()).name, vCodec, aCodec)
    if (!containerSupports(container, vCodec, aCodec)) throw new LosslessError('codec', `${container.toUpperCase()} cannot hold ${[vCodec, aCodec].filter(Boolean).join(' + ')} without re-encoding`)

    const output = new Output({ format: formats[container](), target: new BufferTarget() })
    const vSource = vCodec ? new EncodedVideoPacketSource(vCodec as VideoCodec) : null
    const aSource = aCodec ? new EncodedAudioPacketSource(aCodec as AudioCodec) : null
    if (vSource && first.video) output.addVideoTrack(vSource, { rotation: await first.video.getRotation() })
    if (aSource) output.addAudioTrack(aSource)
    await output.start()

    let vMeta = vConfig ? { decoderConfig: vConfig } : undefined
    let aMeta = aConfig ? { decoderConfig: aConfig } : undefined
    let offset = 0
    const out: LosslessResult['pieces'] = []
    const total = valid.reduce((s, p) => s + (p.end - p.start), 0)
    let done = 0
    for (const piece of valid) {
      if (opts.signal?.aborted) throw new LosslessError('aborted', 'Cancelled')
      const r = await reader(piece.blob)
      let actualStart = piece.start
      let pieceEnd = piece.start
      if (r.vsink) {
        const key = (await r.vsink.getKeyPacket(piece.start)) ?? (await r.vsink.getFirstKeyPacket())
        if (!key) throw new LosslessError('empty', 'No keyframe found in the video')
        actualStart = key.timestamp
        // Decode order from the keyframe up to the first keyframe at/after the end; keep everything
        // up to the last packet shown before the end (later reference frames included).
        const buf: EncodedPacket[] = []
        for await (const pkt of r.vsink.packets(key)) {
          if (pkt.type === 'key' && pkt.timestamp >= piece.end - 1e-6 && buf.length) break
          buf.push(pkt)
        }
        let last = -1
        buf.forEach((pkt, i) => {
          if (pkt.timestamp < piece.end - 1e-6) last = i
        })
        for (let i = 0; i <= last; i++) {
          const pkt = buf[i]
          // Leading frames of an open GOP that belong before the keyframe cannot be decoded: drop them.
          if (pkt.timestamp < actualStart - 1e-6) continue
          const ts = pkt.timestamp - actualStart + offset
          await vSource!.add(pkt.clone({ timestamp: ts, sequenceNumber: -1 }), vMeta)
          vMeta = undefined
          pieceEnd = Math.max(pieceEnd, pkt.timestamp + pkt.duration)
        }
      }
      if (r.asink) {
        let pkt = await r.asink.getPacket(actualStart)
        if (pkt && pkt.timestamp < actualStart - 1e-6) pkt = await r.asink.getNextPacket(pkt)
        pkt ??= await r.asink.getFirstPacket()
        const end = r.vsink ? Math.min(piece.end, pieceEnd) : piece.end
        while (pkt && pkt.timestamp < end - 1e-6) {
          await aSource!.add(pkt.clone({ timestamp: pkt.timestamp - actualStart + offset, sequenceNumber: -1 }), aMeta)
          aMeta = undefined
          if (!r.vsink) pieceEnd = Math.max(pieceEnd, pkt.timestamp + pkt.duration)
          pkt = await r.asink.getNextPacket(pkt)
        }
      }
      const len = Math.max(0, Math.min(pieceEnd, r.vsink ? pieceEnd : piece.end) - actualStart)
      out.push({ requestedStart: piece.start, actualStart: round(actualStart), end: round(actualStart + len), outStart: round(offset), outEnd: round(offset + len) })
      offset += len
      done += piece.end - piece.start
      opts.onProgress?.(Math.min(0.99, done / total))
    }
    if (vMeta && aMeta) throw new LosslessError('empty', 'The segments contain no media')
    await output.finalize()
    const buffer = (output.target as BufferTarget).buffer
    if (!buffer) throw new LosslessError('empty', 'The output is empty')
    opts.onProgress?.(1)
    return { blob: new Blob([buffer], { type: MIME[container] }), container, pieces: out, duration: round(offset) }
  } finally {
    readers.forEach((r) => r.input.dispose())
  }
}

/** Export each enabled segment of one file as its own file. */
export async function cutSegments(
  blob: Blob,
  segments: readonly LosslessSegment[],
  opts: { container?: LosslessContainer; onProgress?: (p: number) => void; signal?: AbortSignal } = {},
): Promise<LosslessResult[]> {
  const list = segments.filter((s) => s.enabled !== false && s.end > s.start)
  const out: LosslessResult[] = []
  for (let i = 0; i < list.length; i++) {
    const s = list[i]
    out.push(await concatLossless([{ blob, start: s.start, end: s.end }], { ...opts, onProgress: (p) => opts.onProgress?.((i + p) / list.length) }))
  }
  return out
}

// ── chapters ────────────────────────────────────────────────────────────

export interface Chapter {
  start: number
  end: number
  title: string
}

/** Chapters of a merged export: one per segment, placed at its position in the output. */
export function chaptersFor(segments: readonly LosslessSegment[], result?: Pick<LosslessResult, 'pieces'>): Chapter[] {
  const list = segments.filter((s) => s.enabled !== false && s.end > s.start)
  let t = 0
  return list.map((s, i) => {
    const piece = result?.pieces[i]
    const start = piece ? piece.outStart : t
    const end = piece ? piece.outEnd : t + (s.end - s.start)
    t = end
    return { start: round(start), end: round(end), title: s.name?.trim() || `Chapter ${i + 1}` }
  })
}

const pad = (n: number, w = 2) => String(Math.floor(n)).padStart(w, '0')

function clock(t: number, ms = true): string {
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const s = t % 60
  return `${pad(h)}:${pad(m)}:${pad(s)}${ms ? `.${pad(Math.round((s % 1) * 1000) % 1000, 3)}` : ''}`
}

/**
 * A chapter title as one WebVTT cue-text line: line breaks would end the cue and the
 * cue-timing arrow is not allowed in cue text, so both are replaced (plain string ops).
 */
export function vttCueText(title: string): string {
  return title.split(/\r\n|\r|\n/).join(' ').split('-->').join('→')
}

/** WebVTT chapters track (kind="chapters"). */
export function chaptersToVtt(ch: readonly Chapter[]): string {
  return `WEBVTT\n\n${ch.map((c, i) => `${i + 1}\n${clock(c.start)} --> ${clock(c.end)}\n${vttCueText(c.title)}\n`).join('\n')}`
}

/** FFmpeg metadata file (`ffmpeg -i in.mp4 -i chapters.txt -map_metadata 1 -codec copy out.mp4`). */
export function chaptersToFfmetadata(ch: readonly Chapter[]): string {
  const esc = (s: string) => s.replace(/([=;#\\\n])/g, '\\$1')
  return `;FFMETADATA1\n${ch.map((c) => `\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=${Math.round(c.start * 1000)}\nEND=${Math.round(c.end * 1000)}\ntitle=${esc(c.title)}\n`).join('')}`
}

/** YouTube description timestamps (the first chapter must start at 0:00). */
export function chaptersToYouTube(ch: readonly Chapter[]): string {
  const fmt = (t: number) => {
    const h = Math.floor(t / 3600)
    const m = Math.floor((t % 3600) / 60)
    const s = Math.floor(t % 60)
    return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
  }
  return ch.map((c, i) => `${i === 0 ? '0:00' : fmt(c.start)} ${c.title}`).join('\n') + '\n'
}
