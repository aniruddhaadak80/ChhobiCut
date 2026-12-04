/**
 * MCP server (stdio): lets AI agents (Claude Desktop, Cursor, Claude Code, …) caption,
 * cut and export videos fully on the local machine.
 */
import { writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { toJSON } from '../../../src/engine/exporters'
import type { ModelSize, Transcript } from '../../../src/engine/types'
import type { WhisperRunner } from '../../../src/engine/pipeline'
import { STYLE_CATEGORIES } from '../../../src/captions/presets'
import { findClips } from './clips'
import { cutMedia, editedTranscript, planCuts } from './cuts'
import { probe } from './media'
import { ASPECT_IDS, captionVideo } from './render'
import { listStyles } from './styles'
import { exportSubtitles, SUBTITLE_FORMATS } from './subtitles'
import { createNodeRunner, defaultCacheDir, loadTranscript, transcribeFile } from './transcript'
import { VERSION } from './version'
import { CHAPTER_FORMATS, TIMELINE_FORMATS } from '../../../src/interop/index'
import { checkProvenance, cliTools, exportChapters, exportTimeline, importTimeline, writeProvenance } from './interop'

export interface ServerOptions {
  /** Whisper backend factory (tests inject a fake). Runners are cached per model for the server's life. */
  runnerFactory?: (model: ModelSize) => Promise<WhisperRunner>
  /** Base directory for relative paths (default process.cwd()). */
  cwd?: string
}

type Json = Record<string, unknown>
const ok = (data: Json) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }], structuredContent: data })
const fail = (e: unknown) => ({ isError: true, content: [{ type: 'text' as const, text: e instanceof Error ? e.message : String(e) }] })

/** `talk.mp4` + `.captioned.mp4` → `talk.captioned.mp4` next to the input. */
export function siblingPath(input: string, suffix: string): string {
  return join(dirname(input), basename(input, extname(input)) + suffix)
}

