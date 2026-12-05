/**
 * Which AI tools touched a project: the ledger the actions write (`project.aiLog`, with model ids)
 * plus what the project state itself proves (a bilingual line means translation ran, a face track
 * means the face detector ran …). Used for the export manifest and the visible badge.
 */
import { MODEL_IDS } from '../engine/models'
import type { ModelSize } from '../engine/types'
import { fxOf } from '../ai/fx'
import { audioOf } from '../audio/settings'
import { censorOf } from '../censor'
import type { Project } from '../state/project'
import { getProject, updateProject } from '../state/store'
import type { AiToolUse } from './provenance'

const key = (t: Pick<AiToolUse, 'tool' | 'task'>) => `${t.tool}:${t.task}`

/** Add (or refresh) a ledger entry. Bookkeeping only: never an undo step. */
export function recordAiUse(use: AiToolUse): void {
  if (!getProject()) return
  updateProject(
    (p) => {
      const list = (p.aiLog ?? []).filter((t) => key(t) !== key(use))
      return { ...p, aiLog: [...list, { ...use, at: use.at ?? Date.now() }].slice(-50) }
    },
    { undoable: false },
  )
}

export function whisperUse(model: ModelSize, device?: string): AiToolUse {
  return { tool: 'whisper', task: 'transcription', model: MODEL_IDS[model], kind: 'ai-model', runtime: device === 'webgpu' ? 'local-webgpu' : device === 'wasm' ? 'local-wasm' : 'local' }
}

/** Every tool that shaped the current edit, ledger first, then what the state implies. */
export function aiToolsFor(p: Project): AiToolUse[] {
  const out = new Map<string, AiToolUse>()
  for (const t of p.aiLog ?? []) out.set(key(t), t)
  const add = (t: AiToolUse) => {
    if (![...out.values()].some((x) => x.tool === t.tool || x.task === t.task)) out.set(key(t), t)
  }
  if (p.words.length) add({ tool: 'speech-recognition', task: 'transcription', kind: 'ai-model', runtime: 'local' })
  if (p.subtitles?.length) add({ tool: 'translation', task: 'translation', kind: 'ai-model', runtime: 'local' })
  const fx = fxOf(p)
  if (fx.faceTrack && fx.track) add({ tool: 'mediapipe-face', task: 'face-tracking reframe', model: 'MediaPipe BlazeFace', kind: 'ai-model', runtime: 'local' })
  if (fx.zoom.enabled) add({ tool: 'auto-zoom', task: 'emphasis zooms', kind: 'algorithmic', runtime: 'local' })
  if (fx.sfx.enabled) add({ tool: 'auto-sfx', task: 'sound effects', kind: 'algorithmic', runtime: 'local' })
  const audio = audioOf(p)
  if (audio.denoise.enabled) add({ tool: 'rnnoise', task: 'noise removal', model: 'RNNoise', kind: 'ai-model', runtime: 'local-wasm' })
  if (audio.music.enabled && audio.music.duck) add({ tool: 'auto-duck', task: 'music ducking', kind: 'algorithmic', runtime: 'local' })
  if (p.autoCuts.length) add({ tool: 'silence-detector', task: 'silence & filler cutting', kind: 'algorithmic', runtime: 'local' })
  if (censorOf(p).enabled) add({ tool: 'censor', task: 'profanity censor', kind: 'algorithmic', runtime: 'local' })
  return [...out.values()]
}

/** True when a trained model (not just rules) shaped the edit: the badge and disclosure turn on. */
export function usesAi(p: Project): boolean {
  return aiToolsFor(p).some((t) => t.kind === 'ai-model')
}
