/**
 * The project file: versioned, validated and pretty-printed for clean git diffs.
 *
 *  - keys are sorted (the envelope keeps `format`, `version`, `project` first),
 *  - numbers are rounded to 6 decimals (no float noise in diffs),
 *  - small leaf objects/arrays (a word, a keyframe, a transform) sit on one line, so one change
 *    is one changed line,
 *  - files from older versions (including the inherited single-video captions project) are
 *    migrated step by step on load.
 */
import { defaultTimeline } from './model'
import { assertTextSize, LIMITS } from '../security/limits'
import { PROJECT_FORMAT, PROJECT_VERSION, projectFileSchema, timelineSchema, type ProjectFile, type Timeline } from './schema'

const INLINE_MAX = 110
const FIRST_KEYS = ['format', 'version', 'project', 'id', 'name']

function roundNum(n: number): number {
  if (!Number.isFinite(n)) return 0
  const r = Math.round(n * 1e6) / 1e6
  return Object.is(r, -0) ? 0 : r
}

function sortKeys(keys: string[]): string[] {
  return keys.sort((a, b) => {
    const ia = FIRST_KEYS.indexOf(a)
    const ib = FIRST_KEYS.indexOf(b)
    if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib)
    return a < b ? -1 : a > b ? 1 : 0
  })
}

function normalise(v: unknown): unknown {
  if (typeof v === 'number') return roundNum(v)
  if (Array.isArray(v)) return v.map((x) => (x === undefined ? null : normalise(x)))
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const k of sortKeys(Object.keys(v))) {
      const x = (v as Record<string, unknown>)[k]
      if (x !== undefined && typeof x !== 'function') out[k] = normalise(x)
    }
    return out
  }
  return v
}

function isLeaf(v: unknown): boolean {
  if (Array.isArray(v)) return v.every((x) => x === null || typeof x !== 'object' || (isLeaf(x) && JSON.stringify(x).length < 40))
  if (v && typeof v === 'object') return Object.values(v).every((x) => x === null || typeof x !== 'object' || (isLeaf(x) && JSON.stringify(x).length < 60))
  return true
}

function inline(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v)
  if (Array.isArray(v)) return `[${v.map(inline).join(', ')}]`
  return `{${Object.entries(v)
    .map(([k, x]) => `${JSON.stringify(k)}: ${inline(x)}`)
    .join(', ')}}`
}

function print(v: unknown, indent: string): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v)
  const flat = inline(v)
  if (isLeaf(v) && flat.length + indent.length <= INLINE_MAX) return flat
  const inner = indent + '  '
  if (Array.isArray(v)) {
    if (!v.length) return '[]'
    return `[\n${v.map((x) => inner + print(x, inner)).join(',\n')}\n${indent}]`
  }
  const entries = Object.entries(v)
  if (!entries.length) return '{}'
  return `{\n${entries.map(([k, x]) => `${inner}${JSON.stringify(k)}: ${print(x, inner)}`).join(',\n')}\n${indent}}`
}

/** Deterministic, diff-friendly JSON (sorted keys, rounded numbers, leaf objects inline). */
export function stableStringify(value: unknown): string {
  return `${print(normalise(value), '')}\n`
}

// ── migrations ──────────────────────────────────────────────────────────

type Body = Record<string, unknown>

/**
 * `MIGRATIONS[n]` turns a version-n project body into version n+1. Version 1 is the inherited
 * single-video captions project; version 2 adds the multi-track timeline (the main edit becomes
 * clip V1 with its linked audio on A1, length following the transcript cuts).
 */
export const MIGRATIONS: Record<number, (body: Body) => Body> = {
  1: (body) => ({ ...body, timeline: body.timeline ?? defaultTimeline() }),
}

export class ProjectFileError extends Error {
  override name = 'ProjectFileError'
}

function looksLikeLegacyProject(v: unknown): v is Body {
  return !!v && typeof v === 'object' && typeof (v as Body).id === 'string' && Array.isArray((v as Body).words)
}

/** Migrate any supported input (project file of any version, or a bare inherited project) to the current file. */
export function migrateProjectFile(raw: unknown): ProjectFile {
  let version: number
  let body: Body
  if (raw && typeof raw === 'object' && (raw as Body).format === PROJECT_FORMAT) {
    const v = (raw as Body).version
    // Never coerce: an object with a hostile toString/valueOf would throw a TypeError here.
    version = typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,3}$/.test(v) ? Number(v) : NaN
    body = (raw as Body).project as Body
    if (!Number.isInteger(version) || version < 1) throw new ProjectFileError('Unknown project file version')
    if (version > PROJECT_VERSION) throw new ProjectFileError(`This project was saved by a newer ChhobiCut (format v${version}). Update the app to open it.`)
    if (!body || typeof body !== 'object') throw new ProjectFileError('The project file has no project')
  } else if (looksLikeLegacyProject(raw)) {
    version = 1
    body = raw
  } else throw new ProjectFileError('Not a ChhobiCut project file')
  for (let v = version; v < PROJECT_VERSION; v++) body = MIGRATIONS[v](body)
  const parsed = projectFileSchema.safeParse({ format: PROJECT_FORMAT, version: PROJECT_VERSION, project: body })
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw new ProjectFileError(`Invalid project file at ${issue.path.join('.') || '(root)'}: ${issue.message}`)
  }
  return parsed.data
}

export function parseProjectFile(text: string): ProjectFile {
  try {
    assertTextSize(text, LIMITS.projectChars, 'The project file')
  } catch (e) {
    throw new ProjectFileError((e as Error).message)
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new ProjectFileError('The project file is not valid JSON')
  }
  return migrateProjectFile(raw)
}

/** Serialise a project (any object with the project fields) as the current project file. */
export function serializeProject(project: Body & { timeline?: Timeline }): string {
  const body = { ...project, timeline: project.timeline ?? defaultTimeline() }
  return stableStringify({ format: PROJECT_FORMAT, version: PROJECT_VERSION, project: body })
}

/** Validate a timeline (throws ProjectFileError with the first problem). */
export function validateTimeline(tl: unknown): Timeline {
  const r = timelineSchema.safeParse(tl)
  if (!r.success) {
    const issue = r.error.issues[0]
    throw new ProjectFileError(`Invalid timeline at ${issue.path.join('.') || '(root)'}: ${issue.message}`)
  }
  return r.data
}
