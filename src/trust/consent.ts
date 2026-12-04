/**
 * Consent gate for synthetic likeness features: voice cloning, face swap, avatars and lip-sync.
 *
 * Every such feature, current or future, MUST run through `guardSynthetic()` (or check
 * `checkConsent()` and throw `ConsentRequiredError`). A feature is allowed only for a reference
 * face / voice whose fingerprint is in the local consent registry with a declaration that covers
 * that feature, is not revoked and has not expired. Anything else is refused. The registry never
 * leaves the device. Policy: docs/RESPONSIBLE_AI.md.
 */

export type SyntheticFeature = 'voice-clone' | 'face-swap' | 'avatar' | 'lip-sync'
export const SYNTHETIC_FEATURES: readonly SyntheticFeature[] = ['voice-clone', 'face-swap', 'avatar', 'lip-sync']

/** Which likeness each feature uses. */
export const FEATURE_SUBJECT: Record<SyntheticFeature, 'voice' | 'face'> = {
  'voice-clone': 'voice',
  'face-swap': 'face',
  avatar: 'face',
  'lip-sync': 'face',
}

export interface ConsentDeclaration {
  /** The person whose face / voice it is. */
  subjectName: string
  /** Who is declaring (the editor). */
  declaredBy: string
  relation: 'self' | 'third-party'
  features: SyntheticFeature[]
  /** Third parties: how permission was given (e.g. "signed release, 3 Dec 2026"). */
  permissionEvidence?: string
  /** Attestations; all must be true. */
  attestations: {
    /** I am this person, or I have their explicit, informed permission for these uses. */
    rights: boolean
    /** The person is an adult, or I am their parent / legal guardian. */
    adultOrGuardian: boolean
    /** Not used to impersonate, deceive, defraud, harass or make sexual content. */
    noDeception: boolean
    /** Output will be disclosed as synthetic (Content Credentials + label). */
    disclose: boolean
  }
  /** Typed signature; must equal `declaredBy`. */
  signature: string
  /** Optional expiry (ms since epoch). */
  expiresAt?: number
}

export interface ConsentRecord extends Omit<ConsentDeclaration, 'signature'> {
  id: string
  /** sha-256 of the reference face / voice media this consent is bound to. */
  fingerprint: string
  /** Name of the reference file (display only). */
  sourceName: string
  createdAt: number
  revokedAt?: number
}

export type ConsentErrorReason = 'none' | 'revoked' | 'expired' | 'feature-not-covered' | 'declined' | 'invalid'

export class ConsentRequiredError extends Error {
  constructor(
    readonly feature: SyntheticFeature,
    readonly reason: ConsentErrorReason,
  ) {
    super(`Consent required for ${feature}: ${reason}`)
    this.name = 'ConsentRequiredError'
  }
}

export type DeclarationError =
  | 'subjectName'
  | 'declaredBy'
  | 'features'
  | 'permissionEvidence'
  | 'rights'
  | 'adultOrGuardian'
  | 'noDeception'
  | 'disclose'
  | 'signature'
  | 'expiresAt'

const norm = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ')

/** All problems with a declaration (empty = valid). */
export function validateDeclaration(d: ConsentDeclaration, now = Date.now()): DeclarationError[] {
  const errs: DeclarationError[] = []
  if (norm(d.subjectName).length < 2 || norm(d.subjectName).length > 120) errs.push('subjectName')
  if (norm(d.declaredBy).length < 2 || norm(d.declaredBy).length > 120) errs.push('declaredBy')
  if (!d.features.length || d.features.some((f) => !SYNTHETIC_FEATURES.includes(f))) errs.push('features')
  if (d.relation === 'third-party' && norm(d.permissionEvidence ?? '').length < 10) errs.push('permissionEvidence')
  if (!d.attestations.rights) errs.push('rights')
  if (!d.attestations.adultOrGuardian) errs.push('adultOrGuardian')
  if (!d.attestations.noDeception) errs.push('noDeception')
  if (!d.attestations.disclose) errs.push('disclose')
  if (!norm(d.signature) || norm(d.signature).toLocaleLowerCase() !== norm(d.declaredBy).toLocaleLowerCase()) errs.push('signature')
  if (d.expiresAt != null && !(d.expiresAt > now)) errs.push('expiresAt')
  return errs
}

// ── registry ────────────────────────────────────────────────────────────

export interface ConsentStorage {
  load(): ConsentRecord[]
  save(records: ConsentRecord[]): void
}

const STORAGE_KEY = 'cc:consent:v1'

export const localConsentStorage: ConsentStorage = {
  load() {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null
      const v: unknown = raw ? JSON.parse(raw) : []
      return Array.isArray(v) ? v.filter(isRecordLike) : []
    } catch {
      return []
    }
  },
  save(records) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(records))
    } catch {
      /* storage full or disabled: the gate then simply refuses next time */
    }
  },
}

export function memoryConsentStorage(initial: ConsentRecord[] = []): ConsentStorage {
  let list = [...initial]
  return { load: () => [...list], save: (r) => void (list = [...r]) }
}

function isRecordLike(v: unknown): v is ConsentRecord {
  const r = v as ConsentRecord
  return !!r && typeof r === 'object' && typeof r.id === 'string' && typeof r.fingerprint === 'string' && Array.isArray(r.features) && typeof r.createdAt === 'number'
}

export type ConsentCheck = { ok: true; record: ConsentRecord } | { ok: false; reason: Exclude<ConsentErrorReason, 'declined' | 'invalid'> }

