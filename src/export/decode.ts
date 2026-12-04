import { ALL_FORMATS, BlobSource, Input, VideoSampleSink, type VideoSample } from 'mediabunny'
import { createFrameSource } from './sources'

/** One source frame, valid until the next frame is requested. */
export interface DecodedFrame {
  /** Call synchronously right before drawing; the returned image may not outlive the frame. */
  image(): CanvasImageSource | null
}

/**
 * Supplies source frames for a list of output times. The WebCodecs provider demuxes with
 * Mediabunny and decodes every packet once, in order; the element provider seeks a <video>
 * per frame (slow, but works everywhere).
 */
export interface FrameProvider {
  readonly kind: 'webcodecs' | 'element'
  /** Display size of the frames (after rotation / pixel aspect ratio). */
  readonly width: number
  readonly height: number
  frames(times: readonly number[]): AsyncGenerator<DecodedFrame, void, unknown>
  dispose(): void
}

/** Sequential WebCodecs decoder (works in a worker). Resolves null when this browser cannot decode the file. */
export async function createDecodedProvider(blob: Blob): Promise<FrameProvider | null> {
  if (typeof VideoDecoder === 'undefined') return null
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track || !(await track.canDecode())) {
      input.dispose()
      return null
    }
    const first = await track.getFirstTimestamp()
    const width = await track.getDisplayWidth()
    const height = await track.getDisplayHeight()
    const transformed = (await track.getRotation()) !== 0 || (await track.getFlip())
    const sink = new VideoSampleSink(track)
    // Rotated / flipped phone footage is normalised once per frame into this canvas.
    let upright: OffscreenCanvas | null = null
    let uprightCtx: OffscreenCanvasRenderingContext2D | null = null
    if (transformed) {
      upright = new OffscreenCanvas(width, height)
      uprightCtx = upright.getContext('2d', { alpha: false })
    }
    return {
      kind: 'webcodecs',
      width,
      height,
      async *frames(times) {
        let held: VideoSample | null = null
        const frame: DecodedFrame = {
          image() {
            if (!held) return null
            if (uprightCtx && upright) {
              held.drawWithFit(uprightCtx, { fit: 'fill' })
              return upright
            }
            return held.toCanvasImageSource()
          },
        }
        try {
          // Walk each monotonic run of output times (one per kept range) with a plain sequential
          // decode, which is several times faster than per-timestamp lookups. The frame shown at
          // time t is the last sample starting at or before t, as with <video>.currentTime.
          let idx = 0
          while (idx < times.length) {
            let end = idx + 1
            // A long jump forward (a big cut) starts a new run, which seeks instead of decoding the gap.
            while (end < times.length && times[end] >= times[end - 1] && times[end] - times[end - 1] < 1.5) end++
            const runStart = Math.max(times[idx], first)
            const it = sink.samples(runStart, Math.max(runStart, times[end - 1]) + 0.05)
            let next = await it.next()
            let fresh = false
            try {
              for (let k = idx; k < end; k++) {
                const t = Math.max(times[k], first) + 1e-6
                while (!next.done && (next.value.timestamp <= t || !fresh)) {
                  held?.close()
                  held = next.value
                  fresh = true
                  next = await it.next()
                }
                yield frame
              }
            } finally {
              if (!next.done) next.value.close()
              await it.return(undefined)
            }
            idx = end
          }
        } finally {
          held?.close()
        }
      },
      dispose() {
        input.dispose()
      },
    }
  } catch {
    input.dispose()
    return null
  }
}

/** Seek-per-frame <video> provider (main thread only). */
export async function createElementProvider(blob: Blob): Promise<FrameProvider> {
  const source = await createFrameSource(blob)
  return {
    kind: 'element',
    width: source.width,
    height: source.height,
    async *frames(times) {
      const frame: DecodedFrame = { image: () => source.video }
      for (const t of times) {
        await source.seek(t)
        yield frame
      }
    },
    dispose: () => source.dispose(),
  }
}

/** Best provider available in this context. */
export async function createFrameProvider(blob: Blob): Promise<FrameProvider> {
  const decoded = await createDecodedProvider(blob)
  if (decoded) return decoded
  if (typeof document === 'undefined') throw new Error('This browser cannot decode the video off the main thread')
  return createElementProvider(blob)
}
