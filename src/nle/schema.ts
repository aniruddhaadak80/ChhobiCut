import { z } from 'zod'

/**
 * The ChhobiCut multi-track timeline (NLE) and the versioned project file.
 *
 * Times are seconds (numbers). Ids are short, stable strings (`trk_…`, `clp_…`): they never
 * change once created, so a project saved as pretty JSON diffs cleanly in git.
 *
 * Compositing order: visual tracks (`video` and `text`) are drawn in array order, so the first
 * visual track is the bottom layer (V1). Audio tracks are mixed. There is no limit on tracks.
 */

export const PROJECT_FORMAT = 'chhobicut.project'
/** Version 1 is the inherited single-video captions project (no timeline). */
export const PROJECT_VERSION = 2

export const ASPECT_IDS = ['original', '9:16', '1:1', '4:5', '16:9'] as const
export const aspectSchema = z.enum(ASPECT_IDS)

const id = z.string().min(1).max(80).regex(/^[A-Za-z0-9_.:-]+$/, 'ids are letters, digits and _.:-')
const time = z.number().finite()
const nonNeg = z.number().finite().min(0)
const color = z.string().max(64).regex(/^(#[0-9a-fA-F]{3,8}|rgba?\([\d\s.,%]+\)|[a-z]+)$/, 'CSS colour')

// ── keyframes ───────────────────────────────────────────────────────────

export const EASINGS = ['linear', 'ease-in', 'ease-out', 'ease-in-out', 'hold'] as const
export const easingSchema = z.union([
  z.enum(EASINGS),
  z.object({ bezier: z.tuple([z.number().min(0).max(1), z.number(), z.number().min(0).max(1), z.number()]) }),
])

/** A keyframe at clip-local time `t`; `ease` shapes the segment from this keyframe to the next. */
export const keyframeSchema = z.object({ t: nonNeg, v: z.number().finite(), ease: easingSchema.optional() })

export const KEYFRAME_PROPS = ['x', 'y', 'scale', 'rotation', 'opacity', 'volume'] as const
export const keyframePropSchema = z.enum(KEYFRAME_PROPS)
export const keyframesSchema = z
  .object({
    x: z.array(keyframeSchema).optional(),
    y: z.array(keyframeSchema).optional(),
    scale: z.array(keyframeSchema).optional(),
    rotation: z.array(keyframeSchema).optional(),
    opacity: z.array(keyframeSchema).optional(),
    volume: z.array(keyframeSchema).optional(),
  })
  .strict()

/** Static value of each animatable property (used when it has no keyframes). */
export const transformSchema = z
  .object({
    /** Centre of the layer as a fraction of the frame (0.5 = centred). */
    x: z.number().finite(),
    y: z.number().finite(),
    scale: z.number().finite().min(0),
    /** Degrees, clockwise. */
    rotation: z.number().finite(),
    opacity: z.number().min(0).max(1),
  })
  .strict()

// ── transitions ─────────────────────────────────────────────────────────

export const TRANSITION_TYPES = ['dissolve', 'dip', 'push', 'wipe', 'zoom'] as const
export const DIRECTIONS = ['left', 'right', 'up', 'down'] as const
export const transitionSchema = z
  .object({
    type: z.enum(TRANSITION_TYPES),
    duration: z.number().finite().min(0.04).max(10),
    /** push / wipe direction (the way the incoming clip travels). */
    direction: z.enum(DIRECTIONS).optional(),
    /** dip colour (default black). */
    color: color.optional(),
    ease: easingSchema.optional(),
  })
  .strict()

// ── clips ───────────────────────────────────────────────────────────────

export const textStyleSchema = z
  .object({
    text: z.string().max(2000),
    font: z.string().max(120).optional(),
    /** Font size as a fraction of the frame's short side. */
    size: z.number().min(0.005).max(1).optional(),
    weight: z.number().int().min(100).max(900).optional(),
    color: color.optional(),
    background: color.optional(),
    align: z.enum(['left', 'center', 'right']).optional(),
  })
  .strict()

export const clipSourceSchema = z.discriminatedUnion('type', [
  /** A file in the project's media bin. */
  z.object({ type: z.literal('media'), mediaId: id }).strict(),
  /**
   * The project's main video as edited by the transcript (silence/filler/word cuts). Source time
   * is edited time, so captions, B-roll, auto-zoom and censoring travel with the clip.
   */
  z.object({ type: z.literal('main') }).strict(),
  z.object({ type: z.literal('text') }).extend(textStyleSchema.shape).strict(),
  z.object({ type: z.literal('color'), color }).strict(),
])

export const clipSchema = z
  .object({
    id,
    name: z.string().max(200).optional(),
    source: clipSourceSchema,
    /** Position on the sequence timeline. */
    start: nonNeg,
    /** Length on the timeline (seconds). */
    duration: z.number().finite().min(0.01),
    /** Source in-point (seconds into the media, or edited seconds for `main`). */
    in: nonNeg,
    /** Playback rate (0.1–16). */
    speed: z.number().min(0.1).max(16).optional(),
    /** How visual media fits the frame before the transform: cover (crop) or contain (letterbox). */
    fit: z.enum(['cover', 'contain']).optional(),
    transform: transformSchema.optional(),
    /** Linear gain 0–4 for audio clips. */
    volume: z.number().min(0).max(4).optional(),
    keyframes: keyframesSchema.optional(),
    /** Transition from the clip that ends where this one starts (or from empty). */
    transitionIn: transitionSchema.optional(),
    /** Clips with the same link id (a video and its audio) move, trim and split together. */
    link: id.optional(),
    /** `main` clip whose length follows the transcript edit (until it is trimmed by hand). */
    follow: z.boolean().optional(),
  })
  .strict()

export const TRACK_KINDS = ['video', 'audio', 'text'] as const
export const trackSchema = z
  .object({
    id,
    kind: z.enum(TRACK_KINDS),
    name: z.string().max(120),
    locked: z.boolean().optional(),
    muted: z.boolean().optional(),
    solo: z.boolean().optional(),
    hidden: z.boolean().optional(),
    clips: z.array(clipSchema),
  })
  .strict()

export const markerSchema = z.object({ id, t: nonNeg, label: z.string().max(200), color: color.optional() }).strict()

export const sequenceSchema = z
  .object({
    id,
    name: z.string().max(200),
    /** Frame shape; null follows the project's Format panel (the main sequence). */
    aspect: aspectSchema.nullable(),
    /** Frame rate; null uses the export dialog's. */
    fps: z.number().min(1).max(120).nullable().optional(),
    background: color.optional(),
    tracks: z.array(trackSchema),
    markers: z.array(markerSchema).optional(),
  })
  .strict()

export const MEDIA_KINDS = ['video', 'audio', 'image'] as const
export const mediaRefSchema = z
  .object({
    id,
    name: z.string().max(400),
    kind: z.enum(MEDIA_KINDS),
    mime: z.string().max(120),
    duration: nonNeg,
    width: z.number().int().min(0),
    height: z.number().int().min(0),
    hasAudio: z.boolean().optional(),
  })
  .strict()

/** Everything the NLE adds to a project: media bin + sequences (mixes) sharing that media. */
export const timelineSchema = z
  .object({
    media: z.array(mediaRefSchema),
    sequences: z.array(sequenceSchema).min(1),
    activeSequenceId: id,
  })
  .strict()
  .superRefine((tl, ctx) => {
    const seen = new Set<string>()
    const dup = (v: string, path: (string | number)[]) => {
      if (seen.has(v)) ctx.addIssue({ code: 'custom', message: `duplicate id ${v}`, path })
      seen.add(v)
    }
    tl.media.forEach((m, i) => dup(m.id, ['media', i, 'id']))
    const mediaIds = new Set(tl.media.map((m) => m.id))
    tl.sequences.forEach((s, si) => {
      dup(s.id, ['sequences', si, 'id'])
      s.tracks.forEach((t, ti) => {
        dup(t.id, ['sequences', si, 'tracks', ti, 'id'])
        t.clips.forEach((c, ci) => {
          dup(c.id, ['sequences', si, 'tracks', ti, 'clips', ci, 'id'])
          if (c.source.type === 'media' && !mediaIds.has(c.source.mediaId))
            ctx.addIssue({ code: 'custom', message: `clip ${c.id} uses unknown media ${c.source.mediaId}`, path: ['sequences', si, 'tracks', ti, 'clips', ci] })
        })
      })
    })
    if (!tl.sequences.some((s) => s.id === tl.activeSequenceId))
      ctx.addIssue({ code: 'custom', message: 'activeSequenceId does not name a sequence', path: ['activeSequenceId'] })
  })

/**
 * The project file (`*.chhobicut.json`). The caption/look fields of the inherited project are
 * validated for shape only (their own modules own the details); the timeline is validated strictly.
 */
export const projectBodySchema = z
  .object({
    id,
    name: z.string().max(400),
    createdAt: z.number(),
    updatedAt: z.number(),
    media: z
      .object({ name: z.string(), type: z.string(), size: z.number(), width: z.number(), height: z.number(), duration: z.number() })
      .nullable(),
    language: z.string().nullable(),
    words: z
      .array(z.object({ id: z.string().max(120), text: z.string().max(1_000), start: time, end: time }).loose())
      .max(500_000),
    meta: z.record(z.string(), z.unknown()),
    autoCuts: z.array(z.object({ start: time, end: time })).max(500_000),
    cutSettings: z.object({ silences: z.boolean(), fillers: z.boolean(), minGapSec: z.number(), padSec: z.number() }),
    styleId: z.string(),
    brand: z.record(z.string(), z.unknown()),
    reframe: z.object({ aspect: aspectSchema, fit: z.enum(['fill', 'blur']), x: z.number(), y: z.number(), zoom: z.number() }),
    timeline: timelineSchema,
  })
  .loose()

export const projectFileSchema = z
  .object({
    format: z.literal(PROJECT_FORMAT),
    version: z.literal(PROJECT_VERSION),
    project: projectBodySchema,
  })
  .strict()

export type Easing = z.infer<typeof easingSchema>
export type Keyframe = z.infer<typeof keyframeSchema>
export type KeyframeProp = z.infer<typeof keyframePropSchema>
export type Keyframes = z.infer<typeof keyframesSchema>
export type Transform = z.infer<typeof transformSchema>
export type Transition = z.infer<typeof transitionSchema>
export type TransitionType = Transition['type']
export type TextStyle = z.infer<typeof textStyleSchema>
export type ClipSource = z.infer<typeof clipSourceSchema>
export type Clip = z.infer<typeof clipSchema>
export type TrackKind = (typeof TRACK_KINDS)[number]
export type Track = z.infer<typeof trackSchema>
export type Marker = z.infer<typeof markerSchema>
export type Sequence = z.infer<typeof sequenceSchema>
export type MediaRef = z.infer<typeof mediaRefSchema>
export type Timeline = z.infer<typeof timelineSchema>
export type ProjectFile = z.infer<typeof projectFileSchema>

export const DEFAULT_TRANSFORM: Transform = { x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1 }
