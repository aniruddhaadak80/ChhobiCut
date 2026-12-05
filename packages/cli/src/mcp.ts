/**
 * MCP server (stdio): lets AI agents (Claude Desktop, Cursor, Claude Code, …) caption,
 * cut and export videos fully on the local machine.
 */
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { toJSON } from '../../../src/engine/exporters'
import type { ModelSize, Transcript } from '../../../src/engine/types'
import type { WhisperRunner } from '../../../src/engine/pipeline'
import { STYLE_CATEGORIES } from '../../../src/captions/presets'
import { applyCalls, planRequest, projectFromTranscript, readProjectFile, renderEdit, toolList, writeProjectFile, zodShape } from './agent'
import { TOOLS } from '../../../src/agent/tools'
import { DEFAULT_FOOTAGE_MODEL } from '../../../src/footage/models'
import type { Project } from '../../../src/state/project'
import { analyzeFile, planMontageFiles, renderMontage, summarizeAnalysis, syncProjectFile } from './beats'
import { findClips } from './clips'
import { dubVideo, type DubModels } from './dub'
import { DUB_LANGS } from '../../../src/dub/voices'
import { TRANSITION_TYPES } from '../../../src/nle/schema'
import { cutMedia, editedTranscript, planCuts } from './cuts'
import { chaptersFor, planClean } from './publish'
import { probe } from './media'
import { brollQueries, footageContextFor, indexFootage, nodeFootageModels, readFootageIndex, type FootageModels } from './footage'
import { FOOTAGE_LIMITS } from '../../../src/footage/types'
import type { ToolContext } from '../../../src/agent/tools'
import { ASPECT_IDS, captionVideo } from './render'
import { listStyles } from './styles'
import { exportSubtitles, SUBTITLE_FORMATS } from './subtitles'
import { createNodeRunner, defaultCacheDir, loadTranscript, transcribeFile } from './transcript'
import { VERSION } from './version'
import { CHAPTER_FORMATS, TIMELINE_FORMATS } from '../../../src/interop/index'
import { checkProvenance, cliTools, exportChapters, exportTimeline, importTimeline, writeProvenance } from './interop'
import { critiqueVideo, describeVideoFrame, type NodeVisionOptions } from './vision'

export interface ServerOptions {
  /** Whisper backend factory (tests inject a fake). Runners are cached per model for the server's life. */
  runnerFactory?: (model: ModelSize) => Promise<WhisperRunner>
  /** Base directory for relative paths (default process.cwd()). */
  cwd?: string
  /** Dub model overrides (tests inject fakes). */
  dubModels?: DubModels
  /** ffmpeg / fetch overrides for the vision tools (tests). */
  vision?: Pick<NodeVisionOptions, 'runner' | 'fetchImpl'>
  /** Footage embedding model override (tests inject a fake CLIP). */
  footageModels?: FootageModels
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
  const language = z.string().max(16).optional().describe('Whisper language code, e.g. "en", "hi", "bn". Auto-detected when omitted')
  const transcriptArg = z
    .string()
    .max(4096)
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
        input: z.string().max(4096).describe('Path to the video or audio file'),
        model,
        language,
        output: z.string().max(4096).optional().describe('Where to save the transcript JSON'),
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
        query: z.string().max(4096).optional().describe('Filter by words in name, tagline, tags, font or animation, e.g. "neon" or "karaoke"'),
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
        input: z.string().max(4096).describe('Path to the source video'),
        output: z.string().max(4096).optional().describe('Output MP4 path (default <input>.captioned.mp4)'),
        transcript: transcriptArg,
        style: z.string().max(4096).optional().describe('Style id from list_styles (default hormozi)'),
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
        input: z.string().max(4096).describe('Path to the source video or audio'),
        output: z.string().max(4096).optional().describe('Output path (default <input>.cut.mp4)'),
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
        input: z.string().max(4096).optional().describe('Media file to transcribe when no transcript is given'),
        output: z.string().max(4096).optional().describe('Where to write the subtitle file'),
        style: z.string().max(4096).optional().describe('Style id for line breaks and ASS colours (default hormozi)'),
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
        input: z.string().max(4096).optional().describe('Media file (transcribed when no transcript is given; its audio adds an energy score)'),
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

