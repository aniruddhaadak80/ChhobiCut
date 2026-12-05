/**
 * The typed tool registry the chat agent edits with.
 *
 * Every tool is a pure `Project → Project` transform built on the engine functions the panels
 * already use (silence detection, filler marking, bad-take detection, clip scoring, emphasis,
 * reframe, music bed…). Pure + DOM-free means one registry serves three callers:
 *
 *   - the in-app agent (proposals in the Needs-review queue, see ./proposals.ts),
 *   - the MCP server in packages/cli (Claude Code, Codex, Gemini CLI edit a project file),
 *   - unit tests.
 *
 * Tools never apply themselves: callers run `apply` on a copy and decide what to keep.
 */
import { buildCutList, invertRanges, mergeRanges } from '../engine/cutlist'
import { detectSilences } from '../engine/silence'
import type { TimeRange, Transcript } from '../engine/types'
import { findBadTakes } from '../textedit/badtakes'
import { applyCleanup, CLEANUP_DEFAULTS, CLEANUP_LIMITS, planCleanup, summarizeCleanup } from '../cleanup/plan'
import { CHAPTER_LIMITS, detectChapters, toEditedChapters } from '../cleanup/chapters'
import { sourceToEditedTime } from '../engine/cutlist'
import { captionWords, keptDuration, keptRanges, removedRanges, type EditorWord } from '../timeline/edit'
import { findClips } from '../ai/clips'
import { applyEmojiMeta, applyEmphasisMeta, pickEmoji, pickEmphasis } from '../ai/emphasis'
import type { EnergyTrack } from '../ai/energy'
import { fxOf } from '../ai/fx'
import { isSpaced } from '../ai/translate'
import { audioOf, type BedId } from '../audio/settings'
import { getPreset, PRESETS, searchStyles } from '../captions/presets'
import { DEFAULT_BRAND } from '../captions/types'
import { censorOf, CENSOR_MODES, type CensorMode } from '../censor'
import { DEFAULT_REFRAME, type AspectId } from '../render/frame'
import type { Project } from '../state/project'
import { validateArgs, type Args, type ObjectSchema } from './schema'
import { applyAutoBroll, planAutoBroll } from '../footage/autobroll'
import { frameCount, searchFootage } from '../footage/search'
import { FOOTAGE_LIMITS, type FootageContext } from '../footage/types'

/** Specialist that owns a tool. The Director plans; the others execute their own tools. */
export type Role = 'editor' | 'captioner' | 'sound' | 'colorist'

function needFootage(ctx: ToolContext): FootageContext {
  const f = ctx.footage
  if (!f || !f.index.clips.length || !frameCount(f.index)) throw new Error('No footage library is indexed yet. Index your clips in the Footage search panel (or pass footage_index).')
  return f
}
export const ROLES: readonly Role[] = ['editor', 'captioner', 'sound', 'colorist']

/** Optional live signals the browser has and Node may not. */
export interface ToolContext {
  /** Mono 16 kHz samples of the media (energy-based silence detection). */
  samples?: Float32Array | null
  energy?: EnergyTrack | null
  /** Indexed local footage library + prepared query embeddings (src/footage). */
  footage?: FootageContext | null
}

export interface ToolResult {
  project: Project
  /** Short English note for logs / MCP clients. The UI renders its own localized label. */
  note: string
}

export interface AgentTool {
  name: string
  role: Role
  /** One-line purpose shown to models (keep it concrete: what changes, in which units). */
  description: string
  parameters: ObjectSchema
  /** Top-level project fields this tool may change (used to revert one proposal later). */
  touches: readonly (keyof Project)[]
  /** Order inside a plan: cleanup cuts (10) before trimming (20) before look and sound (30+). */
  phase: number
  apply(p: Project, args: Args, ctx: ToolContext): ToolResult
}

const obj = (properties: ObjectSchema['properties'], required: string[] = []): ObjectSchema => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})

const live = (p: Project): EditorWord[] => p.words.filter((w) => !w.cut)

function needWords(p: Project): void {
  if (!p.words.length) throw new Error('This project has no transcript yet. Generate captions first.')
}

/** Edited length in seconds (after every cut). */
export function editedDuration(p: Project): number {
  const d = p.media?.duration ?? p.words.at(-1)?.end ?? 0
  return keptDuration(keptRanges(removedRanges(p.words, p.autoCuts), d))
}

