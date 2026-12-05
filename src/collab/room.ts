/**
 * Collaboration rooms and their keys.
 *
 * A share link looks like `https://…/ChhobiCut/#collab=<room>.<key>`. Both parts are random
 * (128-bit room id, 256-bit key, base64url). They live in the URL *fragment*, which browsers
 * never send to any server (not to the web host, not to the signaling server).
 *
 * - The signaling server only ever sees `topic`, a SHA-256 of the room id, so it cannot even
 *   learn the room id that appears in the link.
 * - The key is the y-webrtc `password`: every signaling message (including the WebRTC SDP with
 *   the DTLS fingerprints) is AES-256-GCM encrypted with a PBKDF2-derived key, so the signaling
 *   server cannot read the session or man-in-the-middle the peer connection. Peer-to-peer data
 *   then flows over DTLS-encrypted WebRTC data channels.
 */
import { LIMITS_COLLAB } from './limits'

export interface RoomKey {
  room: string
  key: string
}

const B64URL = /^[A-Za-z0-9_-]+$/

export function base64url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function randomToken(bytes: number): string {
  const buf = new Uint8Array(bytes)
  crypto.getRandomValues(buf)
  return base64url(buf)
}

export function createRoomKey(): RoomKey {
  return { room: randomToken(16), key: randomToken(32) }
}

/** `#collab=<room>.<key>` (plus any other fragment params kept as they were). */
export function formatFragment(rk: RoomKey): string {
  return `collab=${rk.room}.${rk.key}`
}

/**
 * Parse a fragment (`#collab=…` or `collab=…`, possibly with other `&` params). Returns null for
 * anything that is not exactly a well-formed room + key, so a crafted link cannot smuggle data.
 */
export function parseFragment(hash: string): RoomKey | null {
  if (typeof hash !== 'string' || hash.length > 512) return null
  const body = hash.startsWith('#') ? hash.slice(1) : hash
  for (const part of body.split('&')) {
    if (!part.startsWith('collab=')) continue
    const value = part.slice(7)
    const dot = value.indexOf('.')
    if (dot < 0) return null
    const room = value.slice(0, dot)
    const key = value.slice(dot + 1)
    if (room.length < 16 || room.length > 64 || !B64URL.test(room)) return null
    if (key.length < 32 || key.length > 128 || !B64URL.test(key)) return null
    return { room, key }
  }
  return null
}

/** Remove the `collab=` param from a fragment, keeping the others. */
export function stripFragment(hash: string): string {
  const body = hash.startsWith('#') ? hash.slice(1) : hash
  const rest = body.split('&').filter((p) => p && !p.startsWith('collab='))
  return rest.length ? `#${rest.join('&')}` : ''
}

/** Build the share link for a room on top of the current page URL. */
export function shareLink(rk: RoomKey, href: string): string {
  const u = new URL(href)
  u.hash = formatFragment(rk)
  return u.toString()
}

/** The topic the signaling server sees: hex SHA-256 of the room id (namespaced). */
export async function roomTopic(room: string): Promise<string> {
  const data = new TextEncoder().encode(`chhobicut-collab:v1:${room}`)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  return `chhobicut-${Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')}`
}

/**
 * Signaling servers. The default is the public y-webrtc server; self-hosters set
 * `VITE_COLLAB_SIGNALING` (comma separated wss:// URLs) at build time, which also puts them in
 * the CSP `connect-src` (vite.config.ts). Anything that is not wss:// (or ws://localhost for
 * development) is refused.
 */
export const DEFAULT_SIGNALING = ['wss://y-webrtc-eu.fly.dev'] as const

export function parseSignalingList(raw: string | undefined | null): string[] {
  if (!raw) return []
  const out: string[] = []
  for (const s of raw.split(',').map((x) => x.trim()).filter(Boolean)) {
    try {
      const u = new URL(s)
      const local = u.protocol === 'ws:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')
      if ((u.protocol === 'wss:' || local) && !u.username && !u.password && s.length <= 300) out.push(u.toString().replace(/\/$/, ''))
    } catch {
      /* skip */
    }
    if (out.length >= LIMITS_COLLAB.maxSignalingServers) break
  }
  return out
}

export function signalingServers(): string[] {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env
  const custom = parseSignalingList(env?.VITE_COLLAB_SIGNALING)
  return custom.length ? custom : [...DEFAULT_SIGNALING]
}
