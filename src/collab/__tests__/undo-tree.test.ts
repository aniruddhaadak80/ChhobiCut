import { describe, expect, it } from 'vitest'
import { createUndoTree } from '../undo-tree'
import { createRoomKey, formatFragment, parseFragment, parseSignalingList, roomTopic, shareLink, stripFragment } from '../room'

describe('undo tree', () => {
  it('keeps the old branch when you edit after undo', () => {
    const t = createUndoTree('a')
    t.commit('b', 'b')
    const c = t.commit('c', 'c')
    expect(t.undo()).toBe('b')
    const d = t.commit('d', 'd') // new branch next to c
    expect(t.node(t.node(d)!.parent!)!.children).toEqual([c, d])
    expect(t.checkout(c)).toBe('c')
    expect(t.undo()).toBe('b')
    // redo follows the branch visited last
    expect(t.redo()).toBe('c')
    t.checkout(d)
    t.undo()
    expect(t.redo()).toBe('d')
  })

  it('undo at the root and redo at a leaf are no-ops', () => {
    const t = createUndoTree(1)
    expect(t.canUndo()).toBe(false)
    expect(t.undo()).toBeNull()
    t.commit(2, 'two')
    expect(t.canRedo()).toBe(false)
    expect(t.redo()).toBeNull()
    expect(t.checkout(999)).toBeNull()
  })

  it('amend coalesces a drag into the current node', () => {
    const t = createUndoTree(0)
    t.commit(1, 'drag')
    t.amend(2)
    t.amend(3)
    expect(t.size).toBe(2)
    expect(t.node(t.current)!.state).toBe(3)
    t.undo()
    t.amend(99) // root is never amended
    expect(t.node(t.root)!.state).toBe(0)
  })

  it('lays branches out in lanes', () => {
    const t = createUndoTree('r')
    const a = t.commit('a', 'a')
    t.commit('a1', 'a1')
    t.checkout(a)
    t.commit('a2', 'a2')
    t.checkout(t.root)
    t.commit('b', 'b')
    const lanes = new Map(t.layout().map((l) => [t.node(l.id)!.state, l.lane]))
    expect(lanes.get('r')).toBe(0)
    expect(lanes.get('a1')).toBe(0)
    expect(lanes.get('a2')).not.toBe(0)
    expect(lanes.get('b')).not.toBe(lanes.get('a2'))
  })

  it('prunes old side branches, never the current path', () => {
    let clock = 0
    const t = createUndoTree(0, { limit: 10, now: () => clock++ })
    for (let i = 1; i <= 30; i++) {
      t.commit(i, String(i))
      if (i % 3 === 0) {
        t.undo()
        t.commit(-i, `side${i}`)
      }
    }
    expect(t.size).toBeLessThanOrEqual(10)
    const p = t.path(t.current)
    expect(p[0]).toBe(t.root)
    // i = 30 is a multiple of 3: the last step undid 30 and branched to -30 next to it.
    expect(t.node(t.current)!.state).toBe(-30)
    expect(t.node(t.node(t.current)!.parent!)!.state).toBe(29)
    // the whole current path survived pruning
    expect(p.every((id) => t.node(id) !== undefined)).toBe(true)
  })
})

describe('room links', () => {
  it('creates random room keys that round-trip through the fragment', () => {
    const a = createRoomKey()
    const b = createRoomKey()
    expect(a.room).not.toBe(b.room)
    expect(a.key.length).toBeGreaterThanOrEqual(43)
    expect(parseFragment(`#${formatFragment(a)}`)).toEqual(a)
    expect(parseFragment(`#x=1&${formatFragment(a)}`)).toEqual(a)
    const link = shareLink(a, 'https://example.org/ChhobiCut/?q=1#old')
    expect(link.startsWith('https://example.org/ChhobiCut/?q=1#collab=')).toBe(true)
    expect(stripFragment(`#x=1&${formatFragment(a)}`)).toBe('#x=1')
    expect(stripFragment(`#${formatFragment(a)}`)).toBe('')
  })

  it('refuses malformed fragments', () => {
    for (const bad of ['', '#', '#collab=', '#collab=abc', '#collab=short.short', `#collab=${'a'.repeat(20)}.<script>${'a'.repeat(40)}`, `#collab=${'a'.repeat(600)}`])
      expect(parseFragment(bad)).toBeNull()
  })

  it('hashes the room id into the signaling topic', async () => {
    const t = await roomTopic('abcdefghijklmnop')
    expect(t).toMatch(/^chhobicut-[0-9a-f]{64}$/)
    expect(t).not.toContain('abcdefghijklmnop')
  })

  it('accepts only wss signaling servers (ws only on localhost)', () => {
    expect(parseSignalingList('wss://sig.example.org, ws://localhost:4444,ws://evil.example,https://x.org,wss://u:p@x.org')).toEqual([
      'wss://sig.example.org',
      'ws://localhost:4444',
    ])
    expect(parseSignalingList(undefined)).toEqual([])
  })
})
