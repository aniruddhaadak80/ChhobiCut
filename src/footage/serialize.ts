/**
 * Footage index files (`*.footage.json`): vectors as base64 little-endian float32, validated with
 * zod and hard size caps before anything is decoded, so a hostile or corrupt file cannot
 * exhaust memory or smuggle odd values into the ranking.
 */
import { z } from 'zod'
import { mediaRefSchema } from '../nle/schema'
import { normalize } from './search'
import { FOOTAGE_LIMITS, type FootageIndex } from './types'

export const FOOTAGE_FORMAT = 'chhobicut.footage'
export const FOOTAGE_VERSION = 1

const b64 = z.string().max(Math.ceil((FOOTAGE_LIMITS.maxDim * 4 * 4) / 3) + 8).regex(/^[A-Za-z0-9+/]*={0,2}$/)

const fileSchema = z
  .object({
    format: z.literal(FOOTAGE_FORMAT),
    version: z.literal(FOOTAGE_VERSION),
    model: z.string().min(1).max(200),
    dim: z.number().int().min(FOOTAGE_LIMITS.minDim).max(FOOTAGE_LIMITS.maxDim),
    clips: z
      .array(
        z
          .object({
            media: mediaRefSchema,
            path: z.string().max(4096).optional(),
            fingerprint: z.string().max(200).optional(),
            frames: z.array(z.object({ t: z.number().finite().min(0).max(1e6), v: b64 }).strict()).max(FOOTAGE_LIMITS.maxFramesPerClip),
          })
          .strict(),
      )
      .max(FOOTAGE_LIMITS.maxClips),
  })
  .strict()

export class FootageFileError extends Error {
  override name = 'FootageFileError'
}

function toB64(v: Float32Array): string {
  const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength)
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

function fromB64(s: string, dim: number): Float32Array {
  const bin = atob(s)
  if (bin.length !== dim * 4) throw new FootageFileError(`vector has ${bin.length / 4} values, expected ${dim}`)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  const v = new Float32Array(bytes.buffer)
  for (const x of v) if (!Number.isFinite(x)) throw new FootageFileError('vector holds a non-finite value')
  return normalize(v)
}

export function serializeFootage(index: FootageIndex): string {
  return JSON.stringify({
    format: FOOTAGE_FORMAT,
    version: FOOTAGE_VERSION,
    model: index.model,
    dim: index.dim,
    clips: index.clips.map((c) => ({ media: c.media, ...(c.path ? { path: c.path } : {}), ...(c.fingerprint ? { fingerprint: c.fingerprint } : {}), frames: c.frames.map((f) => ({ t: f.t, v: toB64(f.v) })) })),
  })
}

/** Parse and validate an index file. Throws FootageFileError with a readable message. */
export function parseFootage(text: string): FootageIndex {
  if (text.length > 80 * 1024 * 1024) throw new FootageFileError('Footage index is larger than 80 MB')
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new FootageFileError('Footage index is not valid JSON')
  }
  const r = fileSchema.safeParse(raw)
  if (!r.success) throw new FootageFileError(`Invalid footage index: ${r.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
  const total = r.data.clips.reduce((n, c) => n + c.frames.length, 0)
  if (total > FOOTAGE_LIMITS.maxFrames) throw new FootageFileError(`Footage index has ${total} frames (limit ${FOOTAGE_LIMITS.maxFrames})`)
  const ids = new Set<string>()
  for (const c of r.data.clips) {
    if (ids.has(c.media.id)) throw new FootageFileError(`Duplicate clip id ${c.media.id}`)
    ids.add(c.media.id)
  }
  return {
    model: r.data.model,
    dim: r.data.dim,
    clips: r.data.clips.map((c) => ({ ...c, frames: c.frames.map((f) => ({ t: f.t, v: fromB64(f.v, r.data.dim) })) })),
  }
}
