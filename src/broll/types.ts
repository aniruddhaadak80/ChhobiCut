/** B-roll: local images, GIFs and video clips laid over the main video on their own timeline lane. */

export type BrollKind = 'image' | 'gif' | 'video'
/** full = covers the frame, pip = floating window, split = half the frame (speaker keeps the other half). */
export type BrollMode = 'full' | 'pip' | 'split'
export type BrollTransition = 'cut' | 'fade' | 'zoom'

export interface BrollAsset {
  id: string
  name: string
  kind: BrollKind
  mime: string
  width: number
  height: number
  /** Seconds (video / animated GIF); 0 for stills. */
  duration: number
}

export interface BrollClip {
  id: string
  /** null = a placeholder from "Suggest B-roll", waiting for media (never rendered in the export). */
  assetId: string | null
  /** The transcript word that suggested this slot. */
  keyword?: string
  /** Source-time window in seconds (like stickers and captions). */
  start: number
  end: number
  mode: BrollMode
  transition: BrollTransition
  /** Slow zoom + pan on stills (images and GIFs). */
  kenBurns: boolean
  /** Picture-in-picture centre as a fraction of the frame, and width as a fraction of the frame width. */
  x: number
  y: number
  w: number
  /** Seconds into a video asset where the clip starts playing (a moment picked by footage search). */
  srcIn?: number
}

export interface Broll {
  assets: BrollAsset[]
  clips: BrollClip[]
}

export const BROLL_MODES: readonly BrollMode[] = ['full', 'pip', 'split']
export const BROLL_TRANSITIONS: readonly BrollTransition[] = ['cut', 'fade', 'zoom']
export const EMPTY_BROLL: Broll = { assets: [], clips: [] }
/** Transition length in seconds (shortened on very short clips). */
export const TRANSITION_SEC = 0.35

export function resolveBroll(b: Partial<Broll> | null | undefined): Broll {
  return { assets: b?.assets ?? [], clips: b?.clips ?? [] }
}

export function newClip(over: Partial<BrollClip> & Pick<BrollClip, 'id' | 'start' | 'end'>): BrollClip {
  return { assetId: null, mode: 'full', transition: 'fade', kenBurns: true, x: 0.72, y: 0.3, w: 0.42, ...over }
}

export function kindOf(file: { type: string; name: string }): BrollKind | null {
  const t = file.type.toLowerCase()
  const n = file.name.toLowerCase()
  if (t === 'image/gif' || n.endsWith('.gif')) return 'gif'
  if (t.startsWith('image/') || /\.(png|jpe?g|webp|avif|bmp)$/.test(n)) return 'image'
  if (t.startsWith('video/') || /\.(mp4|mov|webm|m4v|mkv)$/.test(n)) return 'video'
  return null
}
