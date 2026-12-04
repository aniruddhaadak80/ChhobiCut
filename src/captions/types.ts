/** How the currently spoken word is animated. */
export type WordAnimation =
  | 'none'
  | 'pop' // active word scales up with an overshoot
  | 'bounce' // active word hops up
  | 'box' // a rounded highlight box glides behind the active word
  | 'sweep' // colour fills each word left-to-right as it is spoken (karaoke)
  | 'reveal' // words appear one by one, rising in
  | 'glow' // active word lights up with a neon glow
  | 'underline' // a bar slides under the active word
  | 'typewriter' // letters of the active word type out, unspoken words hidden
  | 'slide' // each word slides in from the left as it is said
  | 'blur' // each word sharpens out of a blur as it is said
  | 'highlighter' // a marker stroke paints behind the active word
  | 'stamp' // active word slams down from large to its size
  | 'wave' // every word bobs on a sine wave, active word lifts highest
  | 'fill' // a box fills behind each word in time with speech (karaoke box)
  | 'shake' // active word jitters with energy

/** How a whole caption page enters. */
export type PageAnimation = 'none' | 'pop' | 'slide' | 'fade' | 'zoom' | 'blur' | 'drop' | 'flip'

/** How emoji above keywords move. */
export type EmojiAnimation = 'pop' | 'bounce' | 'float' | 'spin' | 'wiggle'

/** Gallery grouping. */
export type StyleCategory = 'bold' | 'clean' | 'karaoke' | 'neon' | 'fun' | 'boxed'

export interface CaptionShadow {
  color: string
  blur: number // fraction of font size
  offsetY: number // fraction of font size
}

export interface CaptionStyle {
  id: string
  name: string
  /** Short description shown in the gallery. */
  tagline: string
  font: {
    family: string
    weight: number
    /** Font size as a fraction of min(frameWidth, frameHeight). */
    size: number
    uppercase: boolean
    italic?: boolean
    /** Letter spacing in em. */
    tracking?: number
  }
  layout: {
    maxWordsPerLine: number
    maxCharsPerLine: number
    linesPerPage: number
    lineHeight: number
  }
  colors: {
    text: string
    /** Colour of the word being spoken. */
    active: string
    /** Colour of auto/user emphasised keywords. */
    emphasis: string
    /** Colour of words already spoken on the page (defaults to text). */
    past?: string
    /** Colour of words not yet spoken (reveal-less styles). Defaults to text. */
    future?: string
    stroke?: string
    /** Stroke width as a fraction of font size. */
    strokeWidth?: number
    shadow?: CaptionShadow
    /** Highlight box behind the active word (`box` animation). */
    box?: string
    /** Text colour of the word sitting on the highlight box. */
    boxText?: string
    /** Background plate behind the whole page. */
    plate?: string
    /** Shape of the plate: one rounded card, a lower-third bar, or one box per line. */
    plateStyle?: 'card' | 'bar' | 'lines'
    /** Accent stripe colour (lower-third bar). */
    accent?: string
    /** Vertical gradient fill for every word (top → bottom); overrides the plain text colour. */
    gradient?: [string, string]
    /** Gradient for the active word. */
    activeGradient?: [string, string]
    /** Solid 3D extrusion behind the text. */
    extrude?: { color: string; /** Depth as a fraction of font size. */ depth: number }
    /** Soft glow around every word. */
    glow?: string
  }
  animation: {
    word: WordAnimation
    page: PageAnimation
    /** Scale applied to the active word (1 = none). */
    activeScale?: number
    /** Emoji motion (default `pop`). */
    emoji?: EmojiAnimation
  }
  /** Insert emoji above keywords that map to one. */
  emoji: boolean
  /** Auto-emphasise keywords (numbers, long content words). */
  emphasis: boolean
  /** Rotate each page slightly for a hand-made feel. */
  tilt?: number
  /** Gallery category and search keywords. */
  category?: StyleCategory
  tags?: readonly string[]
}

/** Global, per-project overrides layered on top of a style. */
export interface BrandKit {
  /** Overrides the style's font family when set. */
  fontFamily: string | null
  textColor: string | null
  activeColor: string | null
  emphasisColor: string | null
  /** Vertical centre of the caption block, 0 (top) .. 1 (bottom). */
  positionY: number
  /** Horizontal centre of the caption block, 0 (left) .. 1 (right). Defaults to 0.5. */
  positionX?: number
  /** Font size multiplier. */
  scale: number
  /** Platform UI to keep captions clear of. */
  safeZone: SafeZoneId
  /** Show a guide overlay for the safe zone in the preview. */
  showSafeZone: boolean
}

export type SafeZoneId = 'none' | 'tiktok' | 'reels' | 'shorts'

/** Per-word overrides chosen by the user in the transcript editor. */
export interface WordMeta {
  emphasis?: boolean
  /** Emoji to pop above this word, or "" to suppress the automatic one. */
  emoji?: string
  /** Custom colour for this word (beats active / emphasis colours). */
  color?: string
  /** Size multiplier for this word (e.g. 1.3 to punch one word). */
  scale?: number
}

export const DEFAULT_BRAND: BrandKit = {
  fontFamily: null,
  textColor: null,
  activeColor: null,
  emphasisColor: null,
  positionY: 0.7,
  scale: 1,
  safeZone: 'tiktok',
  showSafeZone: false,
}
