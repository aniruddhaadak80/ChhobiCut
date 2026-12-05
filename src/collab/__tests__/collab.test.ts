import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { createProject, type Project } from '../../state/project'
import { defaultTimeline } from '../../nle/model'
import { createFirewall, type RejectReason } from '../firewall'
import { readProject, validateCollabProject, writeProject } from '../model'

const MEDIA = { name: 'talk.mp4', type: 'video/mp4', size: 1000, width: 1920, height: 1080, duration: 30 }

function baseProject(): Project {
  const p = createProject(MEDIA, 'Talk')
  const words = Array.from({ length: 6 }, (_, i) => ({ id: `w${i}`, text: `word${i}`, start: i, end: i + 0.8 })) as unknown as Project['words']
  const tl = defaultTimeline()
  const media = { id: 'med_song', name: 'song.mp3', kind: 'audio' as const, mime: 'audio/mpeg', duration: 60, width: 0, height: 0 }
  const seq = tl.sequences[0]
  const tracks = [...seq.tracks, { id: 'trk_a2', kind: 'audio' as const, name: 'A2', clips: [{ id: 'clp_song', source: { type: 'media' as const, mediaId: media.id }, start: 0, duration: 10, in: 0 }] }]
  return { ...p, words, timeline: { ...tl, media: [media], sequences: [{ ...seq, tracks }] } }
}

/** One collaborator: editor project, trusted doc, wire doc, firewall. */
function client(name: string) {
  const trusted = new Y.Doc()
  const wire = new Y.Doc()
  const rejects: RejectReason[] = []
  let project: Project | null = null
  const fw = createFirewall(trusted, wire, {
    onRemoteProject: (p) => (project = p),
    onReject: (r) => rejects.push(r),
  })
  return {
    name,
    trusted,
    wire,
    fw,
    rejects,
    get project() {
      return project
    },
    edit(fn: (p: Project) => Project) {
      project = fn(project ?? readProject(trusted)!)
      fw.commitLocal(project)
    },
  }
}

/** Connect two wire docs in memory, like y-webrtc would (optionally queued = "offline"). */
function link(a: Y.Doc, b: Y.Doc) {
  const NET = Symbol('net')
  let online = true
  const queue: [Y.Doc, Uint8Array][] = []
  const send = (to: Y.Doc) => (u: Uint8Array, origin: unknown) => {
    if (origin === NET) return
    if (online) Y.applyUpdate(to, u, NET)
    else queue.push([to, u])
  }
  a.on('update', send(b))
  b.on('update', send(a))
  // initial sync (sync step 1/2)
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a), NET)
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b), NET)
  return {
    offline: () => (online = false),
    online: () => {
      online = true
      for (const [to, u] of queue.splice(0)) Y.applyUpdate(to, u, NET)
    },
  }
}

describe('collab model', () => {
  it('round-trips a project through a Y.Doc', () => {
    const p = baseProject()
    const doc = new Y.Doc()
    writeProject(doc, p)
    const back = readProject(doc)!
    expect(back.words).toEqual(p.words)
    expect(back.timeline).toEqual(p.timeline)
    expect(back.name).toBe('Talk')
    expect(() => validateCollabProject(back)).not.toThrow()
  })

  it('writes only what changed', () => {
    const p = baseProject()
    const doc = new Y.Doc()
    writeProject(doc, p)
    const sizes: number[] = []
    doc.on('update', (u: Uint8Array) => sizes.push(u.byteLength))
    writeProject(doc, p)
    expect(sizes).toEqual([])
    writeProject(doc, { ...p, name: 'Renamed' })
    expect(sizes.length).toBe(1)
    expect(sizes[0]).toBeLessThan(200)
  })

  it('removes fields and the timeline when the project drops them', () => {
    const doc = new Y.Doc()
    const p = baseProject()
    writeProject(doc, { ...p, subtitles: [] })
    const { timeline: _tl, ...noTl } = p
    writeProject(doc, noTl as Project)
    const back = readProject(doc)!
    expect(back.timeline).toBeUndefined()
    expect('subtitles' in back).toBe(false)
  })
})

