import { afterEach, describe, expect, it, vi } from 'vitest'
import { score } from './palette'
import { copyName } from './projects'
import { dismissToast, toast, useToasts } from './toast'
import { renderHook, act } from '@testing-library/react'

describe('command palette scoring', () => {
  it('ranks prefix > substring > subsequence and rejects non-matches', () => {
    const prefix = score('exp', 'Export video')
    const inner = score('vid', 'Export video')
    const subseq = score('epv', 'Export video')
    expect(prefix).toBeGreaterThan(inner)
    expect(inner).toBeGreaterThan(subseq)
    expect(subseq).toBeGreaterThan(0)
    expect(score('zzz', 'Export video')).toBe(0)
    expect(score('', 'anything')).toBe(1)
  })
})

describe('copyName', () => {
  it('adds (copy), then numbers further copies, and never nests', () => {
    expect(copyName('Clip', [], 'copy')).toBe('Clip (copy)')
    expect(copyName('Clip', ['Clip (copy)'], 'copy')).toBe('Clip (copy 2)')
    expect(copyName('Clip (copy)', ['Clip (copy)', 'Clip (copy 2)'], 'copy')).toBe('Clip (copy 3)')
  })
})

describe('toasts', () => {
  afterEach(() => vi.useRealTimers())
  it('stacks at most three and auto-dismisses', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useToasts())
    act(() => {
      for (let i = 0; i < 5; i++) toast(`t${i}`)
    })
    expect(result.current.map((t) => t.message)).toEqual(['t2', 't3', 't4'])
    act(() => vi.advanceTimersByTime(5000))
    expect(result.current).toEqual([])
  })
  it('keeps an action toast until dismissed or timed out', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useToasts())
    let id = 0
    act(() => {
      id = toast('Deleted', { action: { label: 'Undo', run: () => undefined } })
    })
    act(() => vi.advanceTimersByTime(4000))
    expect(result.current).toHaveLength(1)
    act(() => dismissToast(id))
    expect(result.current).toHaveLength(0)
  })
})