/** Energy silences are trusted only between words or in a word's tail, never across a word start. */
function quietInsideWords(silences: TimeRange[], t: Transcript): TimeRange[] {
  return silences.filter((r) => !t.words.some((w) => w.start > r.start + 0.02 && w.start < r.end - 0.02))
}

/**
 * Automatic cuts from `p.cutSettings`, the same rules as the Cuts panel (word-gap silences plus
 * energy silences inside stretched words when audio samples are available).
 */
export function autoCutsFor(p: Project, ctx: ToolContext = {}): TimeRange[] {
  const duration = p.media?.duration ?? p.words.at(-1)?.end ?? 0
  const s = p.cutSettings
  const transcript: Transcript = { language: p.language ?? 'en', words: live(p), durationSec: duration }
  const gaps = detectSilences(transcript, { minGapSec: s.minGapSec, padSec: s.padSec })
  const energy = ctx.samples?.length ? quietInsideWords(detectSilences(ctx.samples, { minGapSec: s.minGapSec, padSec: s.padSec }), transcript) : []
  const kept = buildCutList(transcript, {
    removeSilences: s.silences,
    removeFillers: s.fillers,
    minGapSec: s.minGapSec,
    padSec: s.padSec,
    silences: mergeRanges([...gaps, ...energy]),
  })
  return invertRanges(kept, duration)
}

const fmt = (sec: number) => `${Math.round(sec * 10) / 10}s`

function withCuts(p: Project, cutSettings: Project['cutSettings'], ctx: ToolContext, label: string): ToolResult {
  needWords(p)
  const before = editedDuration(p)
  const next = { ...p, cutSettings }
  next.autoCuts = autoCutsFor(next, ctx)
  return { project: next, note: `${label}: ${fmt(before)} → ${fmt(editedDuration(next))}` }
}

const ASPECTS: readonly AspectId[] = ['9:16', '1:1', '4:5', '16:9', 'original']
const BEDS: readonly BedId[] = ['lofi', 'upbeat', 'ambient']
const HEX = '^#[0-9a-fA-F]{6}$'

/** Resolve a style id, name or search words ("neon", "karaoke bold") to a preset id. */
export function resolveStyleId(query: string): string | null {
  const q = query.trim().toLowerCase()
  const exact = PRESETS.find((s) => s.id === q || s.name.toLowerCase() === q)
  if (exact) return exact.id
  return searchStyles(PRESETS, q)[0]?.id ?? searchStyles(PRESETS, q.split(/\s+/)[0] ?? '')[0]?.id ?? null
}

