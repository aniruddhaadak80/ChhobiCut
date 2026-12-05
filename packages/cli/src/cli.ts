/** `chhobicut` command line. `runCli(argv)` is the testable entry; bin/ calls it with process.argv. */
import { writeFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { parseArgs } from 'node:util'
import { STYLE_CATEGORIES } from '../../../src/captions/presets'
import type { StyleCategory } from '../../../src/captions/types'
import { toJSON } from '../../../src/engine/exporters'
import type { EngineProgress, ModelSize, Transcript } from '../../../src/engine/types'
import type { AspectId } from '../../../src/render/frame'
import { TRANSITION_TYPES } from '../../../src/nle/schema'
import { analyzeFile, planMontageFiles, renderMontage, summarizeAnalysis, syncProjectFile } from './beats'
import { findClips } from './clips'
import { dubVideo, type DubModels } from './dub'
import { cutMedia, editedTranscript, planCuts, type CutOptions } from './cuts'
import { siblingPath, startStdioServer } from './mcp'
import { chaptersFor, planClean } from './publish'
import { ASPECT_IDS, captionVideo } from './render'
import { listStyles } from './styles'
import { exportSubtitles, isSubtitleFormat, SUBTITLE_FORMATS } from './subtitles'
import { getTranscript, type TranscribeFileOptions } from './transcript'
import { VERSION } from './version'
import { CHAPTER_FORMATS, isTimelineFormat, TIMELINE_FORMATS, type ChapterFormat } from '../../../src/interop/index'
import { checkProvenance, cliTools, exportChapters, exportTimeline, importTimeline, writeProvenance } from './interop'
import { applyCalls, readProjectFile, writeProjectFile } from './agent'
import { critiqueVideo, describeVideoFrame } from './vision'
import type { WhisperRunner } from '../../../src/engine/pipeline'

export interface CliIO {
  stdout: (s: string) => void
  stderr: (s: string) => void
  /** Whisper backend override (tests). */
  runner?: WhisperRunner
  /** Dub model overrides (tests). */
  dubModels?: DubModels
  /** ffmpeg runner + fetch overrides for the vision commands (tests). */
  visionRunner?: (bin: string, args: readonly string[]) => Promise<Buffer>
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>
}

const defaultIO: CliIO = { stdout: (s) => process.stdout.write(s), stderr: (s) => process.stderr.write(s) }

export const HELP = `chhobicut ${VERSION} — free, local animated captions for video (no upload, no account)

Usage: chhobicut <command> [options]

Commands
  transcribe <media>          Transcribe with on-device Whisper → ChhobiCut JSON (or --format srt|vtt|ass)
  caption <video>             Burn animated captions into an MP4 (optionally reframe and cut)
  cut <media>                 Remove silences, filler words and bad takes (keeps the last take)
  clean <media>               Smart cleanup: fillers (en/bn/hi/Hinglish), long pauses, retakes, stutters; per-cut skip
  chapters <transcript|media> Topic chapters + YouTube title, description (with timestamps) and tags
  export <transcript|media>   Write subtitles (srt | vtt | ass | json), an NLE timeline
                              (fcpxml | xmeml | edl | otio) or chapters
  import <file.otio|.edl|.fcpxml|.xml> Read a cut list from Final Cut / Resolve / Premiere;
                              with -o video.mp4 and --media, render that cut
  provenance <file>           Show and verify a file's Content Credentials
  styles [query]              List caption styles
  clips <transcript|media>    Find the best short-form clips
  beat-sync <music>           Detect tempo + beats; snap a project to them or cut a highlight montage
  dub <video>                 Translate + re-voice on-device (TTS), timed to the original, original ducked
  critique <video>            Vision critic: black frames, jump cuts, captions over faces, contrast, shake, off-brand colour
  describe <video> --at <s>   Describe one frame with a local vision model (Ollama: moondream, llava, qwen2.5vl…)
  mcp                         Start the MCP server on stdio (for Claude Desktop, Cursor, …)

Common options
  -o, --output <path>         Output file (defaults next to the input)
  -t, --transcript <path>     Reuse a transcript (.json/.srt/.vtt) instead of running Whisper
  -m, --model <size>          Whisper model: tiny | base | small (default base)
  -l, --language <code>       Spoken language, e.g. en, hi, bn (auto-detected by default)
  -s, --style <id>            Caption style id (default hormozi; see \`chhobicut styles\`)
      --json                  Machine-readable JSON on stdout (progress stays on stderr)
      --no-provenance         Do not attach Content Credentials to rendered files
  -q, --quiet                 No progress output
  -h, --help / -v, --version

caption options
  --aspect <original|9:16|1:1|4:5|16:9>   --fit <fill|blur>   --resolution <px>   --position-y <0..1>
  --cut-silences  --cut-fillers  --cut-bad-takes  --cut-all  --ai-badge [text]

cut options
  --no-silences  --no-fillers  --no-bad-takes  --min-gap <sec>  --pad <sec>  --dry-run

clean options
  --no-fillers  --no-pauses  --no-retakes  --no-repeats  --min-pause <sec> (0.6)  --pad <sec> (0.12)
  --extra-fillers <a,b>  --aggressive  --skip <id,id>  (ids from --dry-run)  --dry-run
chapters options
  --min-chapter <sec> (30)  --max-chapters <n> (12)  --target-chapter <sec> (120)  --tags <a,b>
  --ollama-model <name>  --ollama-url <url>   Name chapters with a local Ollama model (localhost only)
  -o <file.txt>               Write the YouTube description there
export options
  -f, --format <srt|vtt|ass|json|fcpxml|xmeml|edl|otio|chapters>   --word-timestamps
  --fps <rate> (timeline: 23.976 … 60, default the media's)   --aspect (timeline sequence size)
  --chapter-format <youtube|vtt|ffmetadata|json> (default youtube)   --no-chapters (timeline markers)
  (and the --cut-* flags to export the edited timeline)

import options
  --media <video>   --fps <rate> (EDL)   -o <plan.json | video.mp4>

clips options
  --min <sec> (15)  --max <sec> (60)  --count <n> (5)

beat-sync options
  --project <file.chhobicut.json>   Snap that project's active sequence to the beat (writes -o or <project>.beat.chhobicut.json)
  --grid <beats|downbeats>  --max-shift <sec>  --offset <sec>  --no-markers  --no-snap
  --transitions <retime|dissolve|dip|push|wipe|zoom>  --transition-beats <n>  --pulse
  --montage <a.mp4,b.mp4,...>  --length <sec> (30)  --beats-per-shot <n> (4)  --order <chronological|energy>
  --width <px> (1280)  --height <px> (720)  --dry-run (plan only)   --sensitivity <0..1>  --prefer-bpm <n>

dub options
  --to <lang>                 Dub language (en, hi, bn, es, fr, de, pt, ru, ar, vi, ko, ro); same as source = voiceover
  --voice <id>                Voice model id (default: first voice for the language)
  --duck <0..1>               Original audio level under the dub (default 0.15)
  --max-rate <1..2>           Fastest speed-up used to fit a line (default 1.35)
  --ollama-model <name>       Translate with a local Ollama model instead of Opus-MT/NLLB
  --ollama-url <url>          Ollama URL (localhost only, default http://localhost:11434)
  --consent                   Required: you own the content (or have permission) and will label it AI-dubbed
  --accept-license            Required for MMS-TTS voices (CC-BY-NC-4.0, non-commercial)
  --no-srt                    Do not write the dubbed-lines .srt next to the output

critique / describe options
  --project <file.chhobicut.json>   Review that edit (cuts, captions, brand) instead of the raw video
  --samples <n> (16)  --vlm (add local vision-model notes)  --apply (save the suggested fixes to --project)
  --at <sec>  --detailed  --vision-model <name>  (Ollama URL from --ollama-url, localhost/LAN only)

Examples
  chhobicut transcribe talk.mp4 -m tiny
  chhobicut caption talk.mp4 -t talk.transcript.json -s beast --aspect 9:16 --cut-all
  chhobicut export talk.transcript.json -f srt -o talk.srt
  chhobicut cut talk.mp4 --dry-run --json
  chhobicut clean talk.mp4 -t talk.transcript.json --min-pause 0.8 --skip pause:12.4
  chhobicut chapters talk.cut.transcript.json -o description.txt
  chhobicut beat-sync song.mp3 --project edit.chhobicut.json --pulse --transitions dissolve
  chhobicut beat-sync song.mp3 --montage a.mp4,b.mp4 --length 20 -o reel.mp4
  chhobicut dub talk.mp4 -t talk.transcript.json --to bn --consent --accept-license
  chhobicut export talk.mp4 -t talk.transcript.json -f fcpxml --cut-all -o talk.fcpxml
  chhobicut import resolve-cut.otio --media talk.mp4 -o talk.recut.mp4
  chhobicut provenance talk.captioned.mp4
`

const OPTIONS = {
  output: { type: 'string', short: 'o' },
  transcript: { type: 'string', short: 't' },
  model: { type: 'string', short: 'm' },
  language: { type: 'string', short: 'l' },
  style: { type: 'string', short: 's' },
  format: { type: 'string', short: 'f' },
  json: { type: 'boolean' },
  quiet: { type: 'boolean', short: 'q' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
  aspect: { type: 'string' },
  fit: { type: 'string' },
  resolution: { type: 'string' },
  'position-y': { type: 'string' },
  'cut-silences': { type: 'boolean' },
  'cut-fillers': { type: 'boolean' },
  'cut-bad-takes': { type: 'boolean' },
  'cut-all': { type: 'boolean' },
  silences: { type: 'boolean', default: true },
  fillers: { type: 'boolean', default: true },
  'bad-takes': { type: 'boolean', default: true },
  'min-gap': { type: 'string' },
  pad: { type: 'string' },
  'dry-run': { type: 'boolean' },
  'word-timestamps': { type: 'boolean' },
  category: { type: 'string' },
  min: { type: 'string' },
  max: { type: 'string' },
  count: { type: 'string' },
  project: { type: 'string' },
  grid: { type: 'string' },
  'max-shift': { type: 'string' },
  offset: { type: 'string' },
  markers: { type: 'boolean', default: true },
  snap: { type: 'boolean', default: true },
  transitions: { type: 'string' },
  'transition-beats': { type: 'string' },
  pulse: { type: 'boolean' },
  montage: { type: 'string' },
  length: { type: 'string' },
  'beats-per-shot': { type: 'string' },
  order: { type: 'string' },
  width: { type: 'string' },
  height: { type: 'string' },
  sensitivity: { type: 'string' },
  'prefer-bpm': { type: 'string' },
  to: { type: 'string' },
  voice: { type: 'string' },
  duck: { type: 'string' },
  'max-rate': { type: 'string' },
  'ollama-model': { type: 'string' },
  'ollama-url': { type: 'string' },
  consent: { type: 'boolean' },
  'accept-license': { type: 'boolean' },
  srt: { type: 'boolean', default: true },
  fps: { type: 'string' },
  media: { type: 'string' },
  'chapter-format': { type: 'string' },
  chapters: { type: 'boolean', default: true },
  'ai-badge': { type: 'boolean' },
  'badge-text': { type: 'string' },
  provenance: { type: 'boolean', default: true },
  sidecar: { type: 'string' },
  pauses: { type: 'boolean', default: true },
  retakes: { type: 'boolean', default: true },
  repeats: { type: 'boolean', default: true },
  'min-pause': { type: 'string' },
  'extra-fillers': { type: 'string' },
  aggressive: { type: 'boolean' },
  skip: { type: 'string' },
  'min-chapter': { type: 'string' },
  'max-chapters': { type: 'string' },
  'target-chapter': { type: 'string' },
  tags: { type: 'string' },
  samples: { type: 'string' },
  vlm: { type: 'boolean' },
  apply: { type: 'boolean' },
  at: { type: 'string' },
  detailed: { type: 'boolean' },
  'vision-model': { type: 'string' },
} as const

export class UsageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UsageError'
  }
}

