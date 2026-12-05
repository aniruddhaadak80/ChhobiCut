/** Hard caps on everything that arrives from collaboration peers. See docs/COLLAB.md. */
export const LIMITS_COLLAB = {
  /** One raw peer message (sync step, update or awareness), before it is parsed. */
  maxMessageBytes: 4 * 1024 * 1024,
  /** One Yjs document update coming from the network. */
  maxUpdateBytes: 4 * 1024 * 1024,
  /** The whole encoded document after an update is applied. */
  maxDocBytes: 48 * 1024 * 1024,
  /** Raw peer messages per second per peer; a peer above this is disconnected. */
  maxMessagesPerSecond: 300,
  /** Peers in one room (y-webrtc maxConns). */
  maxPeers: 12,
  /** Fields of a presence (awareness) state that we read. */
  maxNameLength: 40,
  maxSignalingServers: 4,
  /** Undo tree nodes kept in memory. */
  maxHistoryNodes: 400,
} as const
