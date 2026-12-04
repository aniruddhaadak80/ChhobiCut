import { saveMusic } from '../state/persist'
import { getProject, updateProject } from '../state/store'
import { audioOf, type AudioPro } from './settings'
import { setAudioStatus } from './status'

type Patch = { [K in keyof AudioPro]?: Partial<AudioPro[K]> }

/** Patch the project's audio settings (one undo step; slider drags coalesce by `key`). */
export function setAudio(patch: Patch | ((a: AudioPro) => Patch), key?: string): void {
  updateProject(
    (p) => {
      const cur = audioOf(p)
      const d = typeof patch === 'function' ? patch(cur) : patch
      return {
        ...p,
        audio: {
          denoise: { ...cur.denoise, ...d.denoise },
          loudness: { ...cur.loudness, ...d.loudness },
          music: { ...cur.music, ...d.music },
        },
      }
    },
    key ? { key } : {},
  )
}

/** Accepts common audio files; video files work too (their soundtrack is used). */
export const MUSIC_ACCEPT = 'audio/*,.mp3,.m4a,.aac,.wav,.ogg,.oga,.opus,.flac,.webm'

/** Store an uploaded music file for the open project and switch the bed to it. */
export async function uploadMusic(file: File): Promise<void> {
  const p = getProject()
  if (!p) return
  await saveMusic(p.id, file)
  setAudioStatus({ musicError: false })
  setAudio({ music: { enabled: true, source: { kind: 'file', name: file.name, at: Date.now() } } })
}

/** One-click "studio sound": noise removal on, -14 LUFS with a -1 dBTP ceiling. */
export function enhanceVoice(): void {
  setAudio({ denoise: { enabled: true }, loudness: { target: '-14', truePeak: -1 } })
}
