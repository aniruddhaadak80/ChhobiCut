/**
 * Live preview of the pro-audio chain through WebAudio, kept in sync with the (hidden) preview
 * video: the processed voice (denoised, loudness-matched) replaces the video's own audio, and the
 * music bed plays on the edited timeline with the same fades and duck envelope as the export.
 * A/B bypass hands the audio straight back to the video.
 */
import type { TimeRange } from '../engine/types'
import { sourceToEditedTime } from '../engine/cutlist'
import { duckGainAt } from './duck'
import { fadeAt } from './music'

export interface PreviewMix {
  /** Full-source voice (source timeline); null = let the <video> play its own audio. */
  dry: { channels: Float32Array[]; sampleRate: number } | null
  /** Denoised mono voice (same timeline as `dry`). */
  wet: Float32Array | null
  strength: number
  /** Loudness make-up gain (linear) applied to everything. */
  gain: number
  /** Engage the true-peak-ish limiter (loudness on). */
  limit: boolean
  music: {
    loop: Float32Array
    sampleRate: number
    volume: number
    fadeIn: number
    fadeOut: number
    total: number
    regions: TimeRange[]
    depth: number
  } | null
  kept: TimeRange[]
}

const DRIFT = 0.15

interface Running {
  nodes: AudioBufferSourceNode[]
  offset: number
  at: number
}

export class AudioProPreview {
  private ctx: AudioContext | null = null
  private master!: GainNode
  private limiter!: DynamicsCompressorNode
  private dryGain!: GainNode
  private wetGain!: GainNode
  private musicGain!: GainNode
  private voiceGate!: GainNode
  private dryBuf: AudioBuffer | null = null
  private wetBuf: AudioBuffer | null = null
  private musicBuf: AudioBuffer | null = null
  private voice: Running | null = null
  private bed: Running | null = null
  private mix: PreviewMix | null = null
  private ownsVideoVolume = false
  bypass = false
  /** True inside a censored span: the WebAudio voice is silenced (the censor plays its own bleep). */
  gate = false

  private audio(): AudioContext | null {
    if (this.ctx) return this.ctx
    if (typeof AudioContext === 'undefined') return null
    const ctx = new AudioContext()
    this.master = ctx.createGain()
    this.limiter = ctx.createDynamicsCompressor()
    this.dryGain = ctx.createGain()
    this.wetGain = ctx.createGain()
    this.musicGain = ctx.createGain()
    this.voiceGate = ctx.createGain()
    this.dryGain.connect(this.voiceGate)
    this.wetGain.connect(this.voiceGate)
    this.voiceGate.connect(this.master)
    this.musicGain.connect(this.master)
    this.master.connect(ctx.destination)
    this.ctx = ctx
    return ctx
  }

  /** Update what plays. Buffers are rebuilt only when their data changes. */
  set(mix: PreviewMix | null): void {
    const prev = this.mix
    this.mix = mix
    const ctx = mix && (mix.dry || mix.music) ? this.audio() : this.ctx
    if (!ctx || !mix) {
      this.stopAll()
      return
    }
    if (mix.dry !== prev?.dry) {
      this.stopVoice()
      this.dryBuf = mix.dry ? toBuffer(ctx, mix.dry.channels, mix.dry.sampleRate) : null
    }
    if (mix.wet !== prev?.wet) {
      this.stopVoice()
      this.wetBuf = mix.wet && mix.dry ? toBuffer(ctx, [mix.wet], mix.dry.sampleRate) : null
    }
    if (mix.music?.loop !== prev?.music?.loop) {
      this.stopBed()
      this.musicBuf = mix.music ? toBuffer(ctx, [mix.music.loop], mix.music.sampleRate) : null
    }
    const s = this.wetBuf ? mix.strength : 0
    this.dryGain.gain.value = 1 - s
    this.wetGain.gain.value = s
    // Limiter in or out of the chain.
    this.master.disconnect()
    if (mix.limit) {
      this.limiter.threshold.value = -1.5
      this.limiter.knee.value = 0
      this.limiter.ratio.value = 20
      this.limiter.attack.value = 0.002
      this.limiter.release.value = 0.08
      this.master.connect(this.limiter).connect(ctx.destination)
    } else this.master.connect(ctx.destination)
  }

