import type { TimeRange } from '../engine'
import type { SubCue } from '../ai/translate'
import type { AiFx } from '../ai/fx'
import type { AudioPro } from '../audio/settings'
import { DEFAULT_STYLE_ID } from '../captions/presets'
import { DEFAULT_BRAND, type BrandKit, type WordMeta } from '../captions/types'
import type { Overlays } from '../captions/overlays'
import type { Broll } from '../broll/types'
import type { CensorSettings } from '../censor'
import type { MotionSettings } from '../motion/types'
import { DEFAULT_REFRAME, type Reframe } from '../render/frame'
import type { EditorWord } from '../timeline/edit'
import type { Timeline } from '../nle/schema'
import type { AiToolUse } from '../trust/provenance'

export interface MediaInfo {
  name: string
  type: string
  size: number
  width: number
  height: number
  duration: number
}

export interface CutSettings {
  silences: boolean
  fillers: boolean
  minGapSec: number
  padSec: number
}

export interface Project {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  media: MediaInfo | null
  language: string | null
  words: EditorWord[]
  meta: Record<string, WordMeta>
  /** Removed source ranges from automatic silence / filler cutting. */
  autoCuts: TimeRange[]
  cutSettings: CutSettings
  styleId: string
  brand: BrandKit
  reframe: Reframe
  /** Bilingual mode: translated second line, one cue per sentence (AI panel). */
  subtitles?: SubCue[]
  /** Stickers, progress bar and title card (Style panel → Overlays). */
  overlays?: Overlays
  /** AI motion & sound: auto-zoom, face-tracking reframe, auto SFX (AI panel). */
  fx?: AiFx
  /** Pro audio: noise removal, loudness normalisation, music bed with auto-ducking (Audio panel). */
  audio?: AudioPro
  /** B-roll lane: local images, GIFs and clips over the main video (B-roll panel). */
  broll?: Broll
  /** Auto profanity censor (Cuts panel), with per-word overrides. */
  censor?: CensorSettings
  /** Multi-track timeline: media bin and sequences (absent = the main edit alone). See src/nle. */
  timeline?: Timeline
  /** Motion graphics, style pack, colour grade and finishing look (Motion panel). */
  motion?: MotionSettings
  /** AI tools and models that touched this edit (Content Credentials on export). */
  aiLog?: AiToolUse[]
  /** Auto chapters on the edited timeline (Cuts panel → Chapters, agent `auto_chapters`). */
  chapters?: { start: number; end: number; title: string }[]
}

export const DEFAULT_CUTS: CutSettings = { silences: true, fillers: true, minGapSec: 0.5, padSec: 0.1 }

export function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
}

export function createProject(media: MediaInfo | null, name?: string): Project {
  const now = Date.now()
  return {
    id: newId(),
    name: name ?? media?.name.replace(/\.[^.]+$/, '') ?? 'Untitled',
    createdAt: now,
    updatedAt: now,
    media,
    language: null,
    words: [],
    meta: {},
    autoCuts: [],
    cutSettings: { ...DEFAULT_CUTS },
    styleId: DEFAULT_STYLE_ID,
    brand: { ...DEFAULT_BRAND },
    reframe: {
      ...DEFAULT_REFRAME,
      aspect: media && media.width > media.height ? '9:16' : media && media.width === media.height ? '1:1' : '9:16',
    },
  }
}
