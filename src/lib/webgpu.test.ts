import { afterEach, describe, expect, it, vi } from 'vitest'
import { hasWebGPU } from './webgpu'

const setGpu = (gpu: unknown) => Object.defineProperty(globalThis.navigator, 'gpu', { value: gpu, configurable: true })

afterEach(() => {
  setGpu(undefined)
  vi.useRealTimers()
})

describe('hasWebGPU', () => {
  it('is false without navigator.gpu', async () => {
    setGpu(undefined)
    expect(await hasWebGPU()).toBe(false)
  })
  it('is true when an adapter comes back and false for null or a throw', async () => {
    setGpu({ requestAdapter: async () => ({}) })
    expect(await hasWebGPU()).toBe(true)
    setGpu({ requestAdapter: async () => null })
    expect(await hasWebGPU()).toBe(false)
    setGpu({ requestAdapter: async () => Promise.reject(new Error('blocked')) })
    expect(await hasWebGPU()).toBe(false)
  })
  it('gives up on an adapter request that never settles', async () => {
    vi.useFakeTimers()
    setGpu({ requestAdapter: () => new Promise(() => undefined) })
    const p = hasWebGPU(1000)
    await vi.advanceTimersByTimeAsync(1001)
    expect(await p).toBe(false)
  })
})
