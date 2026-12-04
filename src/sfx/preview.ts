/**
 * Preview playback of the auto sound effects: fires the bundled samples through WebAudio as the
 * playhead crosses each event (same events as the export mix, mapped back to source time).
 */
import { editedToSourceTime } from '../engine/cutlist'
import type { TimeRange } from '../engine/types'
import { sfxUrl } from './bank'
import { SFX_PEAK, type SfxEvent, type SfxKind } from './events'

let ctx: AudioContext | null = null
const buffers = new Map<SfxKind, Promise<AudioBuffer | null>>()

function audio(): AudioContext | null {
  if (typeof AudioContext === 'undefined') return null
  ctx ??= new AudioContext()
  return ctx
}

function buffer(kind: SfxKind): Promise<AudioBuffer | null> {
  let b = buffers.get(kind)
  if (!b) {
    const a = audio()
    b = a
      ? fetch(sfxUrl(kind))
          .then((r) => r.arrayBuffer())
          .then((d) => a.decodeAudioData(d))
          .catch(() => null)
      : Promise.resolve(null)
    buffers.set(kind, b)
  }
  return b
}

/** Source-time cue list for preview from edited-time events. */
export function previewCues(events: readonly SfxEvent[], kept: readonly TimeRange[]): (SfxEvent & { src: number })[] {
  return events.map((e) => ({ ...e, src: editedToSourceTime(Math.max(0, e.t - SFX_PEAK[e.kind]), kept) }))
}

/** Tracks the playhead and triggers cues it passes over during normal playback. */
export class SfxPreview {
  private last = -1
  cues: (SfxEvent & { src: number })[] = []
  volume = 0.6

  /** Call every animation frame with the media time. */
  tick(time: number, playing: boolean): void {
    const prev = this.last
    this.last = time
    if (!playing || !this.cues.length || prev < 0) return
    // Seeks and cut-skips jump far: only fire for small forward steps.
    if (time <= prev || time - prev > 0.25) {
      // A cut skip still deserves its whoosh: fire the cue sitting at the jump target.
      const at = this.cues.find((c) => c.kind === 'whoosh' && Math.abs(c.src - time) < 0.06)
      if (at && time > prev) this.fire(at)
      return
    }
    for (const c of this.cues) if (c.src > prev && c.src <= time) this.fire(c)
  }

  private fire(c: SfxEvent): void {
    const a = audio()
    if (!a) return
    void buffer(c.kind).then((b) => {
      if (!b) return
      if (a.state === 'suspended') void a.resume()
      const src = a.createBufferSource()
      src.buffer = b
      const g = a.createGain()
      g.gain.value = this.volume * c.gain
      src.connect(g).connect(a.destination)
      src.start()
    })
  }

  /** Warm the sample cache (call when SFX get enabled). */
  preload(): void {
    void buffer('whoosh')
    void buffer('pop')
  }
}
