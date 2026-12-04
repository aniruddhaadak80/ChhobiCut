/** `chhobicut` command line. `runCli(argv)` is the testable entry; bin/ calls it with process.argv. */
import { writeFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { parseArgs } from 'node:util'
import { STYLE_CATEGORIES } from '../../../src/captions/presets'
import type { StyleCategory } from '../../../src/captions/types'
import { toJSON } from '../../../src/engine/exporters'
import type { EngineProgress, ModelSize, Transcript } from '../../../src/engine/types'
import type { AspectId } from '../../../src/render/frame'
import { findClips } from './clips'
import { cutMedia, editedTranscript, planCuts, type CutOptions } from './cuts'
import { siblingPath, startStdioServer } from './mcp'
import { ASPECT_IDS, captionVideo } from './render'
import { listStyles } from './styles'
import { exportSubtitles, isSubtitleFormat, SUBTITLE_FORMATS } from './subtitles'
import { getTranscript, type TranscribeFileOptions } from './transcript'
import { VERSION } from './version'
import type { WhisperRunner } from '../../../src/engine/pipeline'

export interface CliIO {
  stdout: (s: string) => void
  stderr: (s: string) => void
  /** Whisper backend override (tests). */
  runner?: WhisperRunner
}

const defaultIO: CliIO = { stdout: (s) => process.stdout.write(s), stderr: (s) => process.stderr.write(s) }

export const HELP = `chhobicut ${VERSION} — free, local animated captions for video (no upload, no account)

Usage: chhobicut <command> [options]

Commands
  transcribe <media>          Transcribe with on-device Whisper → ChhobiCut JSON (or --format srt|vtt|ass)
  caption <video>             Burn animated captions into an MP4 (optionally reframe and cut)
  cut <media>                 Remove silences, filler words and bad takes (keeps the last take)
  export <transcript|media>   Write subtitles: srt | vtt | ass | json
  styles [query]              List caption styles
  clips <transcript|media>    Find the best short-form clips
  mcp                         Start the MCP server on stdio (for Claude Desktop, Cursor, …)

Common options
  -o, --output <path>         Output file (defaults next to the input)
  -t, --transcript <path>     Reuse a transcript (.json/.srt/.vtt) instead of running Whisper
  -m, --model <size>          Whisper model: tiny | base | small (default base)
  -l, --language <code>       Spoken language, e.g. en, hi, bn (auto-detected by default)
  -s, --style <id>            Caption style id (default hormozi; see \`chhobicut styles\`)
      --json                  Machine-readable JSON on stdout (progress stays on stderr)
  -q, --quiet                 No progress output
  -h, --help / -v, --version

caption options
  --aspect <original|9:16|1:1|4:5|16:9>   --fit <fill|blur>   --resolution <px>   --position-y <0..1>
  --cut-silences  --cut-fillers  --cut-bad-takes  --cut-all

cut options
  --no-silences  --no-fillers  --no-bad-takes  --min-gap <sec>  --pad <sec>  --dry-run

export options
  -f, --format <srt|vtt|ass|json>   --word-timestamps   (and the --cut-* flags to export the edited timeline)

clips options
  --min <sec> (15)  --max <sec> (60)  --count <n> (5)

Examples
  chhobicut transcribe talk.mp4 -m tiny
  chhobicut caption talk.mp4 -t talk.transcript.json -s beast --aspect 9:16 --cut-all
  chhobicut export talk.transcript.json -f srt -o talk.srt
  chhobicut cut talk.mp4 --dry-run --json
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
} as const

export class UsageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UsageError'
  }
}

const TRANSCRIPT_EXT = /\.(json|srt|vtt)$/i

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
          onProgress: ({ frame, frames }) => {
            const pct = Math.floor((frame / frames) * 100)
            if (pct !== lastPct) log(`\rrender ${pct}%   ${frame === frames ? '\n' : ''}`)
            lastPct = pct
          },
        })
        print(res, `Wrote ${res.output} (${res.width}x${res.height}, ${res.durationSec}s, style ${res.style})`)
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
        }
        print(result, human)
        return 0
      }
      case 'export': {
        const { media, transcript } = source(rest[0])
        const fmt = o.format ?? (o.output ? extname(o.output).slice(1).toLowerCase() : 'srt')
        if (!isSubtitleFormat(fmt)) throw new UsageError(`--format must be one of ${SUBTITLE_FORMATS.join(', ')}`)
        let t = await load(media, transcript)
        const cuts = cutFlags()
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
