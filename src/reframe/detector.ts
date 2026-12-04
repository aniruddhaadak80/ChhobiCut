/**
 * Lazy MediaPipe face detector. The runtime (@mediapipe/tasks-vision), its wasm and the BlazeFace
 * model are all self-hosted (no CDN): nothing loads until auto-reframe is used.
 */
import type { FaceDetector } from '@mediapipe/tasks-vision'

export interface DetectedFace {
  /** Centre, normalised 0..1. */
  x: number
  y: number
  /** Box height / frame height. */
  size: number
  score: number
}

export function faceModelUrl(): string {
  return `${import.meta.env.BASE_URL}models/blaze_face_short_range.tflite`
}

let pending: Promise<FaceDetector> | null = null

export function loadFaceDetector(): Promise<FaceDetector> {
  pending ??= (async () => {
    const [vision, loader, binary] = await Promise.all([
      import('@mediapipe/tasks-vision'),
      import('@mediapipe/tasks-vision/vision_wasm_internal.js?url'),
      import('@mediapipe/tasks-vision/vision_wasm_internal.wasm?url'),
    ])
    const fileset = { wasmLoaderPath: loader.default, wasmBinaryPath: binary.default }
    const make = (delegate: 'GPU' | 'CPU') =>
      vision.FaceDetector.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: faceModelUrl(), delegate },
        runningMode: 'IMAGE',
        minDetectionConfidence: 0.5,
      })
    // CPU is plenty fast for a few samples per second and works everywhere (headless, no WebGL).
    return make('CPU')
  })()
  pending.catch(() => (pending = null))
  return pending
}

/** Faces in one frame (canvas / image / video frame). */
export function detectFaces(det: FaceDetector, image: HTMLCanvasElement | OffscreenCanvas | ImageBitmap | HTMLVideoElement, w: number, h: number): DetectedFace[] {
  const res = det.detect(image as HTMLCanvasElement)
  return res.detections.flatMap((d) => {
    const b = d.boundingBox
    if (!b || !w || !h) return []
    return [{ x: (b.originX + b.width / 2) / w, y: (b.originY + b.height / 2) / h, size: b.height / h, score: d.categories?.[0]?.score ?? 0 }]
  })
}
