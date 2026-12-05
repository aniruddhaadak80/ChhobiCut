import { describe, expect, it, vi } from 'vitest'
import { guardPeer, sanitizePresence, sanitizeName } from '../session'
import { changedAreas } from '../history'
import { createProject } from '../../state/project'

function fakePeer() {
  const ls: ((d: Uint8Array) => void)[] = []
  return {
    destroyed: false,
    listeners: () => [...ls],
    removeAllListeners: () => void ls.splice(0),
    on: (_: 'data', fn: (d: Uint8Array) => void) => void ls.push(fn),
    emit: (d: Uint8Array) => ls.forEach((l) => l(d)),
    destroy() {
      this.destroyed = true
    },
  }
}

describe('guardPeer', () => {
  it('passes normal messages to y-webrtc and drops oversized ones', () => {
    const peer = fakePeer()
    const inner = vi.fn()
    peer.on('data', inner)
    const why: string[] = []
    guardPeer(peer, (w) => why.push(w), { maxMessageBytes: 10, maxMessagesPerSecond: 100 } as never)
    peer.emit(new Uint8Array(5))
    expect(inner).toHaveBeenCalledTimes(1)
    peer.emit(new Uint8Array(11))
    expect(inner).toHaveBeenCalledTimes(1)
    expect(peer.destroyed).toBe(true)
    expect(why).toEqual(['message-too-large'])
  })

  it('disconnects a flooding peer', () => {
    const peer = fakePeer()
    const inner = vi.fn()
    peer.on('data', inner)
    const why: string[] = []
    let now = 0
    guardPeer(peer, (w) => why.push(w), { maxMessageBytes: 100, maxMessagesPerSecond: 3 } as never, () => now)
    for (let i = 0; i < 3; i++) peer.emit(new Uint8Array(1))
    now = 1500
    for (let i = 0; i < 4; i++) peer.emit(new Uint8Array(1))
    expect(inner).toHaveBeenCalledTimes(6)
    expect(why).toEqual(['flood'])
  })
})

describe('presence sanitising', () => {
  it('keeps only safe, bounded fields', () => {
    const p = sanitizePresence(42, { user: { name: '<img src=x onerror=alert(1)>\u202e' + 'x'.repeat(100), color: 'red;background:url(x)' }, cursor: { time: 1e12, view: 'evil', selection: -5 } })!
    expect(p.name.length).toBeLessThanOrEqual(40)
    expect(p.name).not.toContain('\u202e')
    expect(p.color).toBe('#64748b')
    expect(p.time).toBeNull()
    expect(p.view).toBeNull()
    expect(p.selection).toBe(0)
    const ok = sanitizePresence(7, { user: { name: 'Ani', color: '#2563eb' }, cursor: { time: 3.5, view: 'tracks', selection: 2 } })!
    expect(ok).toMatchObject({ name: 'Ani', color: '#2563eb', time: 3.5, view: 'tracks', selection: 2 })
    expect(sanitizePresence(1, null)).toBeNull()
    expect(sanitizePresence(1234567, {})!.name).toBe('#4567')
    expect(sanitizeName(5)).toBe('')
  })
})

describe('history areas', () => {
  it('names what changed between two states', () => {
    const a = createProject(null, 'A')
    expect(changedAreas(a, { ...a, updatedAt: 5 })).toEqual([])
    expect(changedAreas(a, { ...a, name: 'B', words: [] })).toEqual(['name', 'transcript'])
    expect(changedAreas(a, { ...a, reframe: { ...a.reframe } })).toEqual(['format'])
  })
})
