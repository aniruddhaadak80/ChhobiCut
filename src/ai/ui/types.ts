import type { EngineProgress } from '../../engine/types'
import type { LlmOptions } from '../actions'

export type JobKind = 'clips' | 'translate' | 'meta' | 'track' | 'batch'

/** The AI panel's job runner: one job at a time, with progress, cancel and error display. */
export type RunFn = <T>(kind: JobKind, fn: (l: LlmOptions, signal: AbortSignal, onProgress: (p: EngineProgress) => void) => Promise<T>) => Promise<T | undefined>
