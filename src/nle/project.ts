/** Pure helpers tying the timeline to the open project (no React, safe for the exporter and the CLI). */
import { keptDuration, keptRanges, removedRanges } from '../timeline/edit'
import type { Project } from '../state/project'
import { defaultTimeline, getSequence, isSimpleSequence, type NleEnv } from './model'
import type { Sequence, Timeline } from './schema'

export function timelineOf(p: Pick<Project, 'timeline'>): Timeline {
  return p.timeline ?? DEFAULT_TIMELINE
}
const DEFAULT_TIMELINE = defaultTimeline()

/** Length of the transcript edit of the main video. */
export function envOf(p: Pick<Project, 'words' | 'autoCuts' | 'media'>): NleEnv {
  const duration = p.media?.duration ?? 0
  return { mainDuration: keptDuration(keptRanges(removedRanges(p.words, p.autoCuts), duration)) }
}

/** The sequence the editor shows and exports. */
export function activeSequence(p: Pick<Project, 'timeline'>): Sequence {
  return getSequence(timelineOf(p))
}

/** True when the project uses the multi-track renderer (anything beyond the untouched main edit). */
export function usesNle(p: Pick<Project, 'timeline'>): boolean {
  return !!p.timeline && !isSimpleSequence(activeSequence(p))
}
