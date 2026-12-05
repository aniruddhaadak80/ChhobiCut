import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  checkStorageHeadroom,
  getStorageHealth,
  isQuotaError,
  onStorageWarning,
  reportStorageError,
  reportStorageOk,
  resetStorageHealth,
} from '../storage-health'

afterEach(() => resetStorageHealth())

describe('storage health', () => {
  it('recognises quota errors from every engine', () => {
    expect(isQuotaError(Object.assign(new Error('x'), { name: 'QuotaExceededError' }))).toBe(true)
    expect(isQuotaError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' })).toBe(true)
    expect(isQuotaError({ name: 'UnknownError', message: 'The disk is full' })).toBe(true)
    expect(isQuotaError({ name: 'AbortError', inner: { name: 'QuotaExceededError' } })).toBe(true)
    expect(isQuotaError(new Error('network down'))).toBe(false)
    expect(isQuotaError(null)).toBe(false)
    expect(isQuotaError('quota')).toBe(false)
  })

  it('goes full on a quota error, warns once, and recovers on the next save', () => {
    const warn = vi.fn()
    const off = onStorageWarning(warn)
    expect(reportStorageError(new Error('boom'))).toBe(false)
    expect(getStorageHealth()).toBe('ok')
    expect(reportStorageError({ name: 'QuotaExceededError' })).toBe(true)
    expect(reportStorageError({ name: 'QuotaExceededError' })).toBe(true)
    expect(getStorageHealth()).toBe('full')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith('full')
    reportStorageOk()
    expect(getStorageHealth()).toBe('ok')
    off()
  })

  it('flags low storage above 90% of the quota', async () => {
    expect(await checkStorageHeadroom(async () => ({ usage: 50, quota: 100 }))).toBe('ok')
    expect(await checkStorageHeadroom(async () => ({ usage: 95, quota: 100 }))).toBe('low')
    expect(await checkStorageHeadroom(async () => ({ usage: 10, quota: 100 }))).toBe('ok')
    expect(await checkStorageHeadroom(async () => Promise.reject(new Error('no')))).toBe('ok')
    expect(await checkStorageHeadroom(undefined)).toBe('ok')
  })

  it('does not downgrade full to low', async () => {
    reportStorageError({ name: 'QuotaExceededError' })
    expect(await checkStorageHeadroom(async () => ({ usage: 95, quota: 100 }))).toBe('full')
  })
})