export const TOOLS: readonly AgentTool[] = [
  // ── Editor: what stays in the cut ───────────────────────────────────────
  {
    name: 'cut_silences',
    role: 'editor',
    phase: 10,
    description: 'Remove pauses between words. Shorter min_gap_sec cuts more aggressively.',
    parameters: obj({
      min_gap_sec: { type: 'number', description: 'Shortest pause to remove, seconds', minimum: 0.15, maximum: 5, default: 0.5 },
      pad_sec: { type: 'number', description: 'Breathing room kept around each cut, seconds', minimum: 0, maximum: 1, default: 0.1 },
    }),
    touches: ['cutSettings', 'autoCuts'],
    apply: (p, a, ctx) =>
      withCuts(p, { ...p.cutSettings, silences: true, minGapSec: a.min_gap_sec as number, padSec: a.pad_sec as number }, ctx, 'Silences cut'),
  },
  {
    name: 'remove_fillers',
    role: 'editor',
    phase: 10,
    description: 'Remove filler words (um, uh, "you know", Hindi/Bengali fillers…).',
    parameters: obj({}),
    touches: ['cutSettings', 'autoCuts'],
    apply: (p, _a, ctx) => withCuts(p, { ...p.cutSettings, fillers: true }, ctx, 'Fillers removed'),
  },
  {
    name: 'remove_bad_takes',
    role: 'editor',
    phase: 11,
    description: 'Cut abandoned sentence attempts and keep only the last take.',
    parameters: obj({}),
    touches: ['words', 'autoCuts'],
    apply: (p, _a, ctx) => {
      needWords(p)
      const takes = findBadTakes(p.words, { isGone: (i) => !!p.words[i].cut })
      const idx = new Set(takes.flatMap((t) => t.indices))
      const next = { ...p, words: p.words.map((w, i) => (idx.has(i) ? { ...w, cut: true } : w)) }
      next.autoCuts = autoCutsFor(next, ctx)
      return { project: next, note: `${takes.length} bad take(s) removed` }
    },
  },
  {
    name: 'smart_cleanup',
    role: 'editor',
    phase: 12,
    description:
      'One-pass cleanup: cut filler words (en/bn/hi/Hinglish: um, uh, matlab, mane, actually…), pauses longer than min_pause_sec (keeping pad_sec of breathing room), abandoned retakes (keeps the last take) and stutters. Turn any kind off with its flag.',
    parameters: obj({
      fillers: { type: 'boolean', description: 'Cut filler words', default: true },
      pauses: { type: 'boolean', description: 'Cut long pauses', default: true },
      retakes: { type: 'boolean', description: 'Cut abandoned attempts, keep the last take', default: true },
      repeats: { type: 'boolean', description: 'Cut stutters and doubled words', default: true },
      min_pause_sec: { type: 'number', description: 'Shortest pause to cut, seconds', minimum: CLEANUP_LIMITS.minPauseSec.min, maximum: CLEANUP_LIMITS.minPauseSec.max, default: CLEANUP_DEFAULTS.minPauseSec },
      pad_sec: { type: 'number', description: 'Breathing room kept around each pause cut, seconds', minimum: CLEANUP_LIMITS.padSec.min, maximum: CLEANUP_LIMITS.padSec.max, default: CLEANUP_DEFAULTS.padSec },
    }),
    touches: ['words', 'autoCuts'],
    apply: (p, a) => {
      needWords(p)
      const before = editedDuration(p)
      const duration = p.media?.duration ?? p.words.at(-1)?.end ?? 0
      const cuts = planCleanup(p.words, p.autoCuts, duration, {
        fillers: a.fillers as boolean,
        pauses: a.pauses as boolean,
        retakes: a.retakes as boolean,
        repeats: a.repeats as boolean,
        minPauseSec: a.min_pause_sec as number,
        padSec: a.pad_sec as number,
        language: p.language ?? undefined,
      })
      const next = applyCleanup(p, cuts)
      const c = summarizeCleanup(cuts).counts
      return {
        project: next,
        note: `Cleanup: ${c.filler} fillers, ${c.pause} pauses, ${c.retake} retakes, ${c.repeat} repeats · ${fmt(before)} → ${fmt(editedDuration(next))}`,
      }
    },
  },
  {
    name: 'auto_chapters',
    role: 'editor',
    phase: 40,
    description:
      'Split the edited video into topic chapters (first at 0:00, each at least min_chapter_sec, YouTube-ready). Run after cuts so timestamps match the final edit.',
    parameters: obj({
      min_chapter_sec: { type: 'number', description: 'Shortest chapter, seconds (YouTube needs 10+)', minimum: CHAPTER_LIMITS.minChapterSec.min, maximum: CHAPTER_LIMITS.minChapterSec.max, default: 30 },
      max_chapters: { type: 'number', integer: true, description: 'Most chapters', minimum: CHAPTER_LIMITS.maxChapters.min, maximum: CHAPTER_LIMITS.maxChapters.max, default: 12 },
    }),
    touches: ['chapters'],
    apply: (p, a) => {
      needWords(p)
      const duration = p.media?.duration ?? p.words.at(-1)?.end ?? 0
      const removed = removedRanges(p.words, p.autoCuts)
      const kept = keptRanges(removed, duration)
      const words = captionWords(p.words, removed)
      const spaced = isSpaced(p.language ?? 'en')
      const chapters = detectChapters(words, { minChapterSec: a.min_chapter_sec as number, maxChapters: a.max_chapters as number, spaced, durationSec: duration })
      const edited = toEditedChapters(chapters, words, (t) => sourceToEditedTime(t, kept), keptDuration(kept))
      return { project: { ...p, chapters: edited }, note: `${edited.length} chapter(s): ${edited.map((c) => c.title).join(' · ')}` }
    },
  },
  {
    name: 'trim_to_length',
    role: 'editor',
    phase: 20,
    description: 'Keep only the strongest continuous moment of about the given length (best hook, complete thought).',
    parameters: obj({ seconds: { type: 'number', description: 'Target length in seconds', minimum: 5, maximum: 600, default: 30 } }, ['seconds']),
    touches: ['autoCuts'],
    apply: (p, a, ctx) => {
      needWords(p)
      const target = a.seconds as number
      const duration = p.media?.duration ?? p.words.at(-1)?.end ?? 0
      if (editedDuration(p) <= target + 0.5) return { project: p, note: `Already ${fmt(editedDuration(p))} or shorter` }
      const clips = findClips(live(p), {
        minSec: Math.max(3, Math.min(target * 0.6, target - 2)),
        maxSec: target,
        maxClips: 1,
        duration,
        energy: ctx.energy ?? null,
        spaced: isSpaced(p.language),
      })
      const best = clips[0]
      if (!best) throw new Error(`Could not find a complete ${Math.round(target)} s moment in this transcript`)
      const outside: TimeRange[] = []
      if (best.start > 0.01) outside.push({ start: 0, end: best.start })
      if (best.end < duration - 0.01) outside.push({ start: best.end, end: duration })
      const next = { ...p, autoCuts: mergeRanges([...p.autoCuts, ...outside]) }
      return { project: next, note: `Trimmed to ${fmt(best.start)}–${fmt(best.end)} (score ${best.score})` }
    },
  },
  {
    name: 'cut_range',
    role: 'editor',
    phase: 12,
    description: 'Remove one stretch of the source video (e.g. black frames the critic found), in source seconds.',
    parameters: obj(
      {
        start_sec: { type: 'number', description: 'Start of the stretch to remove, source seconds', minimum: 0, maximum: 86400 },
        end_sec: { type: 'number', description: 'End of the stretch to remove, source seconds', minimum: 0, maximum: 86400 },
      },
      ['start_sec', 'end_sec'],
    ),
    touches: ['autoCuts', 'words'],
    apply: (p, a) => {
      const start = a.start_sec as number
      const end = Math.min(a.end_sec as number, p.media?.duration ?? Infinity)
      if (!(end - start >= 0.04)) throw new Error('end_sec must be after start_sec')
      const before = editedDuration(p)
      const words = p.words.map((w) => (w.start >= start - 0.01 && w.end <= end + 0.01 ? { ...w, cut: true } : w))
      const next = { ...p, words, autoCuts: mergeRanges([...p.autoCuts, { start, end }]) }
      return { project: next, note: `Removed ${fmt(start)}–${fmt(end)}: ${fmt(before)} → ${fmt(editedDuration(next))}` }
    },
  },
  {
    name: 'restore_all_cuts',
    role: 'editor',
    phase: 5,
    description: 'Undo every cut and bring back the full recording.',
    parameters: obj({}),
    touches: ['words', 'autoCuts', 'cutSettings'],
    apply: (p) => ({
      project: { ...p, autoCuts: [], cutSettings: { ...p.cutSettings, silences: false, fillers: false }, words: p.words.map((w) => (w.cut ? { ...w, cut: false } : w)) },
      note: 'All cuts restored',
    }),
  },
  // ── Captioner: words on screen ──────────────────────────────────────────
  {
    name: 'set_caption_style',
    role: 'captioner',
    phase: 30,
    description: `Pick the animated caption style by id or by words like "neon", "karaoke", "minimal", "bold". Ids: ${PRESETS.slice(0, 24)
      .map((s) => s.id)
      .join(', ')}…`,
    parameters: obj({ style: { type: 'string', description: 'Style id or search words', maxLength: 60 } }, ['style']),
    touches: ['styleId'],
    apply: (p, a) => {
      const id = resolveStyleId(a.style as string)
      if (!id) throw new Error(`No caption style matches "${a.style}"`)
      return { project: { ...p, styleId: id }, note: `Caption style → ${getPreset(id).name}` }
    },
  },
  {
    name: 'emphasize_keywords',
    role: 'captioner',
    phase: 31,
    description: 'Highlight the most important words (numbers, power words, stressed words).',
    parameters: obj({ density: { type: 'number', description: 'Share of words to highlight', minimum: 0.04, maximum: 0.3, default: 0.12 } }),
    touches: ['meta'],
    apply: (p, a, ctx) => {
      needWords(p)
      const words = live(p)
      const picked = pickEmphasis(words, { density: a.density as number, energy: ctx.energy ?? null })
      return { project: { ...p, meta: applyEmphasisMeta(p.meta, words, picked) }, note: `${picked.size} words highlighted` }
    },
  },
  {
    name: 'add_emoji',
    role: 'captioner',
    phase: 32,
    description: 'Pop at most one fitting emoji per sentence above the caption.',
    parameters: obj({}),
    touches: ['meta'],
    apply: (p, _a, ctx) => {
      needWords(p)
      const words = live(p)
      const picked = pickEmoji(words, { energy: ctx.energy ?? null })
      return { project: { ...p, meta: applyEmojiMeta(p.meta, words, picked) }, note: `${picked.size} emoji added` }
    },
  },
  {
    name: 'caption_position',
    role: 'captioner',
    phase: 33,
    description: 'Move captions to the top, middle or bottom of the frame.',
    parameters: obj({ position: { type: 'string', description: 'Where captions sit', enum: ['top', 'middle', 'bottom'] } }, ['position']),
    touches: ['brand'],
    apply: (p, a) => {
      const y = a.position === 'top' ? 0.22 : a.position === 'middle' ? 0.5 : 0.75
      return { project: { ...p, brand: { ...DEFAULT_BRAND, ...p.brand, positionY: y } }, note: `Captions moved ${a.position}` }
    },
  },
  {
    name: 'censor_profanity',
    role: 'captioner',
    phase: 34,
    description: 'Hide swear words: bleep or mute the audio and/or mask the caption.',
    parameters: obj({ mode: { type: 'string', description: 'How to censor', enum: CENSOR_MODES, default: 'both' } }),
    touches: ['censor'],
    apply: (p, a) => ({ project: { ...p, censor: { ...censorOf(p), enabled: true, mode: a.mode as CensorMode } }, note: `Profanity censor on (${a.mode})` }),
  },
  // ── Sound ───────────────────────────────────────────────────────────────
  {
    name: 'add_music',
    role: 'sound',
    phase: 40,
    description: 'Add a royalty-free background music bed that ducks under speech.',
    parameters: obj({
      bed: { type: 'string', description: 'Mood of the built-in bed', enum: BEDS, default: 'lofi' },
      volume_db: { type: 'number', description: 'Bed level in dB before ducking', minimum: -40, maximum: 0, default: -18 },
      duck: { type: 'boolean', description: 'Dip the music under speech', default: true },
    }),
    touches: ['audio'],
    apply: (p, a) => {
      const cur = audioOf(p)
      const music = { ...cur.music, enabled: true, source: { kind: 'bed' as const, id: a.bed as BedId }, volumeDb: a.volume_db as number, duck: a.duck as boolean }
      return { project: { ...p, audio: { ...cur, music } }, note: `Music bed "${a.bed}" at ${a.volume_db} dB` }
    },
  },
  {
    name: 'remove_music',
    role: 'sound',
    phase: 40,
    description: 'Turn the background music off.',
    parameters: obj({}),
    touches: ['audio'],
    apply: (p) => {
      const cur = audioOf(p)
      return { project: { ...p, audio: { ...cur, music: { ...cur.music, enabled: false } } }, note: 'Music off' }
    },
  },
  {
    name: 'clean_audio',
    role: 'sound',
    phase: 41,
    description: 'On-device noise removal and loudness normalisation for social platforms.',
    parameters: obj({
      denoise: { type: 'boolean', description: 'Remove background noise', default: true },
      loudness: { type: 'string', description: 'Target loudness in LUFS', enum: ['off', '-14', '-16'], default: '-14' },
    }),
    touches: ['audio'],
    apply: (p, a) => {
      const cur = audioOf(p)
      return {
        project: {
          ...p,
          audio: { ...cur, denoise: { ...cur.denoise, enabled: a.denoise as boolean }, loudness: { ...cur.loudness, target: a.loudness as '-14' } },
        },
        note: `Denoise ${a.denoise ? 'on' : 'off'}, loudness ${a.loudness}`,
      }
    },
  },
  {
    name: 'sound_effects',
    role: 'sound',
    phase: 42,
    description: 'Add automatic whooshes and pops on cuts, zooms and emoji.',
    parameters: obj({
      enabled: { type: 'boolean', description: 'Turn sound effects on or off', default: true },
      volume: { type: 'number', description: 'Effect volume 0–1', minimum: 0, maximum: 1, default: 0.6 },
    }),
    touches: ['fx'],
    apply: (p, a) => {
      const fx = fxOf(p)
      return { project: { ...p, fx: { ...fx, sfx: { enabled: a.enabled as boolean, volume: a.volume as number } } }, note: `Sound effects ${a.enabled ? 'on' : 'off'}` }
    },
  },
  // ── Colorist: framing, motion and colour ────────────────────────────────
  {
    name: 'reframe',
    role: 'colorist',
    phase: 50,
    description: 'Change the output aspect ratio (9:16 for Shorts/Reels/TikTok, 1:1, 4:5, 16:9 for YouTube).',
    parameters: obj(
      {
        aspect: { type: 'string', description: 'Output aspect ratio', enum: ASPECTS },
        fit: { type: 'string', description: 'fill = crop to cover, blur = fit over a blurred copy', enum: ['fill', 'blur'], default: 'fill' },
        face_track: { type: 'boolean', description: 'Follow the speaker’s face (needs a face analysis from the AI panel)', default: false },
      },
      ['aspect'],
    ),
    touches: ['reframe', 'fx'],
    apply: (p, a) => {
      const fx = fxOf(p)
      const canTrack = !!fx.track?.points?.length
      const faceTrack = (a.face_track as boolean) && canTrack
      const reframe = { ...DEFAULT_REFRAME, ...p.reframe, aspect: a.aspect as AspectId, fit: a.fit as 'fill' | 'blur' }
      const note = `Reframed to ${a.aspect}${a.face_track && !canTrack ? ' (run face tracking in the AI panel to follow the speaker)' : ''}`
      return { project: { ...p, reframe, fx: { ...fx, faceTrack } }, note }
    },
  },
  {
    name: 'auto_zoom',
    role: 'colorist',
    phase: 51,
    description: 'Punch-in zooms on hooks and emphasised words to keep attention.',
    parameters: obj({
      enabled: { type: 'boolean', description: 'Turn auto-zoom on or off', default: true },
      intensity: { type: 'number', description: 'How strong the punch-ins are, 0–1', minimum: 0, maximum: 1, default: 0.5 },
    }),
    touches: ['fx'],
    apply: (p, a) => {
      const fx = fxOf(p)
      return { project: { ...p, fx: { ...fx, zoom: { enabled: a.enabled as boolean, intensity: a.intensity as number } } }, note: `Auto-zoom ${a.enabled ? 'on' : 'off'}` }
    },
  },
  {
    name: 'caption_colors',
    role: 'colorist',
    phase: 52,
    description: 'Set caption colours as #rrggbb: text, the word being spoken, and highlighted words.',
    parameters: obj({
      text_color: { type: 'string', description: 'Base caption colour', pattern: HEX },
      active_color: { type: 'string', description: 'Colour of the word being spoken', pattern: HEX },
      emphasis_color: { type: 'string', description: 'Colour of highlighted words', pattern: HEX },
    }),
    touches: ['brand'],
    apply: (p, a) => {
      const brand = { ...DEFAULT_BRAND, ...p.brand }
      if (a.text_color) brand.textColor = a.text_color as string
      if (a.active_color) brand.activeColor = a.active_color as string
      if (a.emphasis_color) brand.emphasisColor = a.emphasis_color as string
      return { project: { ...p, brand }, note: 'Caption colours updated' }
    },
  },
  // ── Footage: semantic search + auto B-roll from the local library ─────────
  {
    name: 'find_footage',
    role: 'editor',
    phase: 60,
    description:
      'Search the indexed local footage library by meaning ("sunset over the city", "hands typing") and report the best clips with the matching second. With place=true, put the best shot on V2 at at_sec.',
    parameters: obj(
      {
        query: { type: 'string', description: 'What the shot should show', maxLength: FOOTAGE_LIMITS.maxQueryChars },
        top_k: { type: 'number', description: 'How many matches to report', minimum: 1, maximum: FOOTAGE_LIMITS.maxTopK, integer: true, default: 5 },
        place: { type: 'boolean', description: 'Also place the best match on the V2 track', default: false },
        at_sec: { type: 'number', description: 'Sequence time for the placed shot, seconds', minimum: 0, maximum: 86400, default: 0 },
        length_sec: { type: 'number', description: 'Placed shot length, seconds', minimum: 0.5, maximum: 30, default: 3 },
        media_id: { type: 'string', description: 'Only consider this library clip (bin id)', maxLength: 80, pattern: '^[A-Za-z0-9_.:-]+$' },
      },
      ['query'],
    ),
    touches: ['timeline'],
    apply: (p, a, ctx) => {
      const f = needFootage(ctx)
      const only = typeof a.media_id === 'string' ? a.media_id : null
      const hits = only
        ? searchFootage(f, a.query as string, { topK: FOOTAGE_LIMITS.maxTopK, minScore: -1 }).filter((h) => h.mediaId === only).slice(0, a.top_k as number)
        : searchFootage(f, a.query as string, { topK: a.top_k as number })
      const list = hits.map((h) => `${h.name} @ ${fmt(h.t)} (${h.score})`).join('; ')
      if (!a.place) return { project: p, note: hits.length ? `${hits.length} match(es): ${list}` : `No footage matches "${a.query}"` }
      const best = hits[0]
      if (!best) throw new Error(`No footage matches "${a.query}"`)
      const len = a.length_sec as number
      const placement = { sentence: a.query as string, mediaId: best.mediaId, name: best.name, start: a.at_sec as number, duration: len, in: Math.max(0, best.t - len / 2), score: best.score, via: best.via }
      return { project: applyAutoBroll(p, f, [placement]), note: `Placed ${best.name} @ ${fmt(best.t)} on V2 at ${fmt(placement.start)}` }
    },
  },
  {
    name: 'auto_broll',
    role: 'editor',
    phase: 61,
    description:
      'Match each transcript sentence to the best shot in the indexed local footage library and lay the shots on a V2 track above the speaker (muted, spaced out, the hook left on the speaker).',
    parameters: obj({
      max_shots: { type: 'number', description: 'Most B-roll shots to place', minimum: 1, maximum: 50, integer: true, default: 6 },
      min_score: { type: 'number', description: 'Weakest match accepted (CLIP cosine; 0.2 loose, 0.3 strict)', minimum: 0, maximum: 1, default: 0.22 },
      shot_sec: { type: 'number', description: 'Longest shot, seconds', minimum: 1, maximum: 15, default: 4 },
      skip_intro_sec: { type: 'number', description: 'Keep the opening seconds on the speaker', minimum: 0, maximum: 60, default: 2 },
      reuse: { type: 'boolean', description: 'Allow the same library clip more than once', default: false },
    }),
    touches: ['timeline'],
    apply: (p, a, ctx) => {
      needWords(p)
      const f = needFootage(ctx)
      const plan = planAutoBroll(p, f, {
        maxShots: a.max_shots as number,
        minScore: a.min_score as number,
        maxShotSec: a.shot_sec as number,
        skipIntroSec: a.skip_intro_sec as number,
        reuse: a.reuse as boolean,
      })
      if (!plan.length) return { project: p, note: 'No sentence matched a library shot well enough' }
      return { project: applyAutoBroll(p, f, plan), note: `${plan.length} B-roll shot(s) on V2: ${plan.map((x) => `${x.name} at ${fmt(x.start)}`).join(', ')}` }
    },
  },
]

