import { describe, expect, it } from 'vitest'
import { createObjectUrl, isObjectUrl, setMediaSource } from './object-url'
import { isIdRequest, isStringArray } from './worker-message'

describe('object URLs', () => {
  it('recognises only blob: URLs without HTML metacharacters', () => {
    expect(isObjectUrl('blob:http://localhost/0b7c1b9e-3d1c-4f55-9e0a-6a3a9e4a1f7b')).toBe(true)
    expect(isObjectUrl('javascript:alert(1)')).toBe(false)
    expect(isObjectUrl('https://example.com/a.mp4')).toBe(false)
    expect(isObjectUrl('blob:x"><img src=x onerror=alert(1)>')).toBe(false)
    expect(isObjectUrl(42)).toBe(false)
  })

  it('mints URLs only for real Blobs', () => {
    expect(() => createObjectUrl('blob:fake' as unknown as Blob)).toThrow(TypeError)
  })

  it('refuses non-object URLs as media sources', () => {
    const v = document.createElement('video')
    expect(() => setMediaSource(v, 'javascript:alert(1)')).toThrow(TypeError)
    expect(() => setMediaSource(v, 'https://example.com/x.mp4')).toThrow(TypeError)
    expect(v.getAttribute('src')).toBeNull()
    setMediaSource(v, 'blob:http://localhost/abc')
    expect(v.getAttribute('src')).toBe('blob:http://localhost/abc')
    // Real object URLs pass through unchanged.
    const real = 'blob:https://aniruddhaadak80.github.io/0b7c1b9e-3d1c-4f55-9e0a-6a3a9e4a1f7b'
    setMediaSource(v, real)
    expect(v.getAttribute('src')).toBe(real)
  })
})

describe('worker message guards', () => {
  it('checks id and type', () => {
    expect(isIdRequest({ id: 1, type: 'load' }, ['load'])).toBe(true)
    expect(isIdRequest({ id: '1', type: 'load' }, ['load'])).toBe(false)
    expect(isIdRequest({ id: 1, type: 'other' }, ['load'])).toBe(false)
    expect(isIdRequest(null, ['load'])).toBe(false)
    expect(isIdRequest([1], ['load'])).toBe(false)
  })
  it('checks string arrays', () => {
    expect(isStringArray(['a', 'b'])).toBe(true)
    expect(isStringArray(['a', 1])).toBe(false)
  })
})
