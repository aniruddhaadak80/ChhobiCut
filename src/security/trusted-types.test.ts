import { describe, expect, it, vi } from 'vitest'
import { installTrustedTypesPolicy, isAllowedScriptUrl, policyRules, TrustedTypesViolation } from './trusted-types'

const BASE = 'https://aniruddhaadak80.github.io/ChhobiCut/'

describe('isAllowedScriptUrl', () => {
  it.each([
    './assets/export.worker-abc.js',
    '/ChhobiCut/sw.js',
    'https://aniruddhaadak80.github.io/ChhobiCut/assets/vision_wasm_internal.js',
    'blob:https://aniruddhaadak80.github.io/2b7c3f40-1111-4a4a-9c9c-0123456789ab',
  ])('allows same-origin %s', (url) => {
    expect(isAllowedScriptUrl(url, BASE)).toBe(true)
  })

  it.each([
    'https://evil.example/x.js',
    '//evil.example/x.js',
    'https://aniruddhaadak80.github.io.evil.example/x.js',
    'http://aniruddhaadak80.github.io/ChhobiCut/x.js',
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/javascript,alert(1)',
    'blob:https://evil.example/2b7c3f40-1111-4a4a-9c9c-0123456789ab',
    'https://huggingface.co/model.js',
    'filesystem:https://aniruddhaadak80.github.io/temporary/x.js',
    '',
    `./${'a'.repeat(5000)}.js`,
  ])('refuses %s', (url) => {
    expect(isAllowedScriptUrl(url, BASE)).toBe(false)
  })

  it('refuses everything from an opaque origin', () => {
    expect(isAllowedScriptUrl('./x.js', 'data:text/html,hi')).toBe(false)
  })

  it('allows localhost only when the app itself is on that origin', () => {
    expect(isAllowedScriptUrl('http://localhost:4173/assets/a.js', 'http://localhost:4173/')).toBe(true)
    expect(isAllowedScriptUrl('http://localhost:11434/a.js', 'http://localhost:4173/')).toBe(false)
  })
})

describe('policyRules', () => {
  const rules = policyRules(() => BASE)

  it('never turns a string into HTML', () => {
    expect(() => rules.createHTML('<img src=x onerror=alert(1)>')).toThrow(TrustedTypesViolation)
    expect(() => rules.createHTML('plain caption text')).toThrow(TrustedTypesViolation)
  })

  it('never turns a string into script', () => {
    expect(() => rules.createScript('alert(1)')).toThrow(TrustedTypesViolation)
  })

  it('passes same-origin script URLs through unchanged and refuses others', () => {
    expect(rules.createScriptURL('./assets/a.js')).toBe('./assets/a.js')
    expect(() => rules.createScriptURL('https://evil.example/a.js')).toThrow(/blocked script URL/)
  })

  it('keeps long values out of the error message', () => {
    expect(() => rules.createHTML('<b>'.repeat(100))).toThrow(TrustedTypesViolation)
    try {
      rules.createHTML('<b>'.repeat(100))
    } catch (e) {
      expect((e as Error).message.length).toBeLessThan(140)
    }
  })
})

describe('installTrustedTypesPolicy', () => {
  it('is a no-op without Trusted Types', () => {
    expect(installTrustedTypesPolicy({})).toBe(false)
  })

  it('creates the default policy once', () => {
    const createPolicy = vi.fn()
    expect(installTrustedTypesPolicy({ trustedTypes: { createPolicy } })).toBe(true)
    expect(createPolicy).toHaveBeenCalledWith('default', expect.objectContaining({ createScriptURL: expect.any(Function) }))
    expect(installTrustedTypesPolicy({ trustedTypes: { createPolicy, defaultPolicy: {} } })).toBe(true)
    expect(createPolicy).toHaveBeenCalledTimes(1)
  })
})
