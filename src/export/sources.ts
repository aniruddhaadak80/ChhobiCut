import { createObjectUrl, setMediaSource } from '../lib/object-url'

/** A <video> element that can be seeked frame by frame for export. */
export interface FrameSource {
  video: HTMLVideoElement
  width: number
  height: number
  seek(t: number): Promise<void>
  dispose(): void
}

export async function createFrameSource(blob: Blob): Promise<FrameSource> {
  const url = createObjectUrl(blob)
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  setMediaSource(video, url)
  await new Promise<void>((resolve, reject) => {
    video.onloadeddata = () => resolve()
    video.onerror = () => reject(new Error('Could not load the video for export'))
  })
  let last = -1
  return {
    video,
    width: video.videoWidth,
    height: video.videoHeight,
    seek(t: number) {
      const target = Math.max(0, Math.min(t, Math.max(0, video.duration - 0.001)))
      if (Math.abs(target - last) < 1e-4) return Promise.resolve()
      last = target
      return new Promise<void>((resolve) => {
        const done = () => {
          video.removeEventListener('seeked', done)
          resolve()
        }
        video.addEventListener('seeked', done)
        video.currentTime = target
      })
    },
    dispose() {
      video.removeAttribute('src')
      video.load()
      URL.revokeObjectURL(url)
    },
  }
}

/** Decode the file's audio at `sampleRate` (null when the file has no audio track). */
export async function decodeAudioFull(blob: Blob, sampleRate = 48000): Promise<{ channels: Float32Array[]; sampleRate: number } | null> {
  const Ctx = globalThis.AudioContext
  if (!Ctx) return null
  let ctx: AudioContext
  try {
    ctx = new Ctx({ sampleRate })
  } catch {
    ctx = new Ctx()
  }
  try {
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer())
    const channels = Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, c) => buf.getChannelData(c).slice())
    return { channels, sampleRate: buf.sampleRate }
  } catch {
    return null
  } finally {
    void ctx.close().catch(() => undefined)
  }
}

/** 16-bit PCM WAV encoder (used by the ffmpeg.wasm fallback). */
export function encodeWav(channels: Float32Array[], sampleRate: number): Uint8Array {
  const n = channels[0]?.length ?? 0
  const ch = channels.length
  const buf = new ArrayBuffer(44 + n * ch * 2)
  const v = new DataView(buf)
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF')
  v.setUint32(4, 36 + n * ch * 2, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, ch, true)
  v.setUint32(24, sampleRate, true)
  v.setUint32(28, sampleRate * ch * 2, true)
  v.setUint16(32, ch * 2, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, n * ch * 2, true)
  let o = 44
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i]))
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true)
      o += 2
    }
  }
  return new Uint8Array(buf)
}