  /** Call every animation frame with the media time. */
  tick(time: number, video: HTMLVideoElement | null): void {
    const ctx = this.ctx
    const mix = this.mix
    const playing = !!video && !video.paused
    const voiceOn = !this.bypass && !!mix && !!this.dryBuf
    const bedOn = !this.bypass && !!mix?.music && !!this.musicBuf
    // Hand the voice to WebAudio (or back to the video).
    if (video) {
      if (voiceOn) {
        // Every frame: the censor preview may have restored the element's volume.
        if (video.volume !== 0) video.volume = 0
        this.ownsVideoVolume = true
      } else if (!voiceOn && this.ownsVideoVolume) {
        video.volume = 1
        this.ownsVideoVolume = false
      }
    }
    if (!ctx || !mix || !playing || (!voiceOn && !bedOn)) {
      this.stopAll()
      return
    }
    if (ctx.state === 'suspended') void ctx.resume()
    const rate = video?.playbackRate ?? 1
    this.master.gain.value = (video?.muted ? 0 : 1) * (this.bypass ? 1 : mix.gain)
    this.voiceGate.gain.setTargetAtTime(this.gate ? 0 : 1, ctx.currentTime, 0.004)
    if (voiceOn) {
      if (!this.voice || Math.abs(expected(this.voice, ctx, rate) - time) > DRIFT) {
        this.stopVoice()
        const nodes: AudioBufferSourceNode[] = []
        for (const [buf, gain] of [
          [this.dryBuf, this.dryGain],
          [this.wetBuf, this.wetGain],
        ] as const) {
          if (!buf || time >= buf.duration) continue
          const src = ctx.createBufferSource()
          src.buffer = buf
          src.playbackRate.value = rate
          src.connect(gain)
          src.start(ctx.currentTime, time)
          nodes.push(src)
        }
        this.voice = { nodes, offset: time, at: ctx.currentTime }
      }
    } else this.stopVoice()
    if (bedOn && mix.music && this.musicBuf) {
      const m = mix.music
      const e = sourceToEditedTime(time, mix.kept) ?? nearestEdited(time, mix.kept)
      if (!this.bed || Math.abs(expected(this.bed, ctx, rate) - e) > DRIFT) {
        this.stopBed()
        const src = ctx.createBufferSource()
        src.buffer = this.musicBuf
        src.loop = true
        src.playbackRate.value = rate
        src.connect(this.musicGain)
        src.start(ctx.currentTime, e % this.musicBuf.duration)
        this.bed = { nodes: [src], offset: e, at: ctx.currentTime }
      }
      const g = m.volume * fadeAt(e, m.total, m.fadeIn, m.fadeOut) * duckGainAt(m.regions, e + 0.05, { depth: m.depth })
      this.musicGain.gain.setTargetAtTime(g, ctx.currentTime, 0.03)
    } else this.stopBed()
  }

  private stopVoice(): void {
    this.voice?.nodes.forEach(stop)
    this.voice = null
  }
  private stopBed(): void {
    this.bed?.nodes.forEach(stop)
    this.bed = null
  }
  stopAll(): void {
    this.stopVoice()
    this.stopBed()
  }

  /** Give the audio back to the video and release the context. */
  dispose(video: HTMLVideoElement | null): void {
    this.stopAll()
    if (video && this.ownsVideoVolume) video.volume = 1
    this.ownsVideoVolume = false
    void this.ctx?.close().catch(() => undefined)
    this.ctx = null
  }

  /** For tests: is WebAudio currently driving the voice / the bed? */
  get state(): { voice: boolean; music: boolean } {
    return { voice: !!this.voice, music: !!this.bed }
  }
}

function stop(n: AudioBufferSourceNode): void {
  try {
    n.stop()
  } catch {
    /* already stopped */
  }
  n.disconnect()
}

function expected(r: Running, ctx: AudioContext, rate: number): number {
  return r.offset + (ctx.currentTime - r.at) * rate
}

function nearestEdited(t: number, kept: readonly TimeRange[]): number {
  let off = 0
  for (const r of kept) {
    if (t < r.start) return off
    off += r.end - r.start
  }
  return off
}

function toBuffer(ctx: AudioContext, channels: readonly Float32Array[], sampleRate: number): AudioBuffer | null {
  const n = channels[0]?.length ?? 0
  if (!n) return null
  const b = ctx.createBuffer(channels.length, n, sampleRate)
  channels.forEach((c, i) => b.copyToChannel(c as Float32Array<ArrayBuffer>, i))
  return b
}
