# Live collaboration and the history tree

ChhobiCut lets several people edit one project at the same time with **no ChhobiCut server**:
the project is a [Yjs](https://yjs.dev) CRDT, synced **peer-to-peer** over WebRTC with
[y-webrtc](https://github.com/yjs/y-webrtc), **end-to-end encrypted**, and kept in **IndexedDB**
so it works offline and merges when you reconnect. The same model powers a **branching undo
history**: undo, change something, and the old path stays as a branch you can jump back to.

| | |
|---|---|
| Server needed | None of ours. A tiny public *signaling* relay introduces peers (self-hostable) |
| What is shared | Project edits only: transcript, cuts, style, format, audio settings, B-roll settings, multi-track timeline |
| What is never shared | Your video, audio and image files. Everyone opens the same source on their own device |
| Encryption | Room key in the URL `#fragment`; AES-256-GCM (PBKDF2) on all signaling; DTLS on data channels |
| Offline | Edits persist in IndexedDB per room and merge on reconnect (CRDT, no conflicts dialog) |
| Limits | 4 MB per message / update, 48 MB document, 300 messages/s per peer, 12 peers |
| Languages | English, বাংলা, हिन्दी |

## Using it

1. Open a project and press the **people** button in the top bar → **Start live session**.
2. Copy the link and send it to your collaborator. It looks like
   `https://aniruddhaadak80.github.io/ChhobiCut/#collab=<room>.<key>`.
3. They open it, see what joining means (their IP becomes visible to peers) and press **Join**.
   The shared project opens on their side; they open the same source video locally.
4. Everyone sees the others in the dialog, and their **playheads as coloured cursors** on the
   tracks timeline.
5. **Leave session** stops syncing. The project stays saved on each device.

The **branch** button opens the **History** tree. Each row is a state of the project, newest
first; the graph on the left shows branches. Click any row (or use Tab + Enter) to go back to it.
*Back* goes to the parent, *Forward* follows the branch you visited last. Ctrl+Z / Ctrl+Y keep
working as before, and the tree follows them. In a live session a checkout is an ordinary edit,
so everyone sees it.

## How it works

```mermaid
flowchart LR
  subgraph You["Your browser"]
    E[Editor store] <--> T[(Trusted Y.Doc)]
    T <--> IDB[(IndexedDB)]
    T -- local edits --> W[(Wire Y.Doc)]
    W -- remote updates --> F{{Firewall<br/>size caps · stage · zod}}
    F -- valid --> T
  end
  W <== "WebRTC data channel (DTLS)" ==> P[Peer's wire doc]
  W -. "encrypted offers only<br/>(AES-GCM, hashed topic)" .- S[(Signaling server)]
  P -.- S
```

### The model (`src/collab/model.ts`)

| Part of the project | Yjs shape | Merge behaviour |
|---|---|---|
| Scalar / small fields (`name`, `styleId`, `brand`, `reframe`, `audio`, `motion`, …) | `fields` map, one entry per key | last writer wins **per field** |
| `words` | id → word map + order array | edits to different words merge |
| `timeline.media` | id → media map + order | add/remove merge |
| `timeline.sequences` | id → sequence (without tracks) + order | merge |
| tracks of a sequence | `tl.tracks:<sequenceId>` | merge |
| clips of a track | `tl.clips:<trackId>` | edits to different clips merge |

`writeProject` diffs against the document and writes only what changed (renaming a project is a
~100-byte update). `readProject` materialises the document and repairs what concurrent edits can
legitimately produce: an id listed twice (two people moved the same clip), a clip whose media
another person removed from the bin, an active sequence that was deleted.

### The firewall (`src/collab/firewall.ts`)

Two documents per session: the **trusted** one (bound to the editor and IndexedDB) and the
**wire** one (bound to y-webrtc). Local edits flow trusted → wire. A remote update is:

1. refused if larger than 4 MB, or if the resulting document would pass 48 MB;
2. applied to a **throwaway copy** of the trusted document, materialised and validated against the
   project schema (`projectBodySchema` + strict `timelineSchema`: ids, references, numeric bounds);
3. only then applied to the trusted document and shown in the editor.

A refused update closes the session with a clear message; the editor never sees it. Before any of
this, each WebRTC peer's raw `data` stream is wrapped (`guardPeer`) so oversized messages and
floods disconnect that peer before y-webrtc parses them. Presence states (name, colour, playhead)
are sanitised (`sanitizePresence`) and rendered as React text only.

### Keys and rooms (`src/collab/room.ts`)

- `room`: 128 random bits; `key`: 256 random bits; both base64url, in the URL **fragment**, which
  browsers never send to a server. Malformed fragments are ignored.
- The signaling server only sees `SHA-256("chhobicut-collab:v1:" + room)` as the topic, and every
  signaling message is encrypted with the key (y-webrtc `password`), so it cannot read the WebRTC
  offers, learn the room id, or substitute its own DTLS fingerprint.
- Anyone with the full link is an editor of that session. Treat it like a password.

### History tree (`src/collab/undo-tree.ts`, `src/collab/history.ts`)

A pure undo-tree data structure (commit, amend for drags, undo to parent, redo along the preferred
child, checkout any node, pruning that never drops the current path, a lane layout for the graph)
plus a binding that records every distinct project state. The store's own undo restores the exact
previous objects, so the tree recognises them and just moves its pointer. Changes made by peers
are labelled *from a collaborator*. The tree lives for the editing session (up to 400 nodes); the
project itself is still autosaved as before.

## Signaling server, CSP and self-hosting

By default peers meet through the public y-webrtc signaling server
**`wss://y-webrtc-eu.fly.dev`** run by the Yjs project. It relays encrypted offers only.

To use your own, run the y-webrtc signaling server (ships with the dependency):

```bash
PORT=4444 npx y-webrtc-signaling        # or put it behind TLS as wss://signal.example.org
```

and build ChhobiCut with:

```bash
VITE_COLLAB_SIGNALING=wss://signal.example.org npm run build
```

`VITE_COLLAB_SIGNALING` takes up to four comma-separated `wss://` URLs (`ws://` only for
`localhost`). The build puts **exactly those origins** in the CSP `connect-src` (see
`vite.config.ts`); nothing else is added. WebRTC peer connections and STUN are not governed by
`connect-src`; peers use the browser's default ICE servers (Google / Twilio STUN via
simple-peer). The threat model entry is **T10** in [SECURITY.md](../SECURITY.md).

## Limits and known gaps

- Media files are not transferred (local-first by design): collaborators need the same source.
  B-roll and timeline media are matched by their ids, so imported files must be added by each
  person.
- Undo is snapshot based: in a live session, undoing can also undo a peer's edit made since.
- Text inside a single word or caption is last-writer-wins, not character-merged.
- y-webrtc keeps at most 12 direct connections per room; larger rooms are not a goal.

## Tests

`src/collab/__tests__/collab.test.ts` runs **two in-memory documents syncing** through the real
firewall: initial sync, concurrent edits to different words, offline edits merging on reconnect,
repair of concurrent clip/media edits, and refusal of schema-breaking, oversized, malformed and
document-bloating updates. `undo-tree.test.ts` covers branching, redo preference, coalescing,
lane layout, pruning, room-link parsing, topic hashing and signaling URL validation.
`session.test.ts` covers the raw peer-message guard, presence sanitising and history labels.
