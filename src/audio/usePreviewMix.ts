import { useEffect, useMemo, useState } from 'react'
import { useSyncExternalStore } from 'react'
import { useEdit } from '../app/useEdit'
import { decodeAudioFull } from '../export/sources'
import { spliceAudio } from '../export/render-plan'
import { getMedia, subscribeMedia } from '../state/media'
import { getProject, useProject } from '../state/store'
import { duckRegions, mediaKey, musicLoop } from './apply'
import { blendDenoised, toMono } from './denoise-core'
import { integratedLoudness } from './loudness'
import type { PreviewMix } from './preview'
import { audioActive, audioOf, dbToGain, LUFS_TARGETS } from './settings'
import { setAudioStatus } from './status'

type Pcm = { channels: Float32Array[]; sampleRate: number }

let decoded: { blob: Blob; promise: Promise<Pcm | null> } | null = null
function decodeOnce(blob: Blob): Promise<Pcm | null> {
  if (decoded?.blob !== blob) decoded = { blob, promise: decodeAudioFull(blob).catch(() => null) }
  return decoded.promise
}

const useMediaBlob = () => useSyncExternalStore(subscribeMedia, () => getMedia()?.blob ?? null, () => null)

/**
 * Builds the preview mix for the open project: decodes the source once, runs noise removal in the
 * worker (shared with the export), estimates the loudness make-up gain and prepares the music loop.
 */
export function usePreviewMix(): PreviewMix | null {
  const blob = useMediaBlob()
  const audioRaw = useProject((p) => p.audio)
  const words = useProject((p) => p.words)
  const autoCuts = useProject((p) => p.autoCuts)
  const projectId = useProject((p) => p.id)
  const edit = useEdit()
  const a = useMemo(() => audioOf({ audio: audioRaw }), [audioRaw])
  const needVoice = !!blob && ((a.denoise.enabled && a.denoise.strength > 0) || a.loudness.target !== 'off')

  const [dry, setDry] = useState<Pcm | null>(null)
  const [wet, setWet] = useState<Float32Array | null>(null)
  const [loop, setLoop] = useState<{ data: Float32Array; key: string } | null>(null)
  const [lufs, setLufs] = useState<number | null>(null)

  // Decoded source voice.
  useEffect(() => {
    if (!needVoice || !blob) return
    let live = true
    void decodeOnce(blob).then((d) => live && setDry(d))
    return () => {
      live = false
    }
  }, [needVoice, blob])

  // Noise removal (worker; cached per media).
  const denoiseOn = a.denoise.enabled && a.denoise.strength > 0
  useEffect(() => {
    if (!denoiseOn || !dry || !blob) {
      setAudioStatus({ denoise: 'idle', progress: 0 })
      return
    }
    let live = true
    setAudioStatus({ denoise: 'working', progress: 0 })
    import('./denoise')
      .then(({ cleanVoice }) => cleanVoice(mediaKey(blob), dry.channels, dry.sampleRate, (p) => live && setAudioStatus({ progress: p })))
      .then((w) => {
        if (!live) return
        setWet(w)
        setAudioStatus({ denoise: 'ready', progress: 1 })
      })
      .catch((e: Error) => {
        if (!live) return
        console.warn('[audio] noise removal failed:', e.message)
        setAudioStatus({ denoise: 'error' })
      })
    return () => {
      live = false
    }
  }, [denoiseOn, dry, blob])

  // Loudness estimate of the edited voice (debounced: strength slider drags).
  const strength = a.denoise.strength
  const wetUsed = denoiseOn ? wet : null
  useEffect(() => {
    if (!dry || a.loudness.target === 'off') {
      setAudioStatus({ measuredLufs: null })
      return
    }
    const id = setTimeout(() => {
      const mono = toMono(dry.channels)
      const voice = wetUsed ? blendDenoised([mono], wetUsed, strength)[0] : mono
      const [spliced] = spliceAudio([voice], dry.sampleRate, edit.kept.length ? edit.kept : [{ start: 0, end: voice.length / dry.sampleRate }])
      // Mono measured once; identical channels add 10·log10(n) dB.
      const l = integratedLoudness([spliced], dry.sampleRate) + 10 * Math.log10(Math.max(1, dry.channels.length))
      setLufs(Number.isFinite(l) ? l : null)
      setAudioStatus({ measuredLufs: Number.isFinite(l) ? l : null })
    }, 250)
    return () => clearTimeout(id)
  }, [dry, wetUsed, strength, edit.kept, a.loudness.target])

  // Music loop (bed or uploaded file).
  const musicKey = a.music.enabled ? (a.music.source.kind === 'bed' ? `bed:${a.music.source.id}` : `file:${projectId}:${a.music.source.at}`) : null
  useEffect(() => {
    if (!musicKey) return
    let live = true
    const p = getProject()
    if (!p) return
    musicLoop(p, audioOf(p), 48000)
      .then((l) => {
        if (!live) return
        setLoop(l ? { data: l.data, key: musicKey } : null)
        setAudioStatus({ musicError: !l })
      })
      .catch(() => live && setAudioStatus({ musicError: true }))
    return () => {
      live = false
    }
  }, [musicKey])

  const regions = useMemo(() => duckRegions({ words, autoCuts }, edit.kept, needVoice ? dry : null), [words, autoCuts, edit.kept, needVoice, dry])

  return useMemo(() => {
    if (!blob || !audioActive(a)) return null
    const target = a.loudness.target === 'off' ? null : LUFS_TARGETS[a.loudness.target]
    const gain = target != null && lufs != null && dry ? dbToGain(Math.min(24, target - lufs)) : 1
    const music =
      a.music.enabled && loop && loop.key === musicKey
        ? {
            loop: loop.data,
            sampleRate: 48000,
            volume: dbToGain(a.music.volumeDb),
            fadeIn: a.music.fadeIn,
            fadeOut: a.music.fadeOut,
            total: edit.editedDuration,
            regions: a.music.duck ? regions : [],
            depth: dbToGain(-Math.abs(a.music.duckDb)),
          }
        : null
    return {
      dry: needVoice ? dry : null,
      wet: denoiseOn ? wet : null,
      strength: a.denoise.strength,
      gain,
      limit: target != null,
      music,
      kept: edit.kept,
    }
  }, [blob, a, lufs, loop, musicKey, edit.editedDuration, edit.kept, regions, needVoice, dry, denoiseOn, wet])
}
