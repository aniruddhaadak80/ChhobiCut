/**
 * Live collaboration session: binds the editor's project store to the Yjs model, persists the
 * CRDT in IndexedDB (offline-first) and syncs it peer-to-peer over y-webrtc with an end-to-end
 * key from the URL fragment. Everything from the network goes through the firewall
 * (./firewall.ts); presence (awareness) states are sanitised before they are shown.
 *
 * Yjs, y-webrtc and y-indexeddb are loaded only when a session starts (lazy chunk), so the
 * editor does not pay for collaboration until someone uses it.
 */
import type * as YT from 'yjs'
import { createStore, getProject, loadProject, projectStore, updateProject, useStore } from '../state/store'
import type { Project } from '../state/project'
import { nleUi } from '../nle/state'
import { uiStore } from '../state/store'
import type { Firewall } from './firewall'
import { LIMITS_COLLAB } from './limits'
import { parseFragment, roomTopic, shareLink, signalingServers, stripFragment, type RoomKey } from './room'

export type CollabStatus = 'off' | 'connecting' | 'waiting' | 'connected' | 'error'

export interface PeerPresence {
  clientId: number
  name: string
  color: string
  /** Sequence (tracks view) or source playhead in seconds, when shared. */
  time: number | null
  view: 'tracks' | 'captions' | null
  selection: number
}

export interface CollabState {
  status: CollabStatus
  room: RoomKey | null
  link: string | null
  /** A `#collab=` link was opened and waits for the user to agree to join. */
  pendingJoin: RoomKey | null
  peers: PeerPresence[]
  error: string | null
  dialog: null | 'collab' | 'history'
  name: string
  color: string
}

const COLORS = ['#e11d48', '#2563eb', '#16a34a', '#d97706', '#7c3aed', '#0891b2', '#db2777', '#65a30d']

function initialName(): string {
  try {
    const n = localStorage.getItem('cc:collab:name')
    if (n) return sanitizeName(n)
  } catch {
    /* ignore */
  }
  return ''
}

export const collabStore = createStore<CollabState>({
  status: 'off',
  room: null,
  link: null,
  pendingJoin: null,
  peers: [],
  error: null,
  dialog: null,
  name: typeof window === 'undefined' ? '' : initialName(),
  color: COLORS[Math.floor(Math.random() * COLORS.length)],
})

export function useCollab<S>(sel: (s: CollabState) => S): S {
  return useStore(collabStore, sel)
}

export function setCollab(patch: Partial<CollabState>): void {
  collabStore.set((s) => ({ ...s, ...patch }))
}

// ── presence sanitising (awareness states are attacker-controlled) ──────

const HEX = /^#[0-9a-fA-F]{6}$/

export function sanitizeName(v: unknown): string {
  if (typeof v !== 'string') return ''
  // eslint-disable-next-line no-control-regex
  return v.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, LIMITS_COLLAB.maxNameLength)
}

export function sanitizePresence(clientId: number, state: unknown): PeerPresence | null {
  if (!state || typeof state !== 'object') return null
  const s = state as Record<string, unknown>
  const user = (s.user && typeof s.user === 'object' ? s.user : {}) as Record<string, unknown>
  const cursor = (s.cursor && typeof s.cursor === 'object' ? s.cursor : {}) as Record<string, unknown>
  const time = typeof cursor.time === 'number' && Number.isFinite(cursor.time) && cursor.time >= 0 && cursor.time < 1e6 ? cursor.time : null
  const view = cursor.view === 'tracks' || cursor.view === 'captions' ? cursor.view : null
  const selection = typeof cursor.selection === 'number' && Number.isInteger(cursor.selection) ? Math.max(0, Math.min(cursor.selection, 9999)) : 0
  return {
    clientId,
    name: sanitizeName(user.name) || `#${String(clientId).slice(-4)}`,
    color: typeof user.color === 'string' && HEX.test(user.color) ? user.color : '#64748b',
    time,
    view,
    selection,
  }
}

// ── raw message guard on each WebRTC peer ───────────────────────────────

