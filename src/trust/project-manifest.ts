/** Build the export manifest for a project (web app). */
import type { Project } from '../state/project'
import { removedRanges } from '../timeline/edit'
import { aiToolsFor } from './project-tools'
import { embedProvenance, buildManifest, type ProvenanceAction, type ProvenanceManifest } from './provenance'
import { GENERATOR_VERSION } from './version'

/** Edit actions beyond AI tools: cuts and reframing. */
export function editActions(p: Project): ProvenanceAction[] {
  const out: ProvenanceAction[] = []
  const removed = removedRanges(p.words, p.autoCuts)
  if (removed.length) {
    const sec = removed.reduce((s, r) => s + (r.end - r.start), 0)
    out.push({ action: 'c2pa.edited', description: 'cuts', parameters: { removedRanges: removed.length, removedSec: Math.round(sec * 100) / 100 } })
  }
  if (p.media && p.reframe.aspect !== 'original') out.push({ action: 'c2pa.cropped', description: 'reframe', parameters: { aspect: p.reframe.aspect } })
  if (p.words.length) out.push({ action: 'c2pa.edited', description: 'captions', parameters: { words: p.words.length, language: p.language } })
  return out
}

export interface ProjectManifestOptions {
  title: string
  format: string
  badge?: boolean
}

export function manifestInput(p: Project, o: ProjectManifestOptions) {
  return {
    title: o.title,
    format: o.format,
    source: p.media ? { title: p.media.name, format: p.media.type || undefined } : undefined,
    tools: aiToolsFor(p),
    generatorVersion: GENERATOR_VERSION,
    actions: editActions(p),
    badge: o.badge,
  }
}

/** Manifest without a file hash (for timeline / subtitle sidecars). */
export function projectManifest(p: Project, o: ProjectManifestOptions): ProvenanceManifest {
  return buildManifest(manifestInput(p, o))
}

/** Hash + embed into the exported bytes (MP4 gets the box; other formats only the sidecar). */
export function attachProvenance(p: Project, bytes: Uint8Array, o: ProjectManifestOptions) {
  return embedProvenance(bytes, manifestInput(p, o))
}
