/**
 * CLIP / SigLIP image and text towers through transformers.js. The loader takes the library's
 * classes as arguments so tests can pass fakes (no download, no ONNX runtime).
 */
import { normalize } from './search'
import type { RgbaFrame } from './protocol'

export type EmbedDevice = 'webgpu' | 'wasm' | 'cpu'

interface Tensor {
  data: Float32Array | number[]
  dims: number[]
}
type Model = ((inputs: Record<string, unknown>) => Promise<Record<string, Tensor | undefined>>) & { dispose?: () => Promise<unknown> }

/** The subset of @huggingface/transformers the embedder uses. */
export interface TransformersLike {
  AutoProcessor: { from_pretrained(id: string, o?: object): Promise<(images: unknown) => Promise<Record<string, unknown>>> }
  AutoTokenizer: { from_pretrained(id: string, o?: object): Promise<(texts: string[], o: object) => Record<string, unknown>> }
  CLIPVisionModelWithProjection: { from_pretrained(id: string, o?: object): Promise<Model> }
  CLIPTextModelWithProjection: { from_pretrained(id: string, o?: object): Promise<Model> }
  RawImage: new (data: Uint8ClampedArray, width: number, height: number, channels: number) => unknown
}

export interface Embedder {
  device: EmbedDevice
  images(frames: readonly RgbaFrame[]): Promise<Float32Array[]>
  texts(texts: readonly string[]): Promise<Float32Array[]>
  dispose(): Promise<void>
}

/** Split a [n, d] tensor into unit-length rows. */
export function rows(t: Tensor | undefined): Float32Array[] {
  if (!t) throw new Error('Model returned no embeddings')
  const [n, d] = t.dims.length === 2 ? t.dims : [1, t.dims.at(-1) ?? 0]
  const data = t.data instanceof Float32Array ? t.data : Float32Array.from(t.data)
  return Array.from({ length: n }, (_, i) => normalize(data.slice(i * d, (i + 1) * d)))
}

/** Load both towers on the first device that works (WebGPU, then WASM / CPU). */
export async function loadEmbedder(tf: TransformersLike, modelId: string, devices: readonly EmbedDevice[], onProgress?: (p: number) => void): Promise<Embedder> {
  let last: unknown = null
  for (const device of devices) {
    try {
      const files = new Map<string, number>()
      const progress_callback = (e: { status?: string; file?: string; progress?: number }) => {
        if (e.status === 'progress' && e.file && typeof e.progress === 'number') {
          files.set(e.file, e.progress / 100)
          onProgress?.([...files.values()].reduce((a, b) => a + b, 0) / Math.max(4, files.size))
        }
      }
      const opts = { device, dtype: device === 'webgpu' ? 'fp16' : 'q8', progress_callback }
      const [processor, tokenizer, vision, text] = await Promise.all([
        tf.AutoProcessor.from_pretrained(modelId, { progress_callback }),
        tf.AutoTokenizer.from_pretrained(modelId, { progress_callback }),
        tf.CLIPVisionModelWithProjection.from_pretrained(modelId, opts),
        tf.CLIPTextModelWithProjection.from_pretrained(modelId, opts),
      ])
      onProgress?.(1)
      return {
        device,
        async images(frames) {
          const imgs = frames.map((f) => new tf.RawImage(f.data, f.width, f.height, 4))
          const inputs = await processor(imgs)
          const out = await vision(inputs)
          return rows(out.image_embeds)
        },
        async texts(texts) {
          const inputs = tokenizer([...texts], { padding: 'max_length', truncation: true })
          const out = await text(inputs)
          return rows(out.text_embeds)
        },
        async dispose() {
          await Promise.all([vision.dispose?.(), text.dispose?.()].map((p) => Promise.resolve(p).catch(() => undefined)))
        },
      }
    } catch (e) {
      last = e
    }
  }
  throw last instanceof Error ? last : new Error('Could not load the footage search model')
}
