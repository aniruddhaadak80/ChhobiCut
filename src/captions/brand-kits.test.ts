import { beforeEach, describe, expect, it } from 'vitest'
import { _resetKitCache, deleteKit, kitFile, kitFileName, listKits, parseKitFile, sanitizeBrand, saveKit } from './brand-kits'
import { familyFromFileName, fontFaceCss, sniffFontFormat, uniqueFamily, bytesToBase64, base64ToBytes } from './custom-fonts'
import { _resetFavorites, getFavorites, toggleFavorite } from './favorites'
import { DEFAULT_BRAND } from './types'

beforeEach(() => {
  localStorage.clear()
  _resetKitCache()
  _resetFavorites()
})

describe('brand kit files', () => {
  it('round-trips a kit through JSON', () => {
    const brand = { ...DEFAULT_BRAND, textColor: '#ffffff', activeColor: '#facc15', positionY: 0.6, positionX: 0.4, scale: 1.2 }
    const file = kitFile([{ name: 'Studio', styleId: 'hormozi-box', brand }])
    const res = parseKitFile(JSON.stringify(file))
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.kits[0].name).toBe('Studio')
    expect(res.kits[0].styleId).toBe('hormozi-box')
    expect(res.kits[0].brand).toEqual({ ...brand, showSafeZone: false })
  })

  it('accepts a bare brand object and clamps / drops bad values', () => {
    const res = parseKitFile(JSON.stringify({ positionY: 7, scale: -3, textColor: 'url(javascript:alert(1))', safeZone: 'myspace', fontFamily: 'x'.repeat(500) }))
    expect(res.ok).toBe(true)
    if (!res.ok) return
    const b = res.kits[0].brand
    expect(b.positionY).toBe(0.95)
    expect(b.scale).toBe(0.5)
    expect(b.textColor).toBeNull()
    expect(b.safeZone).toBe(DEFAULT_BRAND.safeZone)
    expect(b.fontFamily).toBeNull()
  })

  it('rejects junk', () => {
    expect(parseKitFile('not json')).toEqual({ ok: false, error: 'json' })
    expect(parseKitFile('[1,2]')).toEqual({ ok: false, error: 'kind' })
    expect(parseKitFile(JSON.stringify({ kind: 'chhobicut/brand-kit', kits: [] }))).toEqual({ ok: false, error: 'empty' })
  })

  it('keeps embedded fonts that look like base64 only', () => {
    const res = parseKitFile(
      JSON.stringify({
        kind: 'chhobicut/brand-kit',
        version: 1,
        kits: [{ name: 'A', brand: {}, fonts: [{ family: 'Brand', fileName: 'b.woff2', data: 'd09GMgAB' }, { family: 'Bad', data: '<script>' }] }],
      }),
    )
    expect(res.ok && res.kits[0].fonts).toEqual([{ family: 'Brand', fileName: 'b.woff2', data: 'd09GMgAB' }])
  })

  it('sanitizes unknown input into a valid brand kit', () => {
    expect(sanitizeBrand(null)).toEqual({ ...DEFAULT_BRAND })
  })

  it('makes safe file names', () => {
    expect(kitFileName('My Brand / 2025!')).toBe('my-brand-2025.ockit.json')
    expect(kitFileName('')).toBe('brand-kit.ockit.json')
  })
})

describe('saved kits', () => {
  it('saves, replaces by name, lists newest first and deletes', () => {
    const a = saveKit({ name: 'One', brand: DEFAULT_BRAND })
    saveKit({ name: 'Two', brand: DEFAULT_BRAND })
    saveKit({ name: 'one', brand: { ...DEFAULT_BRAND, scale: 1.5 } })
    _resetKitCache()
    const kits = listKits()
    expect(kits.map((k) => k.name)).toEqual(['one', 'Two'])
    expect(kits[0].id).toBe(a.id)
    expect(kits[0].brand.scale).toBe(1.5)
    deleteKit(a.id)
    expect(listKits().map((k) => k.name)).toEqual(['Two'])
  })
})

describe('custom fonts', () => {
  it('sniffs font formats from magic bytes', () => {
    const b = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)))
    expect(sniffFontFormat(b('wOF2xxxx'))).toBe('woff2')
    expect(sniffFontFormat(b('wOFFxxxx'))).toBe('woff')
    expect(sniffFontFormat(b('OTTOxxxx'))).toBe('opentype')
    expect(sniffFontFormat(new Uint8Array([0, 1, 0, 0, 9]))).toBe('truetype')
    expect(sniffFontFormat(b('%PDF'))).toBeNull()
    expect(sniffFontFormat(new Uint8Array([1]))).toBeNull()
  })

  it('derives readable, unique family names', () => {
    expect(familyFromFileName('MyBrand-Bold_v2.woff2')).toBe('MyBrand Bold v2')
    expect(familyFromFileName('".ttf')).toBe('Custom font')
    expect(uniqueFamily('Anton', ['anton', 'Anton 2'])).toBe('Anton 3')
    expect(uniqueFamily('Fresh', ['Anton'])).toBe('Fresh')
  })

  it('writes a weight-range @font-face rule without breaking out of the string', () => {
    const css = fontFaceCss('Evil"} body{', 'blob:x', 'woff2')
    expect(css).toContain('font-family:"Evil} body{"')
    expect(css).toContain('font-weight:100 900')
    expect(css).toContain('format("woff2")')
  })

  it('base64 round-trips bytes', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 255, 128])
    expect(new Uint8Array(base64ToBytes(bytesToBase64(bytes.buffer)))).toEqual(bytes)
  })
})

describe('favourites', () => {
  it('toggles and persists', () => {
    toggleFavorite('wave')
    toggleFavorite('cinema')
    toggleFavorite('wave')
    _resetFavorites()
    expect([...getFavorites()]).toEqual(['cinema'])
  })
})