const TRANSCRIPT_EXT = /\.(json|srt|vtt)$/i
const VIDEO_EXT = /\.(mp4|mov|m4v|mkv|webm|m4a|mp3|wav)$/i

function num(v: string | undefined, name: string, min = -Infinity, max = Infinity): number | undefined {
  if (v == null) return undefined
  const n = Number(v)
  if (!Number.isFinite(n) || n < min || n > max) throw new UsageError(`--${name} must be a number between ${min} and ${max}`)
  return n
}

function oneOf<T extends string>(v: string | undefined, allowed: readonly T[], name: string): T | undefined {
  if (v == null) return undefined
  if (!(allowed as readonly string[]).includes(v)) throw new UsageError(`--${name} must be one of ${allowed.join(', ')}`)
  return v as T
}

/** Run the CLI. Returns the process exit code (0 ok, 1 error, 2 usage). */
export async function runCli(argv: readonly string[], io: CliIO = defaultIO): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true, allowNegative: true, strict: true })
  } catch (e) {
    io.stderr(`${(e as Error).message}\n\nRun chhobicut --help for usage.\n`)
    return 2
  }
  const { values: o, positionals } = parsed
  const [cmd, ...rest] = positionals
  if (o.version) {
    io.stdout(`${VERSION}\n`)
    return 0
  }
  if (o.help || !cmd) {
    io.stdout(HELP)
    return cmd || o.help ? 0 : 2
  }

  const json = !!o.json
  const log = (s: string) => {
    if (!o.quiet) io.stderr(s)
  }
  const print = (data: unknown, human: string) => io.stdout(json ? `${JSON.stringify(data, null, 2)}\n` : human.endsWith('\n') ? human : `${human}\n`)
  let lastStage = ''
  const onProgress = (p: EngineProgress) => {
    const pct = Math.round(p.progress * 100)
    const key = `${p.stage}:${pct}`
    if (key === lastStage) return
    lastStage = key
    log(`\r${p.stage} ${pct}%${p.detail ? ` (${p.detail})` : ''}   ${p.progress >= 1 ? '\n' : ''}`)
  }
  const tOpts = (): TranscribeFileOptions => ({
    model: oneOf<ModelSize>(o.model, ['tiny', 'base', 'small'], 'model'),
    language: o.language,
    onProgress,
    runner: io.runner,
  })
  /** Positional that may be media or a transcript file. */
  const source = (arg: string | undefined) => {
    if (!arg && !o.transcript) throw new UsageError(`${cmd}: give a media file or --transcript`)
    if (arg && TRANSCRIPT_EXT.test(arg) && !o.transcript) return { media: undefined, transcript: arg }
    return { media: arg, transcript: o.transcript }
  }
  const load = (media: string | undefined, transcript: string | undefined): Promise<Transcript> => getTranscript(media, transcript, tOpts())
  const cutFlags = (): CutOptions | null => {
    const all = !!o['cut-all']
    const c = { silences: all || !!o['cut-silences'], fillers: all || !!o['cut-fillers'], badTakes: all || !!o['cut-bad-takes'] }
    return c.silences || c.fillers || c.badTakes ? c : null
  }

  try {
    switch (cmd) {
      case 'transcribe': {
        const input = rest[0]
        if (!input) throw new UsageError('transcribe: give a media file')
        const fmt = o.format ?? 'json'
        if (fmt !== 'txt' && !isSubtitleFormat(fmt)) throw new UsageError(`--format must be one of ${[...SUBTITLE_FORMATS, 'txt'].join(', ')}`)
        const t = await load(input, undefined)
        const out = o.output ?? siblingPath(input, fmt === 'json' ? '.transcript.json' : `.${fmt}`)
        const text = t.words.map((w) => w.text.trim()).join(' ')
        await writeFile(out, fmt === 'json' ? toJSON(t) : fmt === 'txt' ? `${text}\n` : exportSubtitles(t, fmt, { style: o.style }))
        print(
          { output: out, language: t.language, durationSec: t.durationSec, words: t.words.length, fillers: t.words.filter((w) => w.isFiller).length, text },
          `Wrote ${out} (${t.words.length} words, ${t.language}, ${t.durationSec}s)`,
        )
        return 0
      }
      case 'styles': {
        const category = oneOf<StyleCategory>(o.category, STYLE_CATEGORIES, 'category')
        const styles = listStyles({ query: rest.join(' '), category })
        const w = Math.max(4, ...styles.map((s) => s.id.length))
        print({ count: styles.length, styles }, styles.map((s) => `${s.id.padEnd(w)}  ${(s.category ?? '').padEnd(7)}  ${s.name} — ${s.tagline}`).join('\n'))
        return 0
      }
      case 'caption': {
        const input = rest[0]
        if (!input) throw new UsageError('caption: give a video file')
        const t = await load(input, o.transcript)
        const out = o.output ?? siblingPath(input, '.captioned.mp4')
        let lastPct = -1
        const res = await captionVideo({
          input,
          output: out,
          transcript: t,
          style: o.style,
          aspect: oneOf<AspectId>(o.aspect, ASPECT_IDS, 'aspect'),
          fit: oneOf(o.fit, ['fill', 'blur'] as const, 'fit'),
          resolution: num(o.resolution, 'resolution', 144, 2160),
          brand: o['position-y'] != null ? { positionY: num(o['position-y'], 'position-y', 0, 1)! } : undefined,
          cuts: cutFlags(),
          badge: o['ai-badge'] ? (o['badge-text'] ?? 'AI-edited') : undefined,
          onProgress: ({ frame, frames }) => {
            const pct = Math.floor((frame / frames) * 100)
            if (pct !== lastPct) log(`\rrender ${pct}%   ${frame === frames ? '\n' : ''}`)
            lastPct = pct
          },
        })
        const cred = o.provenance
          ? await writeProvenance(out, {
              source: input,
              tools: cliTools({ model: o.transcript ? undefined : (tOpts().model ?? 'base'), transcript: true, cuts: cutFlags() }),
              actions: [{ action: 'c2pa.edited', description: 'captions', parameters: { style: res.style } }],
              badge: !!o['ai-badge'],
            })
          : null
        print(
          { ...res, provenance: cred ? { sidecar: cred.sidecar, embedded: cred.embedded } : null },
          `Wrote ${res.output} (${res.width}x${res.height}, ${res.durationSec}s, style ${res.style})${cred ? `\nContent Credentials: ${cred.sidecar}` : ''}`,
        )
        return 0
      }
      case 'cut': {
        const input = rest[0]
        if (!input) throw new UsageError('cut: give a media file')
        const t = await load(input, o.transcript)
        const plan = planCuts(t, {
          silences: o.silences,
          fillers: o.fillers,
          badTakes: o['bad-takes'],
          minGapSec: num(o['min-gap'], 'min-gap', 0.1, 10),
          padSec: num(o.pad, 'pad', 0, 1),
        })
        const result: Record<string, unknown> = { stats: plan.stats, kept: plan.kept, badTakes: plan.badTakes.map(({ start, end, text }) => ({ start, end, text })) }
        const s = plan.stats
        let human = `${s.silences} pauses, ${s.fillers} fillers, ${s.badTakes} bad takes → ${s.originalSec}s to ${s.keptSec}s`
        for (const b of plan.badTakes) human += `\n  bad take ${b.start.toFixed(2)}–${b.end.toFixed(2)}s: "${b.text}"`
        if (!o['dry-run']) {
          const out = o.output ?? siblingPath(input, `.cut${extname(input) || '.mp4'}`)
          await cutMedia(input, out, plan.kept)
          const tOut = siblingPath(out, '.transcript.json')
          await writeFile(tOut, toJSON(editedTranscript(t, plan)))
          Object.assign(result, { output: out, transcript: tOut })
          human += `\nWrote ${out} and ${tOut}`
          if (o.provenance) {
            const cred = await writeProvenance(out, {
              source: input,
              tools: cliTools({ model: o.transcript ? undefined : (tOpts().model ?? 'base'), transcript: true, cuts: { silences: o.silences, fillers: o.fillers, badTakes: o['bad-takes'] } }),
            })
            Object.assign(result, { provenance: { sidecar: cred.sidecar, embedded: cred.embedded } })
          }
        }
        print(result, human)
        return 0
      }
      case 'clean': {
        const input = rest[0]
        if (!input) throw new UsageError('clean: give a media file')
        const t = await load(input, o.transcript)
        const list = (v?: string) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 500) : undefined)
        const plan = planClean(t, {
          fillers: o.fillers,
          pauses: o.pauses,
          retakes: o.retakes,
          repeats: o.repeats,
          minPauseSec: num(o['min-pause'], 'min-pause', 0.15, 5),
          padSec: num(o.pad, 'pad', 0, 1),
          extraFillers: list(o['extra-fillers']),
          aggressiveFillers: o.aggressive,
          language: o.language,
          skip: list(o.skip),
        })
        const s = plan.stats
        const result: Record<string, unknown> = { stats: s, cuts: plan.cuts, kept: plan.kept }
        let human = `${s.fillers} fillers, ${s.pauses} pauses, ${s.retakes} retakes, ${s.repeats} repeats (${s.skipped} skipped) → ${s.originalSec}s to ${s.keptSec}s`
        for (const c of plan.cuts) human += `\n  ${c.enabled ? '✂' : '·'} ${c.id.padEnd(16)} ${c.start.toFixed(2)}–${c.end.toFixed(2)}s  ${c.kind === 'pause' ? `${c.text} pause` : `"${c.text}"`}`
        if (!o['dry-run']) {
          const out = o.output ?? siblingPath(input, `.clean${extname(input) || '.mp4'}`)
          await cutMedia(input, out, plan.kept)
          const tOut = siblingPath(out, '.transcript.json')
          await writeFile(tOut, toJSON(editedTranscript(t, plan)))
          Object.assign(result, { output: out, transcript: tOut })
          human += `\nWrote ${out} and ${tOut}`
        }
        print(result, human)
        return 0
      }
      case 'chapters': {
        const { media, transcript } = source(rest[0])
        const t = await load(media, transcript)
        if (o['ollama-url'] && !o['ollama-model']) throw new UsageError('chapters: --ollama-url needs --ollama-model')
        const res = await chaptersFor(t, {
          minChapterSec: num(o['min-chapter'], 'min-chapter', 10, 600),
          maxChapters: num(o['max-chapters'], 'max-chapters', 1, 50),
          targetChapterSec: num(o['target-chapter'], 'target-chapter', 20, 1800),
          extraTags: o.tags ? o.tags.split(',').slice(0, 50) : undefined,
          ollama: o['ollama-model'] ? { url: o['ollama-url'] ?? 'http://localhost:11434', model: o['ollama-model'] } : null,
        })
        if (o.output) await writeFile(o.output, `${res.youtube.titles[0] ?? ''}\n\n${res.youtube.description}\n\nTags: ${res.youtube.tags.join(', ')}\n`)
        const warn = res.issues.length ? `\n(YouTube will not show these as chapters: ${res.issues.join(', ')})` : ''
        print(
          { ...res, output: o.output ?? null },
          `${res.youtube.chapterText}${warn}\n\nTitle ideas:\n${res.youtube.titles.map((x) => `  ${x}`).join('\n')}\nTags: ${res.youtube.tags.join(', ')}${o.output ? `\nWrote ${o.output}` : ''}`,
        )
        return 0
      }
      case 'export': {
        const { media, transcript } = source(rest[0])
        const ext = o.output ? extname(o.output).slice(1).toLowerCase() : ''
        const fmt = o.format ?? (ext === 'xml' ? 'xmeml' : ext || 'srt')
        const ALL = [...SUBTITLE_FORMATS, ...TIMELINE_FORMATS, 'chapters']
        if (!isSubtitleFormat(fmt) && !isTimelineFormat(fmt) && fmt !== 'chapters') throw new UsageError(`--format must be one of ${ALL.join(', ')}`)
        const cuts = cutFlags()
        if (isTimelineFormat(fmt)) {
          // Words are only needed to cut (Whisper runs then) or for chapter markers (when a transcript is given).
          const t = transcript || cuts ? await load(media, transcript) : undefined
          const res = await exportTimeline({
            format: fmt,
            media: media ?? o.media,
            transcript: t,
            cuts,
            fps: num(o.fps, 'fps', 1, 240),
            aspect: oneOf<AspectId>(o.aspect, ASPECT_IDS, 'aspect'),
            chapters: o.chapters,
            name: basename(media ?? transcript ?? 'edit').replace(/\.transcript\.json$|\.[^.]+$/, ''),
          })
          if (o.output) {
            await writeFile(o.output, res.content)
            print({ format: fmt, output: o.output, clips: res.clips, durationSec: res.durationSec }, `Wrote ${o.output} (${res.clips} clips, ${res.durationSec}s)`)
          } else if (json) print({ format: fmt, output: null, clips: res.clips, durationSec: res.durationSec, content: res.content }, '')
          else io.stdout(res.content)
          return 0
        }
        if (fmt === 'chapters') {
          const cf = oneOf<ChapterFormat>(o['chapter-format'], CHAPTER_FORMATS, 'chapter-format') ?? 'youtube'
          const t = await load(media, transcript)
          const res = exportChapters(t, cf, cuts, basename(media ?? transcript ?? '').replace(/\.[^.]+$/, ''))
          if (o.output) {
            await writeFile(o.output, res.text)
            print({ format: cf, output: o.output, chapters: res.chapters }, `Wrote ${o.output} (${res.chapters.length} chapters)`)
          } else if (json) print({ format: cf, output: null, chapters: res.chapters, content: res.text }, '')
          else io.stdout(res.text)
          return 0
        }
        let t = await load(media, transcript)
        if (cuts) t = editedTranscript(t, planCuts(t, cuts))
        const content = exportSubtitles(t, fmt, { style: o.style, wordTimestamps: o['word-timestamps'] })
        if (o.output) {
          await writeFile(o.output, content)
          print({ format: fmt, output: o.output }, `Wrote ${o.output}`)
        } else if (json) print({ format: fmt, output: null, content }, '')
        else io.stdout(content)
        return 0
      }
      case 'clips': {
        const { media, transcript } = source(rest[0])
        const t = await load(media, transcript)
        const clips = await findClips(t, {
          minSec: num(o.min, 'min', 1),
          maxSec: num(o.max, 'max', 1),
          maxClips: num(o.count, 'count', 1, 50),
          media,
        })
        print(
          { count: clips.length, clips },
          clips.length
            ? clips.map((c) => `${c.id}  ${c.start.toFixed(1)}–${c.end.toFixed(1)}s  score ${c.score}  "${c.hook}"\n    ${c.reason}`).join('\n')
            : 'No clips found (try --min/--max)',
        )
        return 0
      }
      case 'beat-sync':
      case 'beats': {
        const music = rest[0]
        if (!music) throw new UsageError('beat-sync: give a music or video file')
        const grid = oneOf(o.grid, ['beats', 'downbeats'] as const, 'grid')
        const trans = oneOf(o.transitions, ['retime', ...TRANSITION_TYPES] as const, 'transitions')
        const order = oneOf(o.order, ['chronological', 'energy'] as const, 'order')
        const syncOpts = {
          grid,
          maxShift: num(o['max-shift'], 'max-shift', 0.01, 10),
          offset: num(o.offset, 'offset', -3600, 3600),
          markers: o.markers,
          snapCuts: o.snap,
          transitions: trans === undefined ? (false as const) : trans === 'retime' ? ('retime' as const) : { add: trans },
          transitionBeats: num(o['transition-beats'], 'transition-beats', 0.25, 16),
          pulse: o.pulse,
        }
        const montageOpts = { targetDuration: num(o.length, 'length', 1, 600), beatsPerShot: num(o['beats-per-shot'], 'beats-per-shot', 1, 16), order }
        const size = { width: num(o.width, 'width', 16, 3840), height: num(o.height, 'height', 16, 3840) }
        const analysis = await analyzeFile(music, { sensitivity: num(o.sensitivity, 'sensitivity', 0, 1), preferBpm: num(o['prefer-bpm'], 'prefer-bpm', 40, 240) })
        const result: Record<string, unknown> = { music, ...summarizeAnalysis(analysis) }
        let human = analysis.bpm ? `${analysis.bpm} BPM (confidence ${analysis.confidence}), ${analysis.beats.length} beats, ${analysis.downbeats.length} bars` : 'No steady beat found'
        if (o.project) {
          const out = o.output ?? siblingPath(o.project.replace(/\.chhobicut\.json$/i, '.json'), '.beat.chhobicut.json')
          const res = await syncProjectFile(o.project, out, analysis, syncOpts)
          result.project = res
          const r = res.report
          human += `\nSnapped ${r.cutsSnapped} cuts, moved ${r.clipsMoved} clips, ${r.transitions} transitions, ${r.pulses} pops, ${r.markers} markers -> ${res.output}`
        }
        if (o.montage) {
          const sources = o.montage.split(',').map((x) => x.trim()).filter(Boolean)
          const plan = await planMontageFiles(analysis, { sources, ...montageOpts })
          result.montage = plan
          human += `\nMontage: ${plan.shots.length} shots, ${plan.duration}s from music ${plan.musicIn}s`
          if (!o['dry-run']) {
            const out = o.output && !o.project ? o.output : siblingPath(music, '.montage.mp4')
            await renderMontage(plan, music, out, size)
            result.output = out
            human += ` -> ${out}`
          }
        }
        print(result, human)
        return 0
      }
      case 'import': {
        const file = rest[0]
        if (!file) throw new UsageError('import: give an .otio, .edl, .fcpxml or Premiere .xml file')
        const plan = await importTimeline(file, { media: o.media, fps: num(o.fps, 'fps', 1, 240) })
        const result: Record<string, unknown> = { ...plan }
        let human = `${plan.used} of ${plan.clips} clips from ${plan.format.toUpperCase()} "${plan.name}" → ${plan.kept.length} kept ranges`
        for (const w of plan.warnings) human += `\n  note: ${w}`
        if (o.output && VIDEO_EXT.test(o.output)) {
          if (!o.media) throw new UsageError('import: --media <video> is needed to render the cut')
          await cutMedia(o.media, o.output, plan.kept)
          if (o.provenance) {
            const cred = await writeProvenance(o.output, { source: o.media, tools: [], actions: [{ action: 'c2pa.edited', description: `cut list imported from ${basename(file)}`, parameters: { clips: plan.used } }] })
            result.provenance = { sidecar: cred.sidecar, embedded: cred.embedded }
          }
          result.output = o.output
          human += `\nWrote ${o.output}`
        } else if (o.output) {
          await writeFile(o.output, `${JSON.stringify({ kept: plan.kept, warnings: plan.warnings }, null, 2)}\n`)
          result.output = o.output
          human += `\nWrote ${o.output}`
        }
        print(result, human)
        return 0
      }
      case 'dub': {
        const input = rest[0]
        if (!input) throw new UsageError('dub: give a video or audio file')
        if (!o.to) throw new UsageError('dub: give --to <lang>')
        if (!o.consent) throw new UsageError('dub: pass --consent to confirm you own the content (or have permission) and will label it AI-dubbed')
        const t = await load(input, o.transcript)
        const out = o.output ?? siblingPath(input, `.${o.to}.dub${extname(input) || '.mp4'}`)
        const res = await dubVideo({
          input,
          output: out,
          transcript: t,
          target: o.to,
          voice: o.voice,
          consent: { rights: true, disclose: true, nonCommercial: !!o['accept-license'] },
          duck: num(o.duck, 'duck', 0, 1),
          maxRate: num(o['max-rate'], 'max-rate', 1, 2),
          ollama: o['ollama-model'] ? { url: o['ollama-url'] ?? 'http://localhost:11434', model: o['ollama-model'] } : null,
          srt: o.srt,
          models: io.dubModels,
          onProgress,
        })
        print(res, `Wrote ${res.output}${res.srt ? ` and ${res.srt}` : ''} (${res.lines} lines in ${res.target}, ${res.spedUp} sped up, voice ${res.voice}, ${res.licence})`)
        return 0
      }
      case 'provenance': {
        const file = rest[0]
        if (!file) throw new UsageError('provenance: give a file')
        const c = await checkProvenance(file, o.sidecar)
        if (!c.found) {
          print({ found: false }, `No Content Credentials in ${file}`)
          return 1
        }
        const m = c.manifest
        const tools = m?.ai.tools.map((x) => `${x.model ?? x.tool} (${x.task}, ${x.runtime})`) ?? []
        print(
          { found: true, source: c.source, intact: c.intact ?? null, problems: c.problems, manifest: m },
          [
            `Content Credentials (${c.source}, ${m?.signature.status ?? 'unknown'}): ${m?.claim_generator ?? '?'}`,
            `  ${c.intact === false ? 'MODIFIED after export' : c.intact ? 'intact (hash matches)' : 'no hash'}`,
            `  AI used: ${m?.ai.used ? 'yes' : 'no'}${m?.ai.generative ? ' (generative)' : ''}`,
            ...tools.map((x) => `  - ${x}`),
            ...c.problems.map((p) => `  problem: ${p}`),
          ].join('\n'),
        )
        return c.problems.length ? 1 : 0
      }
      case 'critique': {
        const input = rest[0]
        if (!input) throw new UsageError('critique: give a video file')
        const project = o.project ? await readProjectFile(o.project) : null
        const vo = { ollamaUrl: o['ollama-url'], ollamaModel: o['vision-model'], runner: io.visionRunner, fetchImpl: io.fetchImpl }
        const res = await critiqueVideo(input, project, { samples: num(o.samples, 'samples', 4, 60), vlm: !!o.vlm }, vo)
        let saved: string | null = null
        if (o.apply) {
          if (!o.project) throw new UsageError('critique: --apply needs --project')
          const applied = applyCalls(res.project, res.fixes.map((f) => ({ tool: f.tool, args: f.args })))
          await writeProjectFile(o.project, applied.project)
          saved = o.project
        }
        const lines = res.issues.map((i) => `  [${i.severity}] ${i.message}${i.fix ? `  → ${i.fix.tool} ${JSON.stringify(i.fix.args)}` : ''}`)
        print(
          { issues: res.issues, fixes: res.fixes, sampled: res.sampled, vlm: res.vlm, saved },
          `${res.issues.length ? `${res.issues.length} issue(s) in ${res.sampled} frames:\n${lines.join('\n')}` : `No issues in ${res.sampled} frames.`}${saved ? `\nSaved fixes to ${saved}` : ''}`,
        )
        return 0
      }
      case 'describe': {
        const input = rest[0]
        if (!input) throw new UsageError('describe: give a video file')
        const at = num(o.at, 'at', 0, 86400) ?? 0
        const project = o.project ? await readProjectFile(o.project) : null
        const res = await describeVideoFrame(input, project, { time_sec: at, detail: o.detailed ? 'detailed' : 'short' }, {
          ollamaUrl: o['ollama-url'],
          ollamaModel: o['vision-model'],
          runner: io.visionRunner,
          fetchImpl: io.fetchImpl,
        })
        print(res, `${res.time} (${res.model}): ${res.text}`)
        return 0
      }
      case 'mcp':
        await startStdioServer()
        return -1 // keep running
      default:
        throw new UsageError(`Unknown command "${cmd}"`)
    }
  } catch (e) {
    const usage = e instanceof UsageError
    if (json) io.stdout(`${JSON.stringify({ error: (e as Error).message })}\n`)
    io.stderr(`chhobicut: ${(e as Error).message}${usage ? '\nRun chhobicut --help for usage.' : ''}\n`)
    return usage ? 2 : 1
  }
}