describe('two in-memory docs syncing through the firewall', () => {
  it('syncs a project and merges concurrent edits to different words and clips', () => {
    const a = client('a')
    const b = client('b')
    link(a.wire, b.wire)
    a.edit(() => baseProject())
    expect(b.project?.id).toBe(a.project?.id)
    expect(b.project?.words).toHaveLength(6)

    a.edit((p) => ({ ...p, words: p.words.map((w) => (w.id === 'w1' ? { ...w, text: 'hello' } : w)) }))
    b.edit((p) => ({ ...p, words: p.words.map((w) => (w.id === 'w4' ? { ...w, text: 'world' } : w)) }))
    for (const c of [a, b]) {
      const p = readProject(c.trusted)!
      expect(p.words.find((w) => w.id === 'w1')?.text).toBe('hello')
      expect(p.words.find((w) => w.id === 'w4')?.text).toBe('world')
    }
    expect(a.rejects).toEqual([])
    expect(b.rejects).toEqual([])
  })

  it('merges offline edits once peers reconnect (offline-first)', () => {
    const a = client('a')
    const b = client('b')
    const net = link(a.wire, b.wire)
    a.edit(() => baseProject())
    net.offline()
    a.edit((p) => ({ ...p, name: 'Offline A' }))
    b.edit((p) => ({ ...p, styleId: 'karaoke', words: p.words.filter((w) => w.id !== 'w5') }))
    expect(readProject(a.trusted)!.words).toHaveLength(6)
    net.online()
    for (const c of [a, b]) {
      const p = readProject(c.trusted)!
      expect(p.name).toBe('Offline A')
      expect(p.styleId).toBe('karaoke')
      expect(p.words).toHaveLength(5)
    }
  })

  it('repairs a clip moved concurrently and a clip whose media was removed', () => {
    const a = client('a')
    const b = client('b')
    const net = link(a.wire, b.wire)
    a.edit(() => baseProject())
    net.offline()
    // a removes all media from the bin (and its own clips), b keeps editing its clips.
    a.edit((p) => {
      const tl = p.timeline!
      return { ...p, timeline: { ...tl, media: [], sequences: tl.sequences.map((s) => ({ ...s, tracks: s.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => c.source.type !== 'media') })) })) } }
    })
    // b edits the song clip at the same time.
    b.edit((p) => ({ ...p, name: 'B', timeline: { ...p.timeline!, sequences: p.timeline!.sequences.map((s) => ({ ...s, tracks: s.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => (c.id === 'clp_song' ? { ...c, duration: 5 } : c)) })) })) } }))
    net.online()
    const p = readProject(b.trusted)!
    expect(p.timeline!.media).toEqual([])
    expect(p.timeline!.sequences[0].tracks.flatMap((t) => t.clips).some((c) => c.id === 'clp_song')).toBe(false)
    expect(() => validateCollabProject(p)).not.toThrow()
    expect(b.rejects).toEqual([])
  })

  it('rejects an update that would make the project invalid, before the editor sees it', () => {
    const a = client('a')
    const b = client('b')
    link(a.wire, b.wire)
    a.edit(() => baseProject())
    const before = b.project
    // A malicious peer writes straight into its wire doc, bypassing its own editor.
    a.wire.getMap('fields').set('reframe', { aspect: 'evil', fit: 'fill', x: 0, y: 0, zoom: 1 })
    expect(b.rejects).toEqual(['invalid-project'])
    expect(b.project).toBe(before)
    expect(readProject(b.trusted)!.reframe.aspect).not.toBe('evil')
    expect(b.fw.rejected).toBe(true)
  })

  it('rejects oversized and malformed updates', () => {
    const b = client('b')
    expect(b.fw.acceptRemote(new Uint8Array(5 * 1024 * 1024))).toBe(false)
    expect(b.rejects).toEqual(['update-too-large'])
    const c = client('c')
    expect(c.fw.acceptRemote(new Uint8Array([1, 2, 3, 250, 250, 250]))).toBe(false)
    expect(c.rejects[0]).toBe('malformed-update')
    const d = client('d')
    expect(d.fw.acceptRemote(new Uint8Array(0))).toBe(false)
  })

  it('rejects a document that would grow past the cap', () => {
    const trusted = new Y.Doc()
    const wire = new Y.Doc()
    const rejects: string[] = []
    const fw = createFirewall(trusted, wire, { onReject: (r) => rejects.push(r) }, { maxUpdateBytes: 1 << 20, maxDocBytes: 2000 } as never)
    const other = new Y.Doc()
    writeProject(other, baseProject())
    other.getMap('fields').set('name', 'x'.repeat(5000))
    expect(fw.acceptRemote(Y.encodeStateAsUpdate(other))).toBe(false)
    expect(rejects).toEqual(['doc-too-large'])
  })
})
