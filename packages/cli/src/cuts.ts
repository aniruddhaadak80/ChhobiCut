/**
 * Plan an edit (silences, fillers, bad takes) with the same rules as the web app's text editor,
 * and render the trimmed video with ffmpeg.
 */
import { mergeRanges, remapTranscript } from '../../../src/engine/cutlist'
import { detectSilences } from '../../../src/engine/silence'
import type { TimeRange, Transcript } from '../../../src/engine/types'
import { findBadTakes, type BadTake } from '../../../src/textedit/badtakes'
import { captionWords, keptRanges, removedRanges, type EditorWord } from '../../../src/timeline/edit'
import { ffmpegBin, probe, run } from './media'

export interface CutOptions {
  /** Remove pauses between words (default true). */
  silences?: boolean
  /** Remove filler words: um, uh, "you know"… (default true). */
  fillers?: boolean
  /** Remove abandoned attempts, keeping the last take (default true). */
  badTakes?: boolean
  /** Pauses shorter than this stay (default 0.5 s). */
  minGapSec?: number
  /** Breathing room left around each removed pause (default 0.1 s). */
  padSec?: number
}

export interface CutPlan {
  /** Source ranges to keep, in order. */
  kept: TimeRange[]
  /** Source ranges removed. */
  removed: TimeRange[]
  /** Transcript words with `cut` set on removed fillers / bad takes (source time). */
  words: EditorWord[]
  badTakes: BadTake[]
  stats: { silences: number; fillers: number; badTakes: number; originalSec: number; keptSec: number; removedSec: number }
}

const r3 = (x: number) => Math.round(x * 1000) / 1000

export function planCuts(transcript: Transcript, opts: CutOptions = {}): CutPlan {
  const duration = transcript.durationSec || (transcript.words.at(-1)?.end ?? 0)
  let words: EditorWord[] = transcript.words.map((w) => ({ ...w }))
  let fillers = 0
  if (opts.fillers ?? true) {
    words = words.map((w) => {
      if (!w.isFiller) return w
      fillers++
      return { ...w, cut: true }
    })
  }
  const badTakes = (opts.badTakes ?? true) ? findBadTakes(words, { isGone: (i) => !!words[i].cut }) : []
  if (badTakes.length) {
    const set = new Set(badTakes.flatMap((t) => t.indices))
    words = words.map((w, i) => (set.has(i) ? { ...w, cut: true } : w))
  }
  let autoCuts: TimeRange[] = []
  if (opts.silences ?? true) {
    const live = words.filter((w) => !w.cut)
    autoCuts = detectSilences({ language: transcript.language, words: live, durationSec: duration }, { minGapSec: opts.minGapSec, padSec: opts.padSec })
  }
  const removed = removedRanges(words, autoCuts)
  const kept = keptRanges(removed, duration)
  const keptSec = r3(kept.reduce((s, r) => s + r.end - r.start, 0))
  return {
    kept,
    removed: mergeRanges(removed),
    words,
    badTakes,
    stats: { silences: autoCuts.length, fillers, badTakes: badTakes.length, originalSec: r3(duration), keptSec, removedSec: r3(duration - keptSec) },
  }
}

/** The transcript as heard in the edited video (removed words dropped, times rebased). */
export function editedTranscript(transcript: Transcript, plan: Pick<CutPlan, 'kept' | 'removed' | 'words'>): Transcript {
  const words = captionWords(plan.words, plan.removed).map(({ cut: _c, brk: _b, ...w }) => w)
  return remapTranscript({ ...transcript, words }, plan.kept)
}

/** Caption-visible words in source time (cut words removed). */
export function liveWords(plan: Pick<CutPlan, 'removed' | 'words'>): EditorWord[] {
  return captionWords(plan.words, plan.removed)
}

/** Write the trimmed media (video + audio, or audio only) keeping only `kept`. Re-encodes for frame-accurate cuts. */
export async function cutMedia(input: string, output: string, kept: readonly TimeRange[], opts: { crf?: number } = {}): Promise<void> {
  if (!kept.length) throw new Error('Nothing left to keep after cutting')
  const info = await probe(input)
  const args = ['-v', 'error', '-nostdin', '-y', '-i', input]
  // trim/atrim per kept range + concat: timestamps are rebuilt explicitly, which behaves the same
  // on every ffmpeg (select/aselect + setpts=N/FRAME_RATE/TB kept the full length on ffmpeg 8.0).
  const n = kept.length
  const filters: string[] = []
  const t = (x: number) => x.toFixed(3)
  if (info.hasVideo) {
    filters.push(`[0:v]split=${n}${kept.map((_, i) => `[vs${i}]`).join('')}`)
    kept.forEach((r, i) => filters.push(`[vs${i}]trim=start=${t(r.start)}:end=${t(r.end)},setpts=PTS-STARTPTS[v${i}]`))
  }
  if (info.hasAudio) {
    filters.push(`[0:a]asplit=${n}${kept.map((_, i) => `[as${i}]`).join('')}`)
    kept.forEach((r, i) => filters.push(`[as${i}]atrim=start=${t(r.start)}:end=${t(r.end)},asetpts=PTS-STARTPTS[a${i}]`))
  }
  const ins = kept.map((_, i) => `${info.hasVideo ? `[v${i}]` : ''}${info.hasAudio ? `[a${i}]` : ''}`).join('')
  filters.push(`${ins}concat=n=${n}:v=${info.hasVideo ? 1 : 0}:a=${info.hasAudio ? 1 : 0}${info.hasVideo ? '[v]' : ''}${info.hasAudio ? '[a]' : ''}`)
  args.push('-filter_complex', filters.join(';'))
  if (info.hasVideo) args.push('-map', '[v]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(opts.crf ?? 20), '-pix_fmt', 'yuv420p')
  if (info.hasAudio) args.push('-map', '[a]', ...(info.hasVideo || /\.(m4a|mp4|aac)$/i.test(output) ? ['-c:a', 'aac', '-b:a', '160k'] : []))
  if (info.hasVideo) args.push('-movflags', '+faststart')
  args.push(output)
  await run(ffmpegBin(), args)
}
