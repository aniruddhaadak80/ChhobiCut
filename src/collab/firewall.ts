/**
 * The collaboration firewall: nothing from the network touches the editor's document directly.
 *
 *   editor store ⇄ trusted Y.Doc (IndexedDB)  ⇄  firewall  ⇄  wire Y.Doc ⇄ y-webrtc ⇄ peers
 *
 * Local edits flow trusted → wire untouched. A remote update on the wire doc is checked before it
 * is applied to the trusted doc:
 *   1. size: the update and the resulting document must stay under LIMITS_COLLAB;
 *   2. it is applied to a throwaway copy of the trusted doc first, materialised with
 *      `readProject`, and the result must pass `validateCollabProject` (zod schema, id and
 *      reference checks, numeric bounds).
 * Only then is it applied to the trusted doc. A rejected update never reaches the editor; the
 * firewall reports it and the session drops the connection (the wire doc is considered tainted).
 */
import * as Y from 'yjs'
import { LIMITS_COLLAB } from './limits'
import { readProject, validateCollabProject, writeProject } from './model'
import type { Project } from '../state/project'

export const ORIGIN_LOCAL = Symbol('collab-local')
export const ORIGIN_FIREWALL = Symbol('collab-firewall')

export type RejectReason = 'update-too-large' | 'doc-too-large' | 'invalid-project' | 'malformed-update'

export interface FirewallEvents {
  /** The trusted doc changed because of peers; here is the validated project. */
  onRemoteProject?: (p: Project) => void
  onReject?: (reason: RejectReason, detail: string) => void
}

export interface Firewall {
  readonly trusted: Y.Doc
  readonly wire: Y.Doc
  readonly rejected: boolean
  /** Push a local project into the trusted doc (and so to peers). */
  commitLocal(p: Project): void
  /** Check + apply one update from the network to the trusted doc. Exposed for tests. */
  acceptRemote(update: Uint8Array): boolean
  destroy(): void
}

export function checkUpdateSize(update: Uint8Array, limit = LIMITS_COLLAB.maxUpdateBytes): boolean {
  return update instanceof Uint8Array && update.byteLength > 0 && update.byteLength <= limit
}

export function createFirewall(trusted: Y.Doc, wire: Y.Doc, events: FirewallEvents = {}, limits = LIMITS_COLLAB): Firewall {
  let rejected = false
  let applyingRemote = false

  const reject = (reason: RejectReason, detail: string) => {
    rejected = true
    events.onReject?.(reason, detail)
    return false
  }

  const acceptRemote = (update: Uint8Array): boolean => {
    if (rejected) return false
    if (!checkUpdateSize(update, limits.maxUpdateBytes)) return reject('update-too-large', `${update?.byteLength ?? 0} bytes`)
    // Stage on a copy so a bad update never touches the trusted document.
    const staging = new Y.Doc({ gc: true })
    let project: Project | null
    try {
      Y.applyUpdate(staging, Y.encodeStateAsUpdate(trusted))
      Y.applyUpdate(staging, update)
      const size = Y.encodeStateAsUpdate(staging).byteLength
      if (size > limits.maxDocBytes) return reject('doc-too-large', `${size} bytes`)
      project = readProject(staging)
      if (project) validateCollabProject(project)
    } catch (e) {
      const name = e instanceof Error ? e.name : ''
      return reject(name === 'CollabValidationError' ? 'invalid-project' : 'malformed-update', e instanceof Error ? e.message : String(e))
    } finally {
      staging.destroy()
    }
    applyingRemote = true
    try {
      Y.applyUpdate(trusted, update, ORIGIN_FIREWALL)
    } finally {
      applyingRemote = false
    }
    if (project) events.onRemoteProject?.(project)
    return true
  }

  // trusted → wire: everything that did not come from the wire itself.
  const onTrusted = (update: Uint8Array, origin: unknown) => {
    if (origin === ORIGIN_FIREWALL || applyingRemote) return
    Y.applyUpdate(wire, update, ORIGIN_LOCAL)
  }
  // wire → trusted: only through the checks.
  const onWire = (update: Uint8Array, origin: unknown) => {
    if (origin === ORIGIN_LOCAL) return
    acceptRemote(update)
  }
  trusted.on('update', onTrusted)
  wire.on('update', onWire)
  // Seed the wire with whatever the trusted doc already holds (IndexedDB, current project).
  Y.applyUpdate(wire, Y.encodeStateAsUpdate(trusted), ORIGIN_LOCAL)

  return {
    trusted,
    wire,
    get rejected() {
      return rejected
    },
    commitLocal(p: Project) {
      writeProject(trusted, p, ORIGIN_LOCAL)
    },
    acceptRemote,
    destroy() {
      trusted.off('update', onTrusted)
      wire.off('update', onWire)
    },
  }
}
