import type { FontSpec } from './fonts'
import type { PipelineJob, PipelineResult } from './pipeline'
import type { ExportProgress } from './types'

export interface ExportWorkerRequest {
  job: PipelineJob
  media: Blob
  fonts: FontSpec[]
}

export type ExportWorkerResponse =
  | { type: 'progress'; progress: ExportProgress }
  | { type: 'done'; result: PipelineResult }
  /** `setup`: failed before rendering started (fonts, decoder, encoder); safe to retry on the main thread. */
  | { type: 'error'; name: string; message: string; setup: boolean }