export function createConsentRegistry(storage: ConsentStorage = localConsentStorage) {
  const listeners = new Set<() => void>()
  const emit = () => listeners.forEach((l) => l())
  let cache: ConsentRecord[] | null = null
  let sorted: ConsentRecord[] | null = null
  const all = () => (cache ??= storage.load())
  const write = (next: ConsentRecord[]) => {
    cache = next
    sorted = null
    storage.save(next)
    emit()
  }
  return {
    /** Newest first. The same array is returned until the registry changes (safe for useSyncExternalStore). */
    list: (): ConsentRecord[] => (sorted ??= [...all()].sort((a, b) => b.createdAt - a.createdAt)),
    subscribe(l: () => void) {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    /** Validate and store a declaration for `fingerprint`. Throws on an invalid declaration. */
    grant(fingerprint: string, sourceName: string, d: ConsentDeclaration, now = Date.now()): ConsentRecord {
      if (!/^[0-9a-f]{64}$/.test(fingerprint)) throw new ConsentRequiredError(d.features[0] ?? 'voice-clone', 'invalid')
      const errs = validateDeclaration(d, now)
      if (errs.length) throw Object.assign(new ConsentRequiredError(d.features[0] ?? 'voice-clone', 'invalid'), { errors: errs })
      const { signature: _sig, ...rest } = d
      const record: ConsentRecord = {
        ...rest,
        subjectName: norm(d.subjectName),
        declaredBy: norm(d.declaredBy),
        permissionEvidence: d.relation === 'third-party' ? norm(d.permissionEvidence ?? '') : undefined,
        features: [...new Set(d.features)],
        id: typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `c${now.toString(36)}${Math.random().toString(36).slice(2, 8)}`,
        fingerprint,
        sourceName: sourceName.slice(0, 200),
        createdAt: now,
      }
      write([...all(), record])
      return record
    },
    revoke(id: string, now = Date.now()): void {
      write(all().map((r) => (r.id === id && !r.revokedAt ? { ...r, revokedAt: now } : r)))
    },
    /** Delete a record entirely (the user's right to be forgotten). */
    remove(id: string): void {
      write(all().filter((r) => r.id !== id))
    },
    check(feature: SyntheticFeature, fingerprint: string, now = Date.now()): ConsentCheck {
      const forSubject = all().filter((r) => r.fingerprint === fingerprint)
      if (!forSubject.length) return { ok: false, reason: 'none' }
      const live = forSubject.filter((r) => !r.revokedAt)
      if (!live.length) return { ok: false, reason: 'revoked' }
      const current = live.filter((r) => r.expiresAt == null || r.expiresAt > now)
      if (!current.length) return { ok: false, reason: 'expired' }
      const covering = current.find((r) => r.features.includes(feature))
      return covering ? { ok: true, record: covering } : { ok: false, reason: 'feature-not-covered' }
    },
  }
}

export type ConsentRegistry = ReturnType<typeof createConsentRegistry>

/** The app-wide registry (localStorage). */
export const consentRegistry = createConsentRegistry()

/** sha-256 of a reference file (first 32 MB + size, so huge files stay fast). */
export async function fingerprintMedia(blob: Blob): Promise<string> {
  const head = new Uint8Array(await blob.slice(0, 32 * 1024 * 1024).arrayBuffer())
  const size = new TextEncoder().encode(`:${blob.size}`)
  const all = new Uint8Array(head.byteLength + size.byteLength)
  all.set(head)
  all.set(size, head.byteLength)
  const d = await crypto.subtle.digest('SHA-256', all.buffer)
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

// ── the gate ────────────────────────────────────────────────────────────

export interface ConsentPrompt {
  feature: SyntheticFeature
  fingerprint: string
  sourceName: string
  /** Why the existing consent did not apply (to explain in the dialog). */
  reason: 'none' | 'revoked' | 'expired' | 'feature-not-covered'
}

/** Shows the consent dialog; resolves with a declaration, or null when the user cancels. */
export type ConsentPrompter = (prompt: ConsentPrompt) => Promise<ConsentDeclaration | null>

let prompter: ConsentPrompter | null = null

/** The UI registers the dialog here (ConsentDialog does this on mount). */
export function setConsentPrompter(p: ConsentPrompter | null): void {
  prompter = p
}

/**
 * Run a synthetic-likeness feature only with valid consent for this exact face / voice.
 * Prompts once when consent is missing; refuses (throws ConsentRequiredError) when the user
 * cancels, the declaration is invalid, or no dialog is available (CLI, MCP, tests).
 */
export async function guardSynthetic<T>(
  feature: SyntheticFeature,
  subject: { blob?: Blob; fingerprint?: string; name: string },
  run: (record: ConsentRecord) => Promise<T>,
  opts: { registry?: ConsentRegistry; prompt?: ConsentPrompter | null } = {},
): Promise<T> {
  const registry = opts.registry ?? consentRegistry
  const fingerprint = subject.fingerprint ?? (subject.blob ? await fingerprintMedia(subject.blob) : '')
  if (!fingerprint) throw new ConsentRequiredError(feature, 'invalid')
  const existing = registry.check(feature, fingerprint)
  if (existing.ok) return run(existing.record)
  const ask = opts.prompt === undefined ? prompter : opts.prompt
  if (!ask) throw new ConsentRequiredError(feature, existing.reason)
  const declaration = await ask({ feature, fingerprint, sourceName: subject.name, reason: existing.reason })
  if (!declaration) throw new ConsentRequiredError(feature, 'declined')
  if (!declaration.features.includes(feature)) throw new ConsentRequiredError(feature, 'feature-not-covered')
  const record = registry.grant(fingerprint, subject.name, declaration)
  return run(record)
}