export function createServer(opts: ServerOptions = {}): McpServer {
  const cwd = opts.cwd ?? process.cwd()
  const abs = (p: string) => resolve(cwd, p)
  const runners = new Map<ModelSize, Promise<WhisperRunner>>()
  const factory = opts.runnerFactory ?? ((m: ModelSize) => createNodeRunner(m, defaultCacheDir()))
  const runnerFor = (m: ModelSize) => {
    if (!runners.has(m)) runners.set(m, factory(m).catch((e) => (runners.delete(m), Promise.reject(e))))
    return runners.get(m)!
  }

  const model = z.enum(['tiny', 'base', 'small']).optional().describe('Whisper model size (default base; tiny is fastest, small most accurate)')
  const language = z.string().optional().describe('Whisper language code, e.g. "en", "hi", "bn". Auto-detected when omitted')
  const transcriptArg = z
    .string()
    .optional()
    .describe('Path to a transcript from `transcribe` (ChhobiCut .json, or .srt/.vtt). Skips re-running Whisper')

  async function transcriptFor(input: string | undefined, transcript: string | undefined, m?: ModelSize, lang?: string): Promise<Transcript> {
    if (transcript) return loadTranscript(abs(transcript), input ? (await probe(abs(input))).duration : 0)
    if (!input) throw new Error('Give `input` (a media file) or `transcript` (a transcript file)')
    return transcribeFile(abs(input), { runner: await runnerFor(m ?? 'base'), language: lang })
  }

  const server = new McpServer({ name: 'chhobicut', version: VERSION })

  server.registerTool(
    'transcribe',
    {
      title: 'Transcribe media',
      description:
        'Transcribe a local video/audio file with on-device Whisper (word timestamps, filler marking). Saves a ChhobiCut JSON transcript (default: <input>.transcript.json) that the other tools accept as `transcript`.',
      inputSchema: {
        input: z.string().describe('Path to the video or audio file'),
        model,
        language,
        output: z.string().optional().describe('Where to save the transcript JSON'),
      },
    },
    async ({ input, model: m, language: lang, output }) => {
      try {
        const t = await transcriptFor(input, undefined, m, lang)
        const out = abs(output ?? siblingPath(input, '.transcript.json'))
        await writeFile(out, toJSON(t))
        const text = t.words.map((w) => w.text.trim()).join(' ')
        return ok({ transcript: out, language: t.language, durationSec: t.durationSec, words: t.words.length, fillers: t.words.filter((w) => w.isFiller).length, text })
      } catch (e) {
        return fail(e)
      }
    },
  )

  server.registerTool(
    'list_styles',
    {
      title: 'List caption styles',
      description: 'List the built-in animated caption styles (ids for caption_video / export_subtitles).',
      inputSchema: {
        query: z.string().optional().describe('Filter by words in name, tagline, tags, font or animation, e.g. "neon" or "karaoke"'),
        category: z.enum(STYLE_CATEGORIES as unknown as [string, ...string[]]).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ query, category }) => {
      const styles = listStyles({ query, category: category as never })
      return ok({ count: styles.length, styles })
    },
  )

  const cutFlags = {
    cut_silences: z.boolean().optional().describe('Remove pauses between words'),
    cut_fillers: z.boolean().optional().describe('Remove filler words (um, uh, "you know"…)'),
    cut_bad_takes: z.boolean().optional().describe('Remove abandoned sentence attempts, keeping the last take'),
  }

  server.registerTool(
    'caption_video',
    {
      title: 'Burn animated captions',
      description:
        'Render a video with animated, styled captions burned in (same renderer as the ChhobiCut web app). Optionally reframe (9:16, 1:1…) and cut silences/fillers/bad takes in the same pass. Writes an MP4.',
      inputSchema: {
        input: z.string().describe('Path to the source video'),
        output: z.string().optional().describe('Output MP4 path (default <input>.captioned.mp4)'),
        transcript: transcriptArg,
        style: z.string().optional().describe('Style id from list_styles (default hormozi)'),
        aspect: z.enum(ASPECT_IDS as unknown as [string, ...string[]]).optional().describe('Output aspect ratio (default original)'),
        fit: z.enum(['fill', 'blur']).optional().describe('fill = crop to cover, blur = fit over a blurred copy'),
        resolution: z.number().int().min(144).max(2160).optional().describe('Shorter output side in px (default source, max 1080)'),
        position_y: z.number().min(0).max(1).optional().describe('Vertical caption position, 0 top … 1 bottom (default 0.7)'),
        ai_badge: z.boolean().optional().describe('Burn a small visible "AI-edited" badge into the frames'),
        provenance: z.boolean().optional().describe('Attach Content Credentials (embedded manifest + .c2pa.json sidecar). Default true'),
        ...cutFlags,
        model,
        language,
      },
    },
    async (a) => {
      try {
        const t = await transcriptFor(a.input, a.transcript, a.model, a.language)
        const anyCut = a.cut_silences || a.cut_fillers || a.cut_bad_takes
        const res = await captionVideo({
          input: abs(a.input),
          output: abs(a.output ?? siblingPath(a.input, '.captioned.mp4')),
          transcript: t,
          style: a.style,
          aspect: a.aspect as never,
          fit: a.fit,
          resolution: a.resolution,
          brand: a.position_y != null ? { positionY: a.position_y } : undefined,
          cuts: anyCut ? { silences: !!a.cut_silences, fillers: !!a.cut_fillers, badTakes: !!a.cut_bad_takes } : null,
          badge: a.ai_badge ? 'AI-edited' : undefined,
        })
        const cred =
          a.provenance === false
            ? null
            : await writeProvenance(res.output, {
                source: abs(a.input),
                tools: cliTools({ model: a.transcript ? undefined : (a.model ?? 'base'), transcript: true, cuts: anyCut ? { silences: !!a.cut_silences, fillers: !!a.cut_fillers, badTakes: !!a.cut_bad_takes } : null }),
                badge: !!a.ai_badge,
              })
        return ok({ ...res, provenance: cred ? { sidecar: cred.sidecar, embedded: cred.embedded } : null })
      } catch (e) {
        return fail(e)
      }
    },
  )

  server.registerTool(
    'cut_silences',
    {
      title: 'Cut silences, fillers and bad takes',
      description:
        'Tighten a talking-head video: remove pauses, filler words and abandoned takes (keeping the last attempt). Writes the trimmed media plus a transcript re-timed to the edit. Set dry_run to only get the plan.',
      inputSchema: {
        input: z.string().describe('Path to the source video or audio'),
        output: z.string().optional().describe('Output path (default <input>.cut.mp4)'),
        transcript: transcriptArg,
        silences: z.boolean().optional().describe('Remove pauses (default true)'),
        fillers: z.boolean().optional().describe('Remove fillers (default true)'),
        bad_takes: z.boolean().optional().describe('Remove bad takes (default true)'),
        min_gap_sec: z.number().min(0.1).max(10).optional().describe('Shortest pause to remove (default 0.5)'),
        pad_sec: z.number().min(0).max(1).optional().describe('Breathing room kept around cuts (default 0.1)'),
        dry_run: z.boolean().optional().describe('Only return the cut plan, do not render'),
        model,
        language,
      },
    },
    async (a) => {
      try {
        const t = await transcriptFor(a.input, a.transcript, a.model, a.language)
        const plan = planCuts(t, { silences: a.silences, fillers: a.fillers, badTakes: a.bad_takes, minGapSec: a.min_gap_sec, padSec: a.pad_sec })
        const result: Json = { stats: plan.stats, kept: plan.kept, badTakes: plan.badTakes.map(({ start, end, text }) => ({ start, end, text })) }
        if (!a.dry_run) {
          const out = abs(a.output ?? siblingPath(a.input, `.cut${extname(a.input) || '.mp4'}`))
          await cutMedia(abs(a.input), out, plan.kept)
          const tOut = siblingPath(out, '.transcript.json')
          await writeFile(tOut, toJSON(editedTranscript(t, plan)))
          const cred = await writeProvenance(out, {
            source: abs(a.input),
            tools: cliTools({ model: a.transcript ? undefined : (a.model ?? 'base'), transcript: true, cuts: { silences: a.silences, fillers: a.fillers, badTakes: a.bad_takes } }),
          })
          Object.assign(result, { output: out, transcript: tOut, provenance: { sidecar: cred.sidecar, embedded: cred.embedded } })
        }
        return ok(result)
      } catch (e) {
        return fail(e)
      }
    },
  )

  server.registerTool(
    'export_subtitles',
    {
      title: 'Export subtitles',
      description: 'Export captions as SRT, WebVTT, ASS (karaoke, styled) or ChhobiCut JSON, with lines laid out like a caption style. Returns the file content and writes it when `output` is given.',
      inputSchema: {
        format: z.enum(SUBTITLE_FORMATS as unknown as [string, ...string[]]).describe('srt | vtt | ass | json'),
        transcript: transcriptArg,
        input: z.string().optional().describe('Media file to transcribe when no transcript is given'),
        output: z.string().optional().describe('Where to write the subtitle file'),
        style: z.string().optional().describe('Style id for line breaks and ASS colours (default hormozi)'),
        word_timestamps: z.boolean().optional().describe('VTT only: inline per-word timestamps'),
        ...cutFlags,
        model,
        language,
      },
      annotations: { readOnlyHint: false },
    },
    async (a) => {
      try {
        let t = await transcriptFor(a.input, a.transcript, a.model, a.language)
        if (a.cut_silences || a.cut_fillers || a.cut_bad_takes) {
          const plan = planCuts(t, { silences: !!a.cut_silences, fillers: !!a.cut_fillers, badTakes: !!a.cut_bad_takes })
          t = editedTranscript(t, plan)
        }
        const content = exportSubtitles(t, a.format as never, { style: a.style, wordTimestamps: a.word_timestamps })
        if (a.output) await writeFile(abs(a.output), content)
        return ok({ format: a.format, output: a.output ? abs(a.output) : null, content })
      } catch (e) {
        return fail(e)
      }
    },
  )

  server.registerTool(
    'find_clips',
    {
      title: 'Find viral clips',
      description: 'Score the transcript for short-form clips (hook, completeness, keywords, pace, delivery energy) and return the best moments with start/end times and reasons.',
      inputSchema: {
        transcript: transcriptArg,
        input: z.string().optional().describe('Media file (transcribed when no transcript is given; its audio adds an energy score)'),
        min_sec: z.number().min(1).optional().describe('Shortest clip (default 15)'),
        max_sec: z.number().max(600).optional().describe('Longest clip (default 60)'),
        max_clips: z.number().int().min(1).max(20).optional().describe('How many clips (default 5)'),
        model,
        language,
      },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      try {
        const t = await transcriptFor(a.input, a.transcript, a.model, a.language)
        const clips = await findClips(t, { minSec: a.min_sec, maxSec: a.max_sec, maxClips: a.max_clips, media: a.input ? abs(a.input) : undefined })
        return ok({ count: clips.length, clips })
      } catch (e) {
        return fail(e)
      }
    },
  )

  server.registerTool(
    'export_timeline',
    {
      title: 'Export an NLE timeline',
      description:
        'Export the edit as a timeline for professional editors: fcpxml (Final Cut Pro, DaVinci Resolve), xmeml (Premiere Pro XML), edl (CMX3600, any NLE) or otio (OpenTimelineIO). Cuts become clip events on the source media; chapters become markers. Returns the content and writes it when `output` is given.',
      inputSchema: {
        format: z.enum(TIMELINE_FORMATS as unknown as [string, ...string[]]).describe('fcpxml | xmeml | edl | otio'),
        input: z.string().optional().describe('Source media file (probed for size, frame rate, duration)'),
        transcript: transcriptArg,
        output: z.string().optional().describe('Where to write the timeline file'),
        fps: z.number().min(1).max(240).optional().describe('Sequence frame rate, e.g. 23.976, 25, 29.97, 30 (default: the media’s)'),
        aspect: z.enum(ASPECT_IDS as unknown as [string, ...string[]]).optional().describe('Sequence aspect (default original)'),
        chapters: z.boolean().optional().describe('Add chapter markers from the transcript (default true)'),
        ...cutFlags,
        model,
        language,
      },
    },
    async (a) => {
      try {
        const anyCut = a.cut_silences || a.cut_fillers || a.cut_bad_takes
        const t = a.transcript || anyCut ? await transcriptFor(a.input, a.transcript, a.model, a.language) : undefined
        const res = await exportTimeline({
          format: a.format as never,
          media: a.input ? abs(a.input) : undefined,
          transcript: t,
          cuts: anyCut ? { silences: !!a.cut_silences, fillers: !!a.cut_fillers, badTakes: !!a.cut_bad_takes } : null,
          fps: a.fps,
          aspect: a.aspect as never,
          chapters: a.chapters,
          name: a.input ? basename(a.input, extname(a.input)) : a.transcript ? basename(a.transcript).replace(/\.transcript\.json$|\.[^.]+$/, '') : undefined,
        })
        if (a.output) await writeFile(abs(a.output), res.content)
        return ok({ format: a.format, output: a.output ? abs(a.output) : null, clips: res.clips, durationSec: res.durationSec, content: res.content })
      } catch (e) {
        return fail(e)
      }
    },
  )

  server.registerTool(
    'export_chapters',
    {
      title: 'Export chapters',
      description: 'Split the (optionally cut) transcript into titled chapters: YouTube description timestamps, WebVTT chapters, FFmpeg metadata or JSON.',
      inputSchema: {
        format: z.enum(CHAPTER_FORMATS as unknown as [string, ...string[]]).optional().describe('youtube (default) | vtt | ffmetadata | json'),
        transcript: transcriptArg,
        input: z.string().optional().describe('Media file to transcribe when no transcript is given'),
        output: z.string().optional(),
        ...cutFlags,
        model,
        language,
      },
    },
    async (a) => {
      try {
        const t = await transcriptFor(a.input, a.transcript, a.model, a.language)
        const anyCut = a.cut_silences || a.cut_fillers || a.cut_bad_takes
        const res = exportChapters(t, (a.format ?? 'youtube') as never, anyCut ? { silences: !!a.cut_silences, fillers: !!a.cut_fillers, badTakes: !!a.cut_bad_takes } : null)
        if (a.output) await writeFile(abs(a.output), res.text)
        return ok({ format: a.format ?? 'youtube', output: a.output ? abs(a.output) : null, chapters: res.chapters, content: res.text })
      } catch (e) {
        return fail(e)
      }
    },
  )

  server.registerTool(
    'import_timeline',
    {
      title: 'Import an OTIO / EDL cut',
      description:
        'Read a cut list made in Final Cut, Resolve or Premiere (OpenTimelineIO .otio or CMX3600 .edl) and return the kept source ranges for `media`. With `output` (a video path) it also renders that cut from the media.',
      inputSchema: {
        file: z.string().describe('Path to the .otio or .edl file'),
        media: z.string().optional().describe('The source video the timeline cuts (matched by file name)'),
        fps: z.number().min(1).max(240).optional().describe('EDL frame rate (EDLs do not store one; default 30)'),
        output: z.string().optional().describe('Render the imported cut to this video file'),
      },
    },
    async (a) => {
      try {
        const plan = await importTimeline(abs(a.file), { media: a.media ? abs(a.media) : undefined, fps: a.fps })
        const result: Json = { ...plan }
        if (a.output) {
          if (!a.media) throw new Error('`media` is needed to render the imported cut')
          await cutMedia(abs(a.media), abs(a.output), plan.kept)
          const cred = await writeProvenance(abs(a.output), { source: abs(a.media), tools: [], actions: [{ action: 'c2pa.edited', description: `cut list imported from ${basename(a.file)}` }] })
          Object.assign(result, { output: abs(a.output), provenance: { sidecar: cred.sidecar, embedded: cred.embedded } })
        }
        return ok(result)
      } catch (e) {
        return fail(e)
      }
    },
  )

  server.registerTool(
    'read_provenance',
    {
      title: 'Read Content Credentials',
      description: 'Read and verify the Content Credentials of a file exported by ChhobiCut: which AI tools and models touched it, and whether the file changed since export (hash check).',
      inputSchema: {
        file: z.string().describe('Exported file (MP4 with an embedded manifest, or any file with a .c2pa.json sidecar)'),
        sidecar: z.string().optional().describe('Path to a .c2pa.json sidecar (default <file>.c2pa.json)'),
      },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      try {
        const c = await checkProvenance(abs(a.file), a.sidecar ? abs(a.sidecar) : undefined)
        return ok({ found: c.found, source: c.source, intact: c.intact ?? null, problems: c.problems, manifest: c.manifest ?? null })
      } catch (e) {
        return fail(e)
      }
    },
  )

  return server
}

/** Run the server over stdio (what MCP clients launch). Logs go to stderr; stdout is the protocol. */
export async function startStdioServer(opts: ServerOptions = {}): Promise<McpServer> {
  // stdout carries the protocol: keep library chatter (transformers.js, onnxruntime) on stderr.
  console.log = console.info = console.debug = console.error
  const server = createServer(opts)
  await server.connect(new StdioServerTransport())
  return server
}