interface PeerLike {
  listeners(ev: 'data'): ((d: Uint8Array) => void)[]
  removeAllListeners(ev: 'data'): void
  on(ev: 'data', fn: (d: Uint8Array) => void): void
  destroy(): void
}

/**
 * Wrap a simple-peer's `data` listeners so oversized messages and floods are dropped and the
 * peer is disconnected before y-webrtc parses anything. Exported for tests.
 */
export function guardPeer(peer: PeerLike, onViolation: (why: string) => void, limits = LIMITS_COLLAB, now = () => Date.now()): void {
  const inner = peer.listeners('data')
  peer.removeAllListeners('data')
  let windowStart = now()
  let count = 0
  peer.on('data', (d) => {
    const len = d && typeof d.byteLength === 'number' ? d.byteLength : Infinity
    if (len > limits.maxMessageBytes) {
      peer.destroy()
      onViolation('message-too-large')
      return
    }
    const t = now()
    if (t - windowStart >= 1000) {
      windowStart = t
      count = 0
    }
    if (++count > limits.maxMessagesPerSecond) {
      peer.destroy()
      onViolation('flood')
      return
    }
    for (const l of inner) l.call(peer, d)
  })
}

// ── the session ─────────────────────────────────────────────────────────

interface Live {
  fw: Firewall
  trusted: YT.Doc
  wire: YT.Doc
  provider: { destroy(): void; awareness: Awareness; on(ev: string, fn: (...a: never[]) => void): void; room: unknown }
  persistence: { destroy(): Promise<void> | void }
  unsubs: (() => void)[]
}

interface Awareness {
  clientID: number
  setLocalStateField(k: string, v: unknown): void
  getStates(): Map<number, unknown>
  on(ev: 'change', fn: () => void): void
}

let live: Live | null = null
let applyingRemote = false

export function isCollabActive(): boolean {
  return live !== null
}

/** Called once at startup: a `#collab=` link asks the user before joining (it reveals their IP to peers). */
export function checkCollabLink(): void {
  if (typeof location === 'undefined') return
  const rk = parseFragment(location.hash)
  if (rk) setCollab({ pendingJoin: rk, dialog: 'collab' })
}

