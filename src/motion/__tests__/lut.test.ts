import { describe, expect, it } from 'vitest'
import { identityLut, LutParseError, MAX_LUT_SIZE, packLut, parseCube, resampleLut, sampleLut, unpackLut } from '../lut'

function cube3(size: number, fn: (r: number, g: number, b: number) => [number, number, number], header = ''): string {
  const lines = [`TITLE "Test LUT"`, header, `LUT_3D_SIZE ${size}`]
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) lines.push(fn(r / (size - 1), g / (size - 1), b / (size - 1)).map((v) => v.toFixed(6)).join(' '))
  return lines.join('\n')
}

describe('.cube parsing', () => {
  it('parses a 3D LUT with title, comments and CRLF line endings', () => {
    const text = `# comment\r\n${cube3(2, (r, g, b) => [r, g, b]).replace(/\n/g, '\r\n')}\r\n`
    const lut = parseCube(text)
    expect(lut.size).toBe(2)
    expect(lut.title).toBe('Test LUT')
    expect(lut.data.length).toBe(2 * 2 * 2 * 3)
    // Red changes fastest: entry 1 is (1, 0, 0).
    expect([...lut.data.slice(3, 6)]).toEqual([1, 0, 0])
  })

  it('samples with trilinear interpolation', () => {
    const lut = parseCube(cube3(3, (r, g, b) => [1 - r, g * g, b]))
    const out: [number, number, number] = [0, 0, 0]
    sampleLut(lut, 0.25, 0.5, 0.75, out)
    expect(out[0]).toBeCloseTo(0.75, 5)
    expect(out[1]).toBeCloseTo(0.25, 5) // g² at the lattice point 0.5
    expect(out[2]).toBeCloseTo(0.75, 5)
    // Clamped outside 0..1.
    sampleLut(lut, -1, 2, 0.5, out)
    expect(out[0]).toBeCloseTo(1, 5)
    expect(out[1]).toBeCloseTo(1, 5)
  })

  it('expands a 1D LUT into an equivalent 3D LUT', () => {
    const lines = ['LUT_1D_SIZE 3', '0 0 0', '0.25 0.5 0.75', '1 1 1']
    const lut = parseCube(lines.join('\n'))
    expect(lut.size).toBe(33)
    const out: [number, number, number] = [0, 0, 0]
    sampleLut(lut, 0.5, 0.5, 0.5, out)
    expect(out[0]).toBeCloseTo(0.25, 2)
    expect(out[1]).toBeCloseTo(0.5, 2)
    expect(out[2]).toBeCloseTo(0.75, 2)
  })

  it('honours DOMAIN_MIN / DOMAIN_MAX', () => {
    // Domain 0..2: the input 1.0 sits in the middle of the table.
    const text = cube3(3, (r, g, b) => [r, g, b], 'DOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2')
    const lut = parseCube(text)
    const out: [number, number, number] = [0, 0, 0]
    sampleLut(lut, 1, 0.5, 0, out)
    expect(out[0]).toBeCloseTo(0.5, 4)
    expect(out[1]).toBeCloseTo(0.25, 4)
  })

  it('rejects malformed files with a clear error', () => {
    expect(() => parseCube('0 0 0')).toThrow(LutParseError)
    expect(() => parseCube('LUT_3D_SIZE 2\n0 0 0')).toThrow(/Expected 8 entries/)
    expect(() => parseCube('LUT_3D_SIZE 2\n0 0 zero')).toThrow(/three numbers|Expected/)
    expect(() => parseCube(`LUT_3D_SIZE ${MAX_LUT_SIZE + 1}`)).toThrow(/larger/)
    expect(() => parseCube('LUT_3D_SIZE 1')).toThrow(/invalid/)
    expect(() => parseCube('LUT_1D_SIZE 2\nLUT_3D_SIZE 2')).toThrow(/not both/)
    expect(() => parseCube(cube3(2, (r, g, b) => [r, g, b], 'DOMAIN_MIN 1 1 1\nDOMAIN_MAX 0 0 0'))).toThrow(/DOMAIN_MAX/)
  })

  it('resamples and round-trips through project storage within 16-bit precision', () => {
    const big = parseCube(cube3(65, (r, g, b) => [Math.sqrt(r), g, b * 0.5]))
    const stored = packLut(big, 'Big')
    expect(stored.size).toBe(33)
    const back = unpackLut(stored)
    const a: [number, number, number] = [0, 0, 0]
    const b: [number, number, number] = [0, 0, 0]
    for (const p of [0, 0.13, 0.5, 0.77, 1]) {
      sampleLut(big, p, p, p, a)
      sampleLut(back, p, p, p, b)
      for (let c = 0; c < 3; c++) expect(Math.abs(a[c] - b[c])).toBeLessThan(0.01)
    }
    expect(() => unpackLut({ ...stored, data: stored.data.slice(0, 100) })).toThrow(LutParseError)
  })

  it('identity stays identity when resampled', () => {
    const id = resampleLut(identityLut(17), 9)
    const out: [number, number, number] = [0, 0, 0]
    sampleLut(id, 0.31, 0.62, 0.93, out)
    expect(out[0]).toBeCloseTo(0.31, 5)
    expect(out[1]).toBeCloseTo(0.62, 5)
    expect(out[2]).toBeCloseTo(0.93, 5)
  })
})
