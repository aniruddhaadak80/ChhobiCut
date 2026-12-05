/// <reference lib="webworker" />
/** Beat analysis off the main thread. Only well-formed requests (see protocol.ts) are processed. */
import { detectBeats } from './detect'
import { isBeatRequest, type BeatResponse } from './protocol'

const scope = self as unknown as DedicatedWorkerGlobalScope

scope.onmessage = (e: MessageEvent<unknown>) => {
  const m = e.data
  if (!isBeatRequest(m)) return
  let res: BeatResponse
  try {
    res = { type: 'result', id: m.id, analysis: detectBeats(m.samples, m.sampleRate, m.options) }
  } catch (err) {
    res = { type: 'error', id: m.id, message: err instanceof Error ? err.message : String(err) }
  }
  scope.postMessage(res)
}
