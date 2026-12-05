import { InputLimitError, LIMITS } from './limits'

/**
 * Remote imports (sample media, shared caption files, LUTs, style packs) may only come from the
 * app's own origin or a short allowlist of well-known public hosts, over HTTPS, without
 * credentials in the URL. Everything else is refused before any request is made, so a crafted
 * link can never make the app talk to a private network address or an arbitrary server.
 */
export const REMOTE_IMPORT_HOSTS: readonly string[] = [
  'huggingface.co',
  'cdn-lfs.huggingface.co',
  'cdn-lfs-us-1.huggingface.co',
  'raw.githubusercontent.com',
  'objects.githubusercontent.com',
  'media.githubusercontent.com',
]

export class ImportUrlError extends Error {
  override name = 'ImportUrlError'
}

export interface UrlPolicy {
  /** The app origin; same-origin URLs are always allowed (default: `location.origin` in a browser). */
  origin?: string
  /** Extra hosts to allow on top of `REMOTE_IMPORT_HOSTS`. */
  hosts?: readonly string[]
}

function appOrigin(policy?: UrlPolicy): string | undefined {
  if (policy?.origin) return policy.origin
  return typeof location !== 'undefined' && /^https?:$/.test(location.protocol) ? location.origin : undefined
}

// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\u0000-\u001f\u007f\\]/

/**
 * Resolve and check an import URL. Returns the parsed URL or throws `ImportUrlError`.
 * Relative URLs resolve against the app origin.
 */
export function checkImportUrl(raw: string, policy?: UrlPolicy): URL {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) throw new ImportUrlError('Invalid URL')
  // Control characters and backslashes are folded in surprising ways by URL parsers: refuse them.
  if (UNSAFE_CHARS.test(raw)) throw new ImportUrlError('Invalid URL')
  const origin = appOrigin(policy)
  let url: URL
  try {
    url = origin ? new URL(raw, origin) : new URL(raw)
  } catch {
    throw new ImportUrlError('Invalid URL')
  }
  if (url.username || url.password) throw new ImportUrlError('URLs with credentials are not allowed')
  if (origin && url.origin === new URL(origin).origin) return url
  if (url.protocol !== 'https:') throw new ImportUrlError('Only https:// links can be imported')
  if (url.port) throw new ImportUrlError('This host is not allowed for imports')
  const host = url.hostname.toLowerCase()
  const allowed = [...REMOTE_IMPORT_HOSTS, ...(policy?.hosts ?? [])].map((h) => h.toLowerCase())
  if (!allowed.includes(host)) throw new ImportUrlError(`${host} is not on the import allowlist`)
  return url
}

export function isAllowedImportUrl(raw: string, policy?: UrlPolicy): boolean {
  try {
    checkImportUrl(raw, policy)
    return true
  } catch {
    return false
  }
}

export interface FetchImportOptions {
  maxBytes?: number
  policy?: UrlPolicy
  signal?: AbortSignal
}

/**
 * Fetch an allowlisted URL and read at most `maxBytes` of it. A redirect is accepted only when
 * the final URL is still allowed; cookies are never sent cross-origin.
 */
export async function fetchImport(raw: string, opts: FetchImportOptions = {}): Promise<Blob> {
  const url = checkImportUrl(raw, opts.policy)
  const res = await fetch(url, { credentials: 'same-origin', redirect: 'follow', signal: opts.signal })
  if (res.url) checkImportUrl(res.url, opts.policy)
  if (!res.ok) throw new ImportUrlError(`Download failed (${res.status})`)
  const max = opts.maxBytes ?? LIMITS.remoteBytes
  const declared = Number(res.headers.get('content-length') ?? NaN)
  if (Number.isFinite(declared) && declared > max) throw new InputLimitError('The download is too large')
  const type = res.headers.get('content-type') ?? ''
  if (!res.body) {
    const blob = await res.blob()
    if (blob.size > max) throw new InputLimitError('The download is too large')
    return blob
  }
  const reader = res.body.getReader()
  const parts: BlobPart[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      void reader.cancel()
      throw new InputLimitError('The download is too large')
    }
    parts.push(value as Uint8Array<ArrayBuffer>)
  }
  return new Blob(parts, { type })
}

export async function fetchImportText(raw: string, opts: FetchImportOptions = {}): Promise<string> {
  return (await fetchImport(raw, opts)).text()
}
