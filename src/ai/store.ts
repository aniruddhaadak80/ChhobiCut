import type { Device } from '../engine/types'
import { createStore, useStore } from '../state/store'
import type { Clip } from './clips'
import type { ClipMetadata } from './metadata'

export interface AiState {
  /** Project the results below belong to. */
  projectId: string | null
  clips: Clip[] | null
  metadata: Record<string, ClipMetadata>
  /** Opt-in: use the local LLM for re-ranking and metadata. */
  llm: boolean
  llmDevice: Device
}

function loadLlmPref(): boolean {
  try {
    return localStorage.getItem('oc:ai-llm') === '1'
  } catch {
    return false
  }
}

export const aiStore = createStore<AiState>({ projectId: null, clips: null, metadata: {}, llm: loadLlmPref(), llmDevice: 'webgpu' })

export function useAi<S>(selector: (s: AiState) => S): S {
  return useStore(aiStore, selector)
}

export function setAi(patch: Partial<AiState>): void {
  aiStore.set((s) => ({ ...s, ...patch }))
  if (patch.llm !== undefined) {
    try {
      localStorage.setItem('oc:ai-llm', patch.llm ? '1' : '0')
    } catch {
      /* ignore */
    }
  }
}

/** Clear per-project results when another project is opened. */
export function syncAiProject(projectId: string | null): void {
  if (aiStore.get().projectId !== projectId) setAi({ projectId, clips: null, metadata: {} })
}
