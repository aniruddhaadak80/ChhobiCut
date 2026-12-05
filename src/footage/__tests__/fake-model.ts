/** A deterministic stand-in for CLIP in tests: bag-of-words hashed into a unit vector. */
import { normalize, tokens } from '../search'
import type { FootageClip, FootageIndex } from '../types'
import type { MediaRef } from '../../nle/schema'

export const DIM = 64

export function fakeEmbed(text: string): Float32Array {
  const v = new Float32Array(DIM)
  for (const w of tokens(text)) {
    let h = 2166136261
    for (const ch of w) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619)
    v[Math.abs(h) % DIM] += 1
  }
  return normalize(v)
}

export function media(id: string, name: string, duration = 12, kind: MediaRef['kind'] = 'video'): MediaRef {
  return { id, name, kind, mime: kind === 'image' ? 'image/jpeg' : 'video/mp4', duration, width: 1920, height: 1080, hasAudio: kind === 'video' }
}

/** One clip whose frame at `hot` seconds shows `scene` and the rest show `other`. */
export function clip(id: string, name: string, scene: string, hot = 6, other = 'blank wall grey'): FootageClip {
  const frames = [0, 2, 4, 6, 8, 10].map((t) => ({ t, v: fakeEmbed(t === hot ? scene : other) }))
  return { media: media(id, name), frames }
}

export function library(): FootageIndex {
  return {
    model: 'fake-clip',
    dim: DIM,
    clips: [
      clip('med_edit', 'IMG_0001.mp4', 'editor timeline videos edit fastest way', 6),
      clip('med_rec', 'IMG_0002.mp4', 'record everything one take camera stopping', 4),
      clip('med_cap', 'IMG_0003.mp4', 'captions keep people watching very end screen', 8),
      clip('med_hook', 'hook-promise.mp4', 'start hook promise pay fast', 2),
      clip('med_cat', 'cat_on_sofa.mp4', 'cat sleeping sofa', 6),
    ],
  }
}

export function vectorsFor(texts: readonly string[]): Map<string, Float32Array> {
  return new Map(texts.map((t) => [t, fakeEmbed(t)]))
}
