// Self-hosted ffmpeg.wasm core: Vite copies these files into dist/assets, so the fallback makes no
// third-party requests. It is the single-threaded build, which needs no SharedArrayBuffer and
// therefore no COOP/COEP headers (GitHub Pages and Vercel defaults work).
import coreURL from '@ffmpeg/core?url'
import wasmURL from '@ffmpeg/core/wasm?url'
import { audioBitrate, x264Crf, videoBitrate } from './presets'
import { encodeWav } from './sources'
import type { AudioPCM, ExportProgressFn } from './types'
import type { FrameSink } from './webcodecs'

export const FFMPEG_CORE_URL = coreURL
export const FFMPEG_WASM_URL = wasmURL

type FFmpegInstance = InstanceType<(typeof import('@ffmpeg/ffmpeg'))['FFmpeg']>

async function loadFfmpeg(onProgress: ExportProgressFn): Promise<FFmpegInstance> {
  onProgress({ phase: 'prepare', progress: 0, detail: 'Loading ffmpeg.wasm (first time only, ~31 MB)' })
  const { FFmpeg } = await import('@ffmpeg/ffmpeg')
  const ffmpeg = new FFmpeg()
  // Absolute URLs: the core is imported from inside ffmpeg's own module worker.
  await ffmpeg.load({ coreURL: new URL(coreURL, location.href).href, wasmURL: new URL(wasmURL, location.href).href })
  return ffmpeg
}

/**
 * Fallback encoder for browsers without WebCodecs encoders (older Safari / Firefox): frames from
 * the shared compositor are written as JPEG (PNG for the transparent overlay) and encoded with
 * ffmpeg.wasm (libx264 + AAC, or VP9 with alpha). Slower than WebCodecs, but works everywhere.
 */
export async function createFfmpegSink(opts: {
  format: 'mp4' | 'webm-overlay'
  width: number
  height: number
  fps: number
  quality?: number
  audio: AudioPCM | null
  onProgress: ExportProgressFn
}): Promise<FrameSink & { terminate(): void }> {
  const ffmpeg = await loadFfmpeg(opts.onProgress)
  const overlay = opts.format === 'webm-overlay'
  const ext = overlay ? 'png' : 'jpg'
  let frames = 0
  const name = (i: number) => `f${String(i).padStart(6, '0')}.${ext}`
  return {
    description: overlay ? 'ffmpeg.wasm libvpx-vp9 + alpha' : `ffmpeg.wasm libx264${opts.audio ? ' + aac' : ''}`,
    terminate: () => ffmpeg.terminate(),
    async addFrame(canvas, index) {
      const type = overlay ? 'image/png' : 'image/jpeg'
      const blob =
        'convertToBlob' in canvas
          ? await canvas.convertToBlob({ type, quality: 0.92 })
          : await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), type, 0.92))
      await ffmpeg.writeFile(name(index), new Uint8Array(await blob.arrayBuffer()))
      frames = Math.max(frames, index + 1)
    },
    async finish() {
      const args = ['-framerate', String(opts.fps), '-i', `f%06d.${ext}`]
      const out = overlay ? 'out.webm' : 'out.mp4'
      if (overlay) {
        args.push('-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', String(videoBitrate(opts.width, opts.height, opts.fps, opts.quality)))
        args.push('-deadline', 'realtime', '-cpu-used', '8', '-auto-alt-ref', '0', '-an', out)
      } else {
        if (opts.audio && opts.audio.channels.length) {
          await ffmpeg.writeFile('a.wav', encodeWav(opts.audio.channels, opts.audio.sampleRate))
          args.push('-i', 'a.wav', '-c:a', 'aac', '-b:a', String(audioBitrate(opts.quality)), '-shortest')
        }
        args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(x264Crf(opts.quality)), '-pix_fmt', 'yuv420p')
        args.push('-r', String(opts.fps), '-movflags', '+faststart', out)
      }
      const onFfProgress = ({ progress }: { progress: number }) =>
        opts.onProgress({ phase: 'finalize', progress: Math.max(0, Math.min(1, progress)), detail: 'Encoding with ffmpeg.wasm' })
      ffmpeg.on('progress', onFfProgress)
      try {
        const code = await ffmpeg.exec(args)
        if (code !== 0) throw new Error(`ffmpeg.wasm exited with code ${code}`)
        const data = (await ffmpeg.readFile(out)) as Uint8Array
        return data.slice().buffer as ArrayBuffer
      } finally {
        ffmpeg.off('progress', onFfProgress)
        ffmpeg.terminate()
      }
    },
    async cancel() {
      ffmpeg.terminate()
    },
  }
}
