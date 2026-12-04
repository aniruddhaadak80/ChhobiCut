import type { TimeRange } from '../engine/types'
import { BLEEP_GAIN, BLEEP_HZ, CENSOR_RAMP } from './index'

/**
 * Live censor in the preview: inside a censored span the video's volume drops to 0 and, for
 * bleep, a 1 kHz tone plays at the export's level, so what you hear matches the exported mix.
 */
export class CensorPreview {
  ranges: TimeRange[] = []
  effect: 'bleep' | 'mute' | null = null
  private ctx: AudioContext | null = null
  private osc: { node: OscillatorNode; gain: GainNode } | null = null
  private ducked: HTMLVideoElement | null = null
  private volume = 1

  tick(time: number, video: HTMLVideoElement | null, playing: boolean): void {
    const inside = playing && !!this.effect && this.ranges.some((r) => time >= r.start && time < r.end)
    if (inside && video) {
      if (this.ducked !== video) {
        this.restore()
        this.ducked = video
        this.volume = video.volume
      }
      video.volume = 0
      if (this.effect === 'bleep' && !video.muted) this.startTone()
      else this.stopTone()
    } else {
      this.restore()
      this.stopTone()
    }
  }

  private startTone(): void {
    if (this.osc) return
    try {
      this.ctx ??= new AudioContext()
      void this.ctx.resume().catch(() => undefined)
      const node = this.ctx.createOscillator()
      node.frequency.value = BLEEP_HZ
      const gain = this.ctx.createGain()
      const now = this.ctx.currentTime
      gain.gain.setValueAtTime(0, now)
      gain.gain.linearRampToValueAtTime(BLEEP_GAIN, now + CENSOR_RAMP)
      node.connect(gain).connect(this.ctx.destination)
      node.start()
      this.osc = { node, gain }
    } catch {
      /* no Web Audio: the mute still applies */
    }
  }

  private stopTone(): void {
    if (!this.osc || !this.ctx) return
    const { node, gain } = this.osc
    const now = this.ctx.currentTime
    gain.gain.cancelScheduledValues(now)
    gain.gain.setValueAtTime(gain.gain.value, now)
    gain.gain.linearRampToValueAtTime(0, now + CENSOR_RAMP)
    node.stop(now + CENSOR_RAMP + 0.01)
    this.osc = null
  }

  private restore(): void {
    if (this.ducked) {
      this.ducked.volume = this.volume
      this.ducked = null
    }
  }

  dispose(): void {
    this.stopTone()
    this.restore()
    void this.ctx?.close().catch(() => undefined)
    this.ctx = null
  }
}
