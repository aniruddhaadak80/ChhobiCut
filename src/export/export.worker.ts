import { loadFontSpecs } from './fonts'
import { PipelineSetupError, runPipeline } from './pipeline'
import { isRecord } from '../lib/worker-message'
import type { ExportWorkerRequest, ExportWorkerResponse } from './protocol'

const scope = self as unknown as {
  postMessage(msg: ExportWorkerResponse, transfer?: Transferable[]): void
  onmessage: ((e: MessageEvent<ExportWorkerRequest>) => void) | null
  fonts?: FontFaceSet
}

/** Accept only the request shape in ./protocol. */
function isExportWorkerRequest(v: unknown): v is ExportWorkerRequest {
  return (
    isRecord(v) &&
    isRecord(v.job) &&
    v.media instanceof Blob &&
    Array.isArray(v.fonts) &&
    v.fonts.every((f) => isRecord(f) && typeof f.family === 'string' && typeof f.src === 'string')
  )
}

scope.onmessage = async (e) => {
  // Only the page that spawned this worker may drive it.
  const origin = e.origin
  if (origin !== '' && origin !== self.location.origin) return
  const data: unknown = e.data
  if (!isExportWorkerRequest(data)) {
    scope.postMessage({ type: 'error', name: 'TypeError', message: 'Malformed export request', setup: true })
    return
  }
  const { job, media, fonts } = data
  try {
    if (typeof OffscreenCanvas === 'undefined') throw new PipelineSetupError('OffscreenCanvas is not available in workers')
    if (fonts.length) {
      if (!scope.fonts) throw new PipelineSetupError('FontFaceSet is not available in workers')
      const loaded = await loadFontSpecs(fonts, scope.fonts)
      const missing = [...new Set(fonts.map((f) => f.family))].filter((f) => !loaded.has(f.toLowerCase()))
      // Rendering without the caption font would not match the preview: let the main thread do it.
      if (missing.length) throw new PipelineSetupError(`Fonts failed to load in the export worker: ${missing.join(', ')}`)
    }
    let last = 0
    const result = await runPipeline(job, media, (progress) => {
      const now = performance.now()
      if (progress.phase !== 'video' || progress.progress >= 1 || now - last > 100) {
        last = now
        scope.postMessage({ type: 'progress', progress })
      }
    })
    scope.postMessage({ type: 'done', result }, [result.buffer])
  } catch (err) {
    const error = err as Error
    scope.postMessage({ type: 'error', name: error.name, message: error.message, setup: error instanceof PipelineSetupError })
  }
}
