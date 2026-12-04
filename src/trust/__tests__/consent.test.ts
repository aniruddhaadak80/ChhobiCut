import { describe, expect, it, vi } from 'vitest'
import {
  ConsentRequiredError,
  createConsentRegistry,
  fingerprintMedia,
  guardSynthetic,
  memoryConsentStorage,
  validateDeclaration,
  type ConsentDeclaration,
} from '../consent'

const FP = 'f'.repeat(64)
const OTHER = 'e'.repeat(64)

function decl(patch: Partial<ConsentDeclaration> = {}): ConsentDeclaration {
  return {
    subjectName: 'Mita Sen',
    declaredBy: 'Mita Sen',
    relation: 'self',
    features: ['voice-clone'],
    attestations: { rights: true, adultOrGuardian: true, noDeception: true, disclose: true },
    signature: 'mita  sen',
    ...patch,
  }
}

describe('validateDeclaration', () => {
  it('accepts a complete self declaration (signature matches case/space-insensitively)', () => {
    expect(validateDeclaration(decl())).toEqual([])
  })
  it('requires every attestation, a matching signature and evidence for third parties', () => {
    const errs = validateDeclaration(
      decl({ relation: 'third-party', subjectName: 'Rina', permissionEvidence: 'ok', signature: 'someone', attestations: { rights: true, adultOrGuardian: false, noDeception: false, disclose: true } }),
    )
    expect(errs.sort()).toEqual(['adultOrGuardian', 'noDeception', 'permissionEvidence', 'signature'].sort())
    expect(validateDeclaration(decl({ features: [] }))).toContain('features')
    expect(validateDeclaration(decl({ subjectName: ' ' }))).toContain('subjectName')
    expect(validateDeclaration(decl({ expiresAt: Date.now() - 1 }))).toContain('expiresAt')
    expect(validateDeclaration(decl({ features: ['mind-control' as never] }))).toContain('features')
  })
})

describe('consent registry', () => {
  it('grants per fingerprint and feature, revokes, expires and deletes', () => {
    const reg = createConsentRegistry(memoryConsentStorage())
    expect(reg.check('voice-clone', FP)).toEqual({ ok: false, reason: 'none' })
    const now = 1_000_000
    const rec = reg.grant(FP, 'me.wav', decl({ features: ['voice-clone', 'lip-sync'], expiresAt: now + 1000 }), now)
    expect(rec).toMatchObject({ fingerprint: FP, sourceName: 'me.wav', subjectName: 'Mita Sen', createdAt: now })
    expect('signature' in rec).toBe(false)
    expect(reg.check('voice-clone', FP, now + 1)).toMatchObject({ ok: true })
    expect(reg.check('lip-sync', FP, now + 1).ok).toBe(true)
    expect(reg.check('face-swap', FP, now + 1)).toEqual({ ok: false, reason: 'feature-not-covered' })
    expect(reg.check('voice-clone', OTHER, now + 1)).toEqual({ ok: false, reason: 'none' })
    expect(reg.check('voice-clone', FP, now + 2000)).toEqual({ ok: false, reason: 'expired' })
    reg.revoke(rec.id, now + 2)
    expect(reg.check('voice-clone', FP, now + 3)).toEqual({ ok: false, reason: 'revoked' })
    expect(reg.list()).toHaveLength(1)
    reg.remove(rec.id)
    expect(reg.list()).toEqual([])
  })
  it('refuses invalid declarations and fingerprints', () => {
    const reg = createConsentRegistry(memoryConsentStorage())
    expect(() => reg.grant(FP, 'x', decl({ signature: 'nope' }))).toThrow(ConsentRequiredError)
    expect(() => reg.grant('abc', 'x', decl())).toThrow(ConsentRequiredError)
    expect(reg.list()).toEqual([])
  })
  it('keeps a stable list snapshot between changes and notifies subscribers', () => {
    const reg = createConsentRegistry(memoryConsentStorage())
    const a = reg.list()
    expect(reg.list()).toBe(a)
    const l = vi.fn()
    reg.subscribe(l)
    reg.grant(FP, 'x', decl())
    expect(l).toHaveBeenCalledTimes(1)
    expect(reg.list()).not.toBe(a)
  })
  it('persists through localStorage-like storage', () => {
    const store = memoryConsentStorage()
    createConsentRegistry(store).grant(FP, 'x', decl())
    expect(createConsentRegistry(store).check('voice-clone', FP).ok).toBe(true)
  })
})

describe('guardSynthetic', () => {
  it('refuses un-consented faces / voices when no dialog can ask (CLI, MCP, tests)', async () => {
    const reg = createConsentRegistry(memoryConsentStorage())
    const run = vi.fn(async () => 'cloned')
    await expect(guardSynthetic('voice-clone', { fingerprint: FP, name: 'stranger.wav' }, run, { registry: reg, prompt: null })).rejects.toMatchObject({
      name: 'ConsentRequiredError',
      reason: 'none',
    })
    expect(run).not.toHaveBeenCalled()
  })
  it('asks once, records the consent and runs; later runs do not ask again', async () => {
    const reg = createConsentRegistry(memoryConsentStorage())
    const prompt = vi.fn(async () => decl({ features: ['face-swap'] }))
    const run = vi.fn(async (r: { id: string }) => r.id)
    const id = await guardSynthetic('face-swap', { fingerprint: FP, name: 'me.jpg' }, run, { registry: reg, prompt })
    expect(prompt).toHaveBeenCalledWith({ feature: 'face-swap', fingerprint: FP, sourceName: 'me.jpg', reason: 'none' })
    expect(await guardSynthetic('face-swap', { fingerprint: FP, name: 'me.jpg' }, run, { registry: reg, prompt })).toBe(id)
    expect(prompt).toHaveBeenCalledTimes(1)
  })
  it('refuses when the user cancels or declares other uses', async () => {
    const reg = createConsentRegistry(memoryConsentStorage())
    const run = vi.fn(async () => 1)
    await expect(guardSynthetic('avatar', { fingerprint: FP, name: 'x' }, run, { registry: reg, prompt: async () => null })).rejects.toMatchObject({ reason: 'declined' })
    await expect(guardSynthetic('avatar', { fingerprint: FP, name: 'x' }, run, { registry: reg, prompt: async () => decl({ features: ['voice-clone'] }) })).rejects.toMatchObject({
      reason: 'feature-not-covered',
    })
    await expect(guardSynthetic('avatar', { name: 'x' }, run, { registry: reg, prompt: null })).rejects.toMatchObject({ reason: 'invalid' })
    expect(run).not.toHaveBeenCalled()
  })
  it('fingerprints media deterministically', async () => {
    const a = await fingerprintMedia(new Blob(['voice sample']))
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(await fingerprintMedia(new Blob(['voice sample']))).toBe(a)
    expect(await fingerprintMedia(new Blob(['other voice']))).not.toBe(a)
  })
})
