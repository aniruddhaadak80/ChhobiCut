import type { TimeRange } from '../engine/types'
import type { Shot } from './shots'

/** Vision results saved on the project (main video only; search embeddings live in IndexedDB). */
export interface ProjectVision {
  /** Shots of the main video (contiguous, source time). */
  shots: Shot[]
  /** Black-frame ranges of the main video (source time). */
  blacks: TimeRange[]
  /** Show shot markers on the timeline. */
  markers: boolean
}

export const EMPTY_VISION: ProjectVision = { shots: [], blacks: [], markers: true }

export function visionOf(p: { vision?: Partial<ProjectVision> }): ProjectVision {
  return { ...EMPTY_VISION, ...p.vision }
}
