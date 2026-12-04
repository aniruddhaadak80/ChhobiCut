/** Viral-clip finder (same on-device heuristic scorer as the web app's AI panel). */
import { findClips as scoreClips } from '../../../src/ai/clips'
import { energyTrack } from '../../../src/ai/energy'
import { joinsWithoutSpaces } from '../../../src/engine/languages'
import type { Transcript } from '../../../src/engine/types'
import { decodeAudio16k } from './media'

export interface ClipSummary {
  id: string
  start: number
  end: number
  durationSec: number
  score: number
  hook: string
  reason: string
  text: string
  keywords: string[]
}

export interface FindClipsOptions {
  minSec?: number
  maxSec?: number
  maxClips?: number
  /** Media file: adds delivery energy to the score. */
  media?: string
  /** Pre-decoded 16 kHz mono audio (instead of `media`). */
  audio?: Float32Array
}

export async function findClips(transcript: Transcript, opts: FindClipsOptions = {}): Promise<ClipSummary[]> {
  const audio = opts.audio ?? (opts.media ? await decodeAudio16k(opts.media) : null)
  const clips = scoreClips(transcript.words, {
    minSec: opts.minSec,
    maxSec: opts.maxSec,
    maxClips: opts.maxClips,
    duration: transcript.durationSec,
    energy: audio ? energyTrack(audio) : null,
    spaced: !joinsWithoutSpaces(transcript.language),
  })
  return clips.map((c) => ({
    id: c.id,
    start: c.start,
    end: c.end,
    durationSec: Math.round((c.end - c.start) * 100) / 100,
    score: Math.round(c.score),
    hook: c.hookText,
    reason: c.reason,
    text: c.text,
    keywords: c.keywords,
  }))
}