export async function startCollab(mode: 'host' | 'join', rk: RoomKey): Promise<void> {
  if (live) await leaveCollab()
  setCollab({ status: 'connecting', error: null, room: rk, pendingJoin: null, link: shareLink(rk, location.href) })
  try {
    const [Y, { WebrtcProvider }, { IndexeddbPersistence }, { createFirewall }] = await Promise.all([import('yjs'), import('y-webrtc'), import('y-indexeddb'), import('./firewall')])
    const trusted = new Y.Doc()
    const wire = new Y.Doc()
    const persistence = new IndexeddbPersistence(`chhobicut-collab-${rk.room}`, trusted)
    await persistence.whenSynced
    // Joining: our open project must not leak into the room before the room's project arrives.
    let joined = mode === 'host'
    const fw = createFirewall(trusted, wire, {
      onRemoteProject: (p) => {
        joined = true
        applyRemote(p)
      },
      onReject: (reason, detail) => {
        console.warn('[collab] rejected update from a peer:', reason, detail)
        void leaveCollab(reason)
      },
    })
    const unsubs: (() => void)[] = []
    if (mode === 'host') {
      const p = getProject()
      if (p) fw.commitLocal(p)
    } else {
      // Offline-first: a room we were in before opens from IndexedDB at once.
      const { readProject, validateCollabProject } = await import('./model')
      const cached = readProject(trusted)
      if (cached) {
        try {
          applyRemote(validateCollabProject(cached))
          joined = true
        } catch {
          /* stale cache: wait for peers */
        }
      }
    }
    // Local edits → CRDT (coalesced to one write per frame; slider drags stay cheap).
    let scheduled = false
    const flush = () => {
      scheduled = false
      const p = getProject()
      if (p && joined && live) live.fw.commitLocal(p)
    }
    unsubs.push(
      projectStore.subscribe(() => {
        if (applyingRemote || scheduled) return
        scheduled = true
        setTimeout(flush, 50)
      }),
    )
    const topic = await roomTopic(rk.room)
    const provider = new WebrtcProvider(topic, wire, {
      signaling: signalingServers(),
      password: rk.key,
      maxConns: LIMITS_COLLAB.maxPeers,
      filterBcConns: true,
    }) as unknown as Live['provider']
    const room = (provider as unknown as { room: { webrtcConns: Map<string, { peer: PeerLike }> } | null }).room
    provider.on('peers', ((ev: { added: string[] }) => {
      for (const id of ev.added) {
        const conn = room?.webrtcConns.get(id)
        if (conn?.peer) guardPeer(conn.peer, (why) => console.warn('[collab] disconnected a peer:', why))
      }
    }) as never)

    // Presence: name, colour and where we are looking.
    const aw = provider.awareness
    const s = collabStore.get()
    aw.setLocalStateField('user', { name: s.name || 'Guest', color: s.color })
    let lastCursor = ''
    const pushCursor = () => {
      const view = nleUi.get().view
      const time = view === 'tracks' ? nleUi.get().time : uiStore.get().time
      const cursor = { view, time: Math.round(time * 10) / 10, selection: nleUi.get().selection.length }
      const key = JSON.stringify(cursor)
      if (key === lastCursor) return
      lastCursor = key
      aw.setLocalStateField('cursor', cursor)
    }
    let cursorTimer: ReturnType<typeof setTimeout> | null = null
    const queueCursor = () => {
      if (cursorTimer) return
      cursorTimer = setTimeout(() => {
        cursorTimer = null
        pushCursor()
      }, 150)
    }
    unsubs.push(nleUi.subscribe(queueCursor), uiStore.subscribe(queueCursor))
    pushCursor()
    aw.on('change', () => {
      const peers: PeerPresence[] = []
      for (const [id, state] of aw.getStates()) {
        if (id === aw.clientID) continue
        const p = sanitizePresence(id, state)
        if (p) peers.push(p)
        if (peers.length >= LIMITS_COLLAB.maxPeers * 2) break
      }
      setCollab({ peers, status: peers.length ? 'connected' : 'waiting' })
    })
    live = { fw, trusted, wire, provider, persistence, unsubs }
    setCollab({ status: 'waiting' })
    if (location.hash !== `#collab=${rk.room}.${rk.key}`) history.replaceState(null, '', `${location.pathname}${location.search}#collab=${rk.room}.${rk.key}`)
  } catch (e) {
    console.error('[collab] could not start', e)
    await leaveCollab(e instanceof Error ? e.message : String(e))
  }
}

function applyRemote(p: Project): void {
  applyingRemote = true
  try {
    const cur = getProject()
    if (!cur || cur.id !== p.id) loadProject(p)
    // Peer edits are not local undo steps; the history tree records them as "from a peer".
    else updateProject(() => p, { undoable: false })
  } finally {
    applyingRemote = false
  }
}

export async function leaveCollab(error: string | null = null): Promise<void> {
  const l = live
  live = null
  if (l) {
    for (const u of l.unsubs) u()
    try {
      l.provider.destroy()
    } catch {
      /* ignore */
    }
    l.fw.destroy()
    try {
      await l.persistence.destroy()
    } catch {
      /* ignore */
    }
    l.wire.destroy()
    l.trusted.destroy()
  }
  if (typeof location !== 'undefined' && parseFragment(location.hash)) history.replaceState(null, '', `${location.pathname}${location.search}${stripFragment(location.hash)}`)
  setCollab({ status: error ? 'error' : 'off', error, peers: [], room: null, link: null })
}

export function isApplyingRemote(): boolean {
  return applyingRemote
}

export function setCollabName(name: string): void {
  const clean = sanitizeName(name)
  setCollab({ name: clean })
  try {
    localStorage.setItem('cc:collab:name', clean)
  } catch {
    /* ignore */
  }
  live?.provider.awareness.setLocalStateField('user', { name: clean || 'Guest', color: collabStore.get().color })
}