  // ── Chat-agent edit tools (the same registry the web app's agent uses) ─────────────
  const projectArgs = {
    project: z.string().max(4096).optional().describe('ChhobiCut project file to edit (default <input>.chhobicut.json; created from the transcript when missing)'),
    input: z.string().max(4096).optional().describe('Source video (needed to create the project and to render)'),
    transcript: transcriptArg,
  }

  async function openProject(a: { project?: string; input?: string; transcript?: string }): Promise<{ path: string; project: Project }> {
    if (!a.project && !a.input) throw new Error('Give `project` (a .chhobicut.json file) or `input` (a video)')
    const path = abs(a.project ?? siblingPath(a.input!, '.chhobicut.json'))
    if (existsSync(path)) return { path, project: await readProjectFile(path) }
    if (!a.input) throw new Error(`${path} does not exist; pass \`input\` to create it`)
    const t = await transcriptFor(a.input, a.transcript)
    const info = await probe(abs(a.input))
    return { path, project: projectFromTranscript(t, info, basename(a.input)) }
  }

  server.registerTool(
    'edit_tools',
    {
      title: 'List edit tools',
      description:
        'List the typed edit tools (the same ones the ChhobiCut in-app chat agent uses), grouped by role: editor, captioner, sound, colorist. Each is also exposed as an `edit_<name>` tool.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => ok({ tools: toolList() }),
  )

  const FOOTAGE_TOOLS = new Set(['find_footage', 'auto_broll'])
  const footageArg = z.string().max(4096).describe('Footage index from `index_footage` (.footage.json): the local library to search')
  let footageModels: FootageModels | null = opts.footageModels ?? null
  const modelsFor = (model: string): FootageModels => {
    if (!footageModels || footageModels.model !== model) footageModels = opts.footageModels ?? nodeFootageModels(defaultCacheDir(), model)
    return footageModels
  }

  /** Load the index and embed what the call will search for (its query, or every transcript sentence). */
  async function footageCtx(tool: string, a: Record<string, unknown>, project: Project): Promise<ToolContext> {
    if (!FOOTAGE_TOOLS.has(tool)) return {}
    if (typeof a.footage_index !== 'string') throw new Error('Give `footage_index`: build one with index_footage')
    const index = await readFootageIndex(abs(a.footage_index))
    const texts = tool === 'find_footage' ? [String(a.query ?? '')] : brollQueries(project)
    return { footage: await footageContextFor(index, texts, modelsFor(index.model)) }
  }

  server.registerTool(
    'index_footage',
    {
      title: 'Index a footage library',
      description:
        'Build a semantic index of local video/image files with on-device CLIP (frames every few seconds, nothing uploaded). Re-running reuses unchanged files. The index is what edit_find_footage and edit_auto_broll search.',
      inputSchema: {
        files: z.array(z.string().max(4096)).min(1).max(FOOTAGE_LIMITS.maxClips).describe('Video or image files of the library'),
        output: z.string().max(4096).describe('Where to write the index (.footage.json)'),
        interval_sec: z.number().min(0.5).max(60).optional().describe('Seconds between sampled frames (default 2)'),
        max_frames: z.number().int().min(1).max(FOOTAGE_LIMITS.maxFramesPerClip).optional().describe('Most frames per clip (default 60)'),
      },
    },
    async (a) => {
      try {
        const res = await indexFootage({ files: a.files.map(abs), output: abs(a.output), interval: a.interval_sec, maxFramesPerClip: a.max_frames, models: modelsFor(opts.footageModels?.model ?? DEFAULT_FOOTAGE_MODEL) })
        return ok({ ...res })
      } catch (e) {
        return fail(e)
      }
    },
  )

  for (const tool of TOOLS) {
    server.registerTool(
      `edit_${tool.name}`,
      {
        title: tool.name.replace(/_/g, ' '),
        description: `[${tool.role}] ${tool.description} Edits a ChhobiCut project file (non-destructive: the source video is never touched). Use dry_run to preview the before/after.`,
        inputSchema: {
          ...projectArgs,
          ...zodShape(tool.parameters),
          ...(FOOTAGE_TOOLS.has(tool.name) ? { footage_index: footageArg } : {}),
          dry_run: z.boolean().optional().describe('Only report the before/after, do not save'),
        },
      },
      async (a: Record<string, unknown>) => {
        try {
          const { path, project } = await openProject(a as { project?: string; input?: string; transcript?: string })
          const args = Object.fromEntries(Object.keys(tool.parameters.properties).filter((k) => a[k] !== undefined).map((k) => [k, a[k]]))
          const res = applyCalls(project, [{ tool: tool.name, args: args as never }], await footageCtx(tool.name, a, project))
          if (res.errors.length) throw new Error(res.errors.join('; '))
          if (!a.dry_run) await writeProjectFile(path, res.project)
          return ok({ project: a.dry_run ? null : path, ...res.steps[0] })
        } catch (e) {
          return fail(e)
        }
      },
    )
  }

  server.registerTool(
    'clean_media',
    {
      title: 'Smart cleanup (fillers, pauses, retakes)',
      description:
        'Plan or render a smart cleanup: filler words (English, Bengali, Hindi, Hinglish: um, uh, matlab, mane, actually…), pauses longer than min_pause_sec, abandoned retakes (keeps the last take) and stutters. Every cut has an id; run with dry_run first, then pass ids to `skip` to keep those parts. Writes the trimmed media plus a re-timed transcript.',
      inputSchema: {
        input: z.string().max(4096).describe('Path to the source video or audio'),
        output: z.string().max(4096).optional().describe('Output path (default <input>.clean.mp4)'),
        transcript: transcriptArg,
        fillers: z.boolean().optional().describe('Cut fillers (default true)'),
        pauses: z.boolean().optional().describe('Cut long pauses (default true)'),
        retakes: z.boolean().optional().describe('Cut abandoned attempts (default true)'),
        repeats: z.boolean().optional().describe('Cut stutters and doubled words (default true)'),
        min_pause_sec: z.number().min(0.15).max(5).optional().describe('Shortest pause to cut (default 0.6)'),
        pad_sec: z.number().min(0).max(1).optional().describe('Breathing room kept around pause cuts (default 0.12)'),
        extra_fillers: z.array(z.string().max(40)).max(50).optional().describe('More words to treat as fillers'),
        skip: z.array(z.string().max(40)).max(2000).optional().describe('Cut ids from a dry run to keep in the edit'),
        dry_run: z.boolean().optional().describe('Only return the plan, do not render'),
        model,
        language,
      },
    },
    async (a) => {
      try {
        const t = await transcriptFor(a.input, a.transcript, a.model, a.language)
        const plan = planClean(t, {
          fillers: a.fillers,
          pauses: a.pauses,
          retakes: a.retakes,
          repeats: a.repeats,
          minPauseSec: a.min_pause_sec,
          padSec: a.pad_sec,
          extraFillers: a.extra_fillers,
          skip: a.skip,
        })
        const result: Json = { stats: plan.stats, cuts: plan.cuts, kept: plan.kept }
        if (!a.dry_run) {
          const out = abs(a.output ?? siblingPath(a.input, `.clean${extname(a.input) || '.mp4'}`))
          await cutMedia(abs(a.input), out, plan.kept)
          const tOut = siblingPath(out, '.transcript.json')
          await writeFile(tOut, toJSON(editedTranscript(t, plan)))
          Object.assign(result, { output: out, transcript: tOut })
        }
        return ok(result)
      } catch (e) {
        return fail(e)
      }
    },
  )

  server.registerTool(
    'chapters',
    {
      title: 'Chapters + YouTube description',
      description:
        'Split a video into topic chapters (first at 0:00, YouTube rules checked) and build a YouTube kit: title ideas, a description with chapter timestamps, tags (<= 500 chars) and 3 hashtags. Pass the transcript of the final edit (e.g. from clean_media) so timestamps match. An optional local Ollama model names the chapters.',
      inputSchema: {
        input: z.string().max(4096).optional().describe('Path to the video or audio (transcribed when no transcript is given)'),
        transcript: transcriptArg,
        min_chapter_sec: z.number().min(10).max(600).optional().describe('Shortest chapter (default 30)'),
        max_chapters: z.number().int().min(1).max(50).optional().describe('Most chapters (default 12)'),
        tags: z.array(z.string().max(100)).max(50).optional().describe('Tags to always include first'),
        ollama_model: z.string().max(200).optional().describe('Local Ollama model to name chapters, e.g. "qwen2.5:3b"'),
        ollama_url: z.string().max(200).optional().describe('Ollama URL, localhost only (default http://localhost:11434)'),
        model,
        language,
      },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      try {
        const t = await transcriptFor(a.input, a.transcript, a.model, a.language)
        const res = await chaptersFor(t, {
          minChapterSec: a.min_chapter_sec,
          maxChapters: a.max_chapters,
          extraTags: a.tags,
          ollama: a.ollama_model ? { url: a.ollama_url ?? 'http://localhost:11434', model: a.ollama_model } : null,
        })
        return ok({ ...res })
      } catch (e) {
        return fail(e)
      }
    },
  )

  server.registerTool(
    'plan_edit',
    {
      title: 'Plan an edit from a request',
      description:
        'Turn a plain-language request ("cut the silences, add lofi music, make it a 30 s vertical short") into edit tool calls with the built-in rule planner (works in English, Bengali, Hindi). Returns each step with its before/after. Set apply to save them to the project.',
      inputSchema: { request: z.string().max(2000).describe('What the user wants'), ...projectArgs, apply: z.boolean().optional().describe('Save the planned edits to the project file') },
    },
    async (a) => {
      try {
        const calls = planRequest(a.request)
        const { path, project } = await openProject(a)
        const res = applyCalls(project, calls)
        if (a.apply && res.steps.length) await writeProjectFile(path, res.project)
        return ok({ project: a.apply ? path : null, calls: calls.map(({ tool, args, reason }) => ({ tool, args, reason })), steps: res.steps, errors: res.errors })
      } catch (e) {
        return fail(e)
      }
    },
  )

  const visionArgs = {
    input: z.string().describe('Source video'),
    project: z.string().optional().describe('ChhobiCut project file: review the edit (cuts, captions, brand) instead of the raw video'),
    ollama_url: z.string().optional().describe('Local Ollama URL for the vision model (localhost/LAN only, default http://localhost:11434)'),
    vision_model: z.string().optional().describe('Ollama vision model (auto-detected: moondream, llava, qwen2.5vl, gemma3…)'),
  }
  const visionOpts = (a: { ollama_url?: string; vision_model?: string }): NodeVisionOptions => ({ ollamaUrl: a.ollama_url, ollamaModel: a.vision_model, ...opts.vision })

  server.registerTool(
    'critique',
    {
      title: 'Vision critic',
      description:
        'Watch sampled frames of a video or an edited project on this machine and flag black frames, jump cuts, captions covering faces, low caption contrast, shaky shots and off-brand colours, each with a timestamp and a suggested `edit_*` fix. Set apply (with project) to save the fixes.',
      inputSchema: {
        ...visionArgs,
        samples: z.number().int().min(4).max(60).optional().describe('Frames to sample evenly (default 16)'),
        vlm: z.boolean().optional().describe('Also ask the local vision-language model for notes'),
        apply: z.boolean().optional().describe('Save the suggested fixes to the project file'),
      },
      annotations: { readOnlyHint: false },
    },
    async (a) => {
      try {
        const projectPath = a.project ? abs(a.project) : null
        const project = projectPath ? await readProjectFile(projectPath) : null
        const res = await critiqueVideo(abs(a.input), project, { samples: a.samples, vlm: a.vlm }, visionOpts(a))
        let saved: string | null = null
        if (a.apply) {
          if (!projectPath) throw new Error('apply needs `project`')
          const applied = applyCalls(res.project, res.fixes.map((f) => ({ tool: f.tool, args: f.args })))
          await writeProjectFile(projectPath, applied.project)
          saved = projectPath
        }
        return ok({ issues: res.issues as unknown as Json[], fixes: res.fixes as unknown as Json[], sampled: res.sampled, faces_checked: res.facesChecked, vlm: res.vlm, saved })
      } catch (e) {
        return fail(e)
      }
    },
  )

  server.registerTool(
    'describe_frame',
    {
      title: 'Describe a frame',
      description: 'Describe what is on screen at one moment (seconds of the edit when `project` is given) with a local Ollama vision model. The frame never leaves this machine.',
      inputSchema: {
        ...visionArgs,
        time_sec: z.number().min(0).max(86400).describe('Moment to look at, seconds'),
        detail: z.enum(['short', 'detailed']).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      try {
        const project = a.project ? await readProjectFile(abs(a.project)) : null
        return ok({ ...(await describeVideoFrame(abs(a.input), project, { time_sec: a.time_sec, detail: a.detail }, visionOpts(a))) })
      } catch (e) {
        return fail(e)
      }
    },
  )

  server.registerTool(
    'render_project',
    {
      title: 'Render an edited project',
      description: 'Render a ChhobiCut project file (cuts, caption style, emphasis, framing) to an MP4 with burned-in animated captions.',
      inputSchema: {
        project: z.string().max(4096).describe('ChhobiCut project file'),
        input: z.string().max(4096).describe('Source video the project was made from'),
        output: z.string().max(4096).optional().describe('Output MP4 (default <input>.edited.mp4)'),
        resolution: z.number().int().min(144).max(2160).optional().describe('Shorter output side in px (default source, max 1080)'),
      },
    },
    async (a) => {
      try {
        const project = await readProjectFile(abs(a.project))
        const edit = renderEdit(project)
        const res = await captionVideo({
          input: abs(a.input),
          output: abs(a.output ?? siblingPath(a.input, '.edited.mp4')),
          transcript: { language: project.language ?? 'en', words: project.words, durationSec: project.media?.duration ?? 0 },
          style: project.styleId,
          aspect: project.reframe.aspect,
          fit: project.reframe.fit,
          resolution: a.resolution,
          brand: project.brand,
          edit,
        })
        return ok({ ...res })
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
        input: z.string().max(4096).optional().describe('Source media file (probed for size, frame rate, duration)'),
        transcript: transcriptArg,
        output: z.string().max(4096).optional().describe('Where to write the timeline file'),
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
    'beat_sync',
    {
      title: 'Beat sync and highlight montage',
      description:
        'Detect the tempo, beats and bars of a music (or any media) file on-device. Optionally snap a ChhobiCut project (.chhobicut.json) to the beat: cut points, transitions, text pops and beat markers. Optionally cut an energy-based highlight montage of video files to the music (planned, and rendered to MP4 unless dry_run).',
      inputSchema: {
        music: z.string().max(4096).describe('Path to the music track (audio or video)'),
        project: z.string().max(4096).optional().describe('ChhobiCut project file to beat-sync (its active sequence)'),
        project_output: z.string().max(4096).optional().describe('Where to write the synced project (default <project>.beat.chhobicut.json)'),
        grid: z.enum(['beats', 'downbeats']).optional().describe('Snap to every beat (default) or only to bar starts'),
        offset_sec: z.number().min(-3600).max(3600).optional().describe('Where music time 0 sits on the sequence (default 0)'),
        max_shift_sec: z.number().min(0.01).max(10).optional().describe('Farthest a cut may move (default half a beat)'),
        markers: z.boolean().optional().describe('Add beat markers (default true)'),
        snap_cuts: z.boolean().optional().describe('Move cuts and clip starts onto beats (default true)'),
        transitions: z.enum(['retime', ...TRANSITION_TYPES] as [string, ...string[]]).optional().describe('retime existing transitions to the beat, or add this transition on every cut'),
        transition_beats: z.number().min(0.25).max(16).optional().describe('Transition length in beats (default 1)'),
        pulse: z.boolean().optional().describe('Scale pops on text clips on every beat'),
        montage_sources: z.array(z.string().max(4096)).max(50).optional().describe('Video files to cut a highlight montage from'),
        length_sec: z.number().min(1).max(600).optional().describe('Montage length (default 30)'),
        beats_per_shot: z.number().int().min(1).max(16).optional().describe('Beats per montage shot (default 4)'),
        order: z.enum(['chronological', 'energy']).optional(),
        output: z.string().max(4096).optional().describe('Montage MP4 path (default <music>.montage.mp4)'),
        width: z.number().int().min(16).max(3840).optional(),
        height: z.number().int().min(16).max(3840).optional(),
        dry_run: z.boolean().optional().describe('Plan the montage only, do not render'),
        full: z.boolean().optional().describe('Return every beat time (default: the first 64)'),
      },
    },
    async (a) => {
      try {
        const analysis = await analyzeFile(abs(a.music))
        const result: Json = { music: abs(a.music), ...summarizeAnalysis(analysis, a.full) }
        if (a.project) {
          const out = abs(a.project_output ?? siblingPath(a.project.replace(/\.chhobicut\.json$/i, '.json'), '.beat.chhobicut.json'))
          result.project = await syncProjectFile(abs(a.project), out, analysis, {
            grid: a.grid,
            offset: a.offset_sec,
            maxShift: a.max_shift_sec,
            markers: a.markers,
            snapCuts: a.snap_cuts,
            transitions: !a.transitions ? false : a.transitions === 'retime' ? 'retime' : { add: a.transitions as never },
            transitionBeats: a.transition_beats,
            pulse: a.pulse,
          })
        }
        if (a.montage_sources?.length) {
          const plan = await planMontageFiles(analysis, { sources: a.montage_sources.map(abs), targetDuration: a.length_sec, beatsPerShot: a.beats_per_shot, order: a.order })
          result.montage = plan
          if (!a.dry_run) {
            const out = abs(a.output ?? siblingPath(a.music, '.montage.mp4'))
            await renderMontage(plan, abs(a.music), out, { width: a.width, height: a.height })
            result.output = out
          }
        }
        return ok(result)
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
        input: z.string().max(4096).optional().describe('Media file to transcribe when no transcript is given'),
        output: z.string().max(4096).optional(),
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
      title: 'Import an OTIO / EDL / FCPXML / Premiere XML cut',
      description:
        'Read a cut list made in Final Cut, Resolve or Premiere (OpenTimelineIO .otio, CMX3600 .edl, FCPXML .fcpxml or Premiere .xml; XML is read without DTDs or entities) and return the kept source ranges for `media`. With `output` (a video path) it also renders that cut from the media.',
      inputSchema: {
        file: z.string().max(4096).describe('Path to the .otio, .edl, .fcpxml or Premiere .xml file'),
        media: z.string().max(4096).optional().describe('The source video the timeline cuts (matched by file name)'),
        fps: z.number().min(1).max(240).optional().describe('EDL frame rate (EDLs do not store one; default 30)'),
        output: z.string().max(4096).optional().describe('Render the imported cut to this video file'),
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
    'dub',
    {
      title: 'Dub or voice-over a video',
      description:
        'Translate the speech and re-voice it with an on-device TTS voice (MMS-TTS), each line fitted to the original timing, the original audio ducked underneath. Same language in and out = AI voiceover. Requires consent=true (the user owns the content or has permission and will label it AI-dubbed); MMS voices also need accept_license=true (CC-BY-NC-4.0). Writes the dubbed video plus an .srt of the dubbed lines.',
      inputSchema: {
        input: z.string().max(4096).describe('Path to the source video or audio'),
        target: z.enum(DUB_LANGS as unknown as [string, ...string[]]).describe('Language to dub into'),
        output: z.string().max(4096).optional().describe('Output path (default <input>.<target>.dub.mp4; .wav writes audio only)'),
        transcript: transcriptArg,
        voice: z.string().max(4096).optional().describe('Voice model id (default: first voice for the language)'),
        duck: z.number().min(0).max(1).optional().describe('Original audio level under the dub (default 0.15)'),
        max_rate: z.number().min(1).max(2).optional().describe('Fastest speed-up used to fit a line (default 1.35)'),
        ollama_model: z.string().max(4096).optional().describe('Translate with this local Ollama model instead of Opus-MT/NLLB'),
        ollama_url: z.string().max(4096).optional().describe('Ollama URL, localhost only (default http://localhost:11434)'),
        consent: z.boolean().describe('Must be true: the user confirmed they own the content (or have permission) and will disclose the AI voice'),
        accept_license: z.boolean().optional().describe('Must be true for MMS-TTS voices: the user accepted CC-BY-NC-4.0 (non-commercial)'),
        model,
        language,
      },
    },
    async (a) => {
      try {
        if (a.consent !== true) throw new Error('Dubbing needs consent=true: ask the user to confirm they own the content and will label it AI-dubbed')
        const t = await transcriptFor(a.input, a.transcript, a.model, a.language)
        const out = abs(a.output ?? siblingPath(a.input, `.${a.target}.dub${extname(a.input) || '.mp4'}`))
        const res = await dubVideo({
          input: abs(a.input),
          output: out,
          transcript: t,
          target: a.target,
          voice: a.voice,
          consent: { rights: true, disclose: true, nonCommercial: a.accept_license === true },
          duck: a.duck,
          maxRate: a.max_rate,
          ollama: a.ollama_model ? { url: a.ollama_url ?? 'http://localhost:11434', model: a.ollama_model } : null,
          models: opts.dubModels,
        })
        return ok({ ...res })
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
        file: z.string().max(4096).describe('Exported file (MP4 with an embedded manifest, or any file with a .c2pa.json sidecar)'),
        sidecar: z.string().max(4096).optional().describe('Path to a .c2pa.json sidecar (default <file>.c2pa.json)'),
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