export const TOOL_NAMES = TOOLS.map((t) => t.name)

export function getTool(name: string): AgentTool | undefined {
  return TOOLS.find((t) => t.name === name)
}

export function toolsForRole(role: Role): AgentTool[] {
  return TOOLS.filter((t) => t.role === role)
}

export interface ToolCall {
  tool: string
  args: Args
}

/** Validate a model-produced call against the registry. */
export function checkCall(name: unknown, rawArgs: unknown): { ok: true; call: ToolCall } | { ok: false; error: string } {
  const tool = typeof name === 'string' ? getTool(name) : undefined
  if (!tool) return { ok: false, error: `unknown tool ${JSON.stringify(name)}` }
  const v = validateArgs(tool.parameters, rawArgs)
  if (!v.ok) return { ok: false, error: `${tool.name}: ${v.errors.join('; ')}` }
  return { ok: true, call: { tool: tool.name, args: v.value } }
}

/** Run one validated call on a project copy. Throws with a readable message on failure. */
export function runCall(p: Project, call: ToolCall, ctx: ToolContext = {}): ToolResult {
  const tool = getTool(call.tool)
  if (!tool) throw new Error(`Unknown tool ${call.tool}`)
  const v = validateArgs(tool.parameters, call.args)
  if (!v.ok) throw new Error(v.errors.join('; '))
  const res = tool.apply(structuredClone(p), v.value, ctx)
  return { project: { ...res.project, updatedAt: Date.now() }, note: res.note }
}

/** OpenAI-style function definitions (also what LM Studio / Ollama / OpenRouter / Gemini accept). */
export function openAiTools(tools: readonly AgentTool[] = TOOLS) {
  return tools.map((t) => ({ type: 'function' as const, function: { name: t.name, description: t.description, parameters: t.parameters } }))
}
