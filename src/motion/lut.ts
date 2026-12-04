/**
 * .cube LUT support (Adobe / Resolve "Cube LUT Specification 1.0"): parse 1D and 3D LUTs,
 * sample them with trilinear interpolation, resample to a storage size, and pack them into the
 * project as base64 uint16. Pure and DOM-free (runs in workers, the CLI and tests).
 */
import type { StoredLut } from './types'

/** A 3D LUT: `size`³ RGB triples, red changing fastest (the .cube order). */
export interface Lut3D {
  size: number
  data: Float32Array
  title?: string
}

export class LutParseError extends Error {
  override name = 'LutParseError'
}

/** Largest 3D grid we accept from a file (65 is the biggest size cameras and Resolve ship). */
export const MAX_LUT_SIZE = 65
/** Size LUTs are stored at in a project. */
export const STORED_LUT_SIZE = 33
/** Files larger than this are refused before parsing. */
export const MAX_LUT_BYTES = 16 * 1024 * 1024

const NUM = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/

/** Parse the text of a .cube file. 1D LUTs are expanded to an equivalent 33³ 3D LUT. */
export function parseCube(text: string): Lut3D {
  if (text.length > MAX_LUT_BYTES) throw new LutParseError('LUT file is too large')
  let size3 = 0
  let size1 = 0
  let title: string | undefined
  let dmin: [number, number, number] = [0, 0, 0]
  let dmax: [number, number, number] = [1, 1, 1]
  const values: number[] = []
  const lines = text.split(/\r\n|\n|\r/)
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n].trim()
    if (!line || line.startsWith('#')) continue
    const parts = line.split(/\s+/)
    const key = parts[0].toUpperCase()
    if (key === 'TITLE') {
      const m = line.match(/^TITLE\s+"?(.*?)"?$/i)
      title = m?.[1]?.slice(0, 120)
      continue
    }
    if (key === 'LUT_3D_SIZE' || key === 'LUT_1D_SIZE') {
      const v = Number(parts[1])
      if (!Number.isInteger(v) || v < 2) throw new LutParseError(`Line ${n + 1}: invalid ${key}`)
      if (key === 'LUT_3D_SIZE') {
        if (v > MAX_LUT_SIZE) throw new LutParseError(`3D LUT size ${v} is larger than ${MAX_LUT_SIZE}`)
        size3 = v
      } else {
        if (v > 65536) throw new LutParseError(`1D LUT size ${v} is too large`)
        size1 = v
      }
      continue
    }
    if (key === 'DOMAIN_MIN' || key === 'DOMAIN_MAX' || key === 'LUT_3D_INPUT_RANGE' || key === 'LUT_1D_INPUT_RANGE') {
      const nums = parts.slice(1).map(Number)
      if (nums.some((x) => !Number.isFinite(x))) throw new LutParseError(`Line ${n + 1}: invalid ${key}`)
      if (key.endsWith('INPUT_RANGE')) {
        if (nums.length !== 2) throw new LutParseError(`Line ${n + 1}: invalid ${key}`)
        dmin = [nums[0], nums[0], nums[0]]
        dmax = [nums[1], nums[1], nums[1]]
      } else {
        if (nums.length !== 3) throw new LutParseError(`Line ${n + 1}: invalid ${key}`)
        if (key === 'DOMAIN_MIN') dmin = nums as [number, number, number]
        else dmax = nums as [number, number, number]
      }
      continue
    }
    if (NUM.test(parts[0])) {
      if (parts.length < 3 || !NUM.test(parts[1]) || !NUM.test(parts[2])) throw new LutParseError(`Line ${n + 1}: expected three numbers`)
      values.push(Number(parts[0]), Number(parts[1]), Number(parts[2]))
      continue
    }
    // Unknown keywords (e.g. LUT_IN_VIDEO_RANGE) are ignored, as the spec allows.
  }
  if (!size3 && !size1) throw new LutParseError('Missing LUT_3D_SIZE or LUT_1D_SIZE')
  if (size3 && size1) throw new LutParseError('A file may hold a 1D or a 3D LUT, not both')
  for (let c = 0; c < 3; c++) if (!(dmax[c] > dmin[c])) throw new LutParseError('DOMAIN_MAX must be greater than DOMAIN_MIN')
  const expected = size3 ? size3 ** 3 * 3 : size1 * 3
  if (values.length !== expected) throw new LutParseError(`Expected ${expected / 3} entries, found ${Math.floor(values.length / 3)}`)
  const identityDomain = dmin.every((v) => v === 0) && dmax.every((v) => v === 1)

  if (size3) {
    const lut: Lut3D = { size: size3, data: Float32Array.from(values), title }
    return identityDomain ? lut : rebaseDomain(lut, dmin, dmax)
  }
  // 1D: per-channel curves, expanded into a 3D grid.
  const size = STORED_LUT_SIZE
  const data = new Float32Array(size ** 3 * 3)
  const curve = (c: number, x: number) => {
    const v = (x - dmin[c]) / (dmax[c] - dmin[c])
    const f = Math.min(1, Math.max(0, v)) * (size1 - 1)
    const i = Math.min(size1 - 2, Math.floor(f))
    const t = f - i
    return values[i * 3 + c] * (1 - t) + values[(i + 1) * 3 + c] * t
  }
  let o = 0
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        data[o++] = curve(0, r / (size - 1))
        data[o++] = curve(1, g / (size - 1))
        data[o++] = curve(2, b / (size - 1))
      }
  return { size, data, title }
}

