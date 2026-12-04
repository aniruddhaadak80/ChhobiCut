import { GIFEncoder, applyPalette, quantize } from 'gifenc'
import type { FrameSink } from './webcodecs'

/**
 * Animated GIF writer (gifenc, pure JS, runs in the worker). Each frame gets its own
 * 256-colour palette, which keeps caption colours clean on gradients.
 */
export function createGifSink(width: number, height: number, fps: number, ctx: OffscreenCanvasRenderingContext2D): FrameSink {
  const gif = GIFEncoder({ initialCapacity: width * height * 4 })
  const delay = Math.round(1000 / fps)
  return {
    description: 'gif',
    async addFrame() {
      const { data } = ctx.getImageData(0, 0, width, height)
      const palette = quantize(data, 256, { format: 'rgb565' })
      const index = applyPalette(data, palette, 'rgb565')
      gif.writeFrame(index, width, height, { palette, delay, repeat: 0 })
    },
    async finish() {
      gif.finish()
      const bytes = gif.bytesView()
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    },
    async cancel() {
      /* nothing held */
    },
  }
}
