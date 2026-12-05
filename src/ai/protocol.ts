import type { Device, EngineProgress } from '../engine/types'
import type { TranslationModel } from './translate'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/** Main thread -> AI worker. */
export type AiRequest =
  | { id: number; type: 'translate'; model: TranslationModel; texts: string[] }
  | { id: number; type: 'generate'; device: Device; messages: ChatMessage[]; maxNewTokens: number; /** One of BROWSER_LLMS (default LLM_ID). */ model?: string; /** Post `token` messages while generating. */ stream?: boolean }
  | { id: number; type: 'unload' }

/** AI worker -> main thread. */
export type AiResponse =
  | { id: number; type: 'progress'; progress: EngineProgress }
  /** One decoded chunk of LLM output while `generate` runs (streamed into the agent dock). */
  | { id: number; type: 'token'; text: string }
  | { id: number; type: 'ok'; result: string[] | string | { device: Device } | null }
  | { id: number; type: 'error'; message: string }