/** A LUT whose input domain is not 0..1, re-sampled onto a 0..1 grid. */
function rebaseDomain(lut: Lut3D, dmin: number[], dmax: number[]): Lut3D {
  const size = lut.size
  const data = new Float32Array(size ** 3 * 3)
  const out: [number, number, number] = [0, 0, 0]
  let o = 0
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        const x = [r, g, b].map((v, c) => (v / (size - 1) - dmin[c]) / (dmax[c] - dmin[c]))
        sampleLut(lut, x[0], x[1], x[2], out)
        data[o++] = out[0]
        data[o++] = out[1]
        data[o++] = out[2]
      }
  return { size, data, title: lut.title }
}

/** Trilinear sample of a LUT at r, g, b in 0..1 (clamped). Writes into `out`. */
export function sampleLut(lut: Lut3D, r: number, g: number, b: number, out: [number, number, number]): [number, number, number] {
  const n = lut.size
  const m = n - 1
  const fr = (r <= 0 ? 0 : r >= 1 ? 1 : r) * m
  const fg = (g <= 0 ? 0 : g >= 1 ? 1 : g) * m
  const fb = (b <= 0 ? 0 : b >= 1 ? 1 : b) * m
  const r0 = Math.min(m - 1, Math.floor(fr))
  const g0 = Math.min(m - 1, Math.floor(fg))
  const b0 = Math.min(m - 1, Math.floor(fb))
  const tr = fr - r0
  const tg = fg - g0
  const tb = fb - b0
  const d = lut.data
  const i000 = ((b0 * n + g0) * n + r0) * 3
  const i100 = i000 + 3
  const i010 = i000 + n * 3
  const i110 = i010 + 3
  const i001 = i000 + n * n * 3
  const i101 = i001 + 3
  const i011 = i001 + n * 3
  const i111 = i011 + 3
  for (let c = 0; c < 3; c++) {
    const c00 = d[i000 + c] * (1 - tr) + d[i100 + c] * tr
    const c10 = d[i010 + c] * (1 - tr) + d[i110 + c] * tr
    const c01 = d[i001 + c] * (1 - tr) + d[i101 + c] * tr
    const c11 = d[i011 + c] * (1 - tr) + d[i111 + c] * tr
    const c0 = c00 * (1 - tg) + c10 * tg
    const c1 = c01 * (1 - tg) + c11 * tg
    out[c] = c0 * (1 - tb) + c1 * tb
  }
  return out
}

/** The same LUT on a different grid size. */
export function resampleLut(lut: Lut3D, size: number): Lut3D {
  if (lut.size === size) return lut
  const data = new Float32Array(size ** 3 * 3)
  const out: [number, number, number] = [0, 0, 0]
  let o = 0
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        sampleLut(lut, r / (size - 1), g / (size - 1), b / (size - 1), out)
        data[o++] = out[0]
        data[o++] = out[1]
        data[o++] = out[2]
      }
  return { size, data, title: lut.title }
}

export function identityLut(size = STORED_LUT_SIZE): Lut3D {
  const data = new Float32Array(size ** 3 * 3)
  let o = 0
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        data[o++] = r / (size - 1)
        data[o++] = g / (size - 1)
        data[o++] = b / (size - 1)
      }
  return { size, data }
}

// ── storage ─────────────────────────────────────────────────────────────

function toBase64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

function fromBase64(s: string): Uint8Array {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** Pack a LUT for the project file (values clamped to 0..1, 16-bit). */
export function packLut(lut: Lut3D, name: string): StoredLut {
  const small = lut.size > STORED_LUT_SIZE ? resampleLut(lut, STORED_LUT_SIZE) : lut
  const u16 = new Uint16Array(small.data.length)
  for (let i = 0; i < u16.length; i++) u16[i] = Math.round(Math.min(1, Math.max(0, small.data[i])) * 65535)
  const bytes = new Uint8Array(u16.length * 2)
  for (let i = 0; i < u16.length; i++) {
    bytes[i * 2] = u16[i] & 0xff
    bytes[i * 2 + 1] = u16[i] >> 8
  }
  return { name: name.slice(0, 120), size: small.size, data: toBase64(bytes) }
}

/** Unpack a stored LUT; throws on corrupt data. */
export function unpackLut(s: StoredLut): Lut3D {
  if (!Number.isInteger(s.size) || s.size < 2 || s.size > MAX_LUT_SIZE) throw new LutParseError('Invalid stored LUT size')
  const bytes = fromBase64(s.data)
  const n = s.size ** 3 * 3
  if (bytes.length !== n * 2) throw new LutParseError('Stored LUT data has the wrong length')
  const data = new Float32Array(n)
  for (let i = 0; i < n; i++) data[i] = (bytes[i * 2] | (bytes[i * 2 + 1] << 8)) / 65535
  return { size: s.size, data, title: s.name }
}
