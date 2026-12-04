import type { Device } from '../engine/types'
import { createStore, useStore } from '../state/store'
import type { ReviewItem } from './critic'
import type { Highlight } from './highlights'
import { detectProfile, type VisionProfile } from './models'

/** One search hit, across every media item of the project. */
export interface MomentHit {
  /** Media key (see actions.mediaItems). */
  key: string
  /** null = the main video. */
  assetId: string | null
  label: string
  t: number
  score: number
}

/** Per media item analysis summary for the panel. */
export interface MediaStatus {
  label: string
  shots: number
  blacks: number
  indexed: number
}

export interface VisionState {
  projectId: string | null
  profile: VisionProfile
  device: Device
  /** Build the CLIP search index during analysis (downloads CLIP once). */
  search: boolean
  /** Opt-in: run the local vision-language model in the critic. */
  vlm: boolean
  status: Record<string, MediaStatus>
  query: string
  hits: MomentHit[] | null
  highlights: Highlight[] | null
  review: ReviewItem[] | null
}

const PREF = 'oc:vision'

function loadPrefs(): Partial<Pick<VisionState, 'profile' | 'search' | 'vlm'>> {
  try {
    const raw = localStorage.getItem(PREF)
    const v = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    return {
      profile: v.profile === 'low' || v.profile === 'standard' ? v.profile : undefined,
      search: typeof v.search === 'boolean' ? v.search : undefined,
      vlm: typeof v.vlm === 'boolean' ? v.vlm : undefined,
    }
  } catch {
    return {}
  }
}

const prefs = loadPrefs()

export const visionStore = createStore<VisionState>({
  projectId: null,
  profile: prefs.profile ?? detectProfile(typeof navigator === 'undefined' ? undefined : (navigator as never)),
  device: 'webgpu',
  search: prefs.search ?? true,
  vlm: prefs.vlm ?? false,
  status: {},
  query: '',
  hits: null,
  highlights: null,
  review: null,
})

export function useVision<S>(selector: (s: VisionState) => S): S {
  return useStore(visionStore, selector)
}

export function setVision(patch: Partial<VisionState>): void {
  visionStore.set((s) => ({ ...s, ...patch }))
  if (patch.profile !== undefined || patch.search !== undefined || patch.vlm !== undefined) {
    const { profile, search, vlm } = visionStore.get()
    try {
      localStorage.setItem(PREF, JSON.stringify({ profile, search, vlm }))
    } catch {
      /* ignore */
    }
  }
}

/** Clear per-project results when another project is opened. */
export function syncVisionProject(projectId: string | null): void {
  if (visionStore.get().projectId !== projectId) setVision({ projectId, status: {}, hits: null, highlights: null, review: null, query: '' })
}
