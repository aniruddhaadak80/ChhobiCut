/** Run a parsed voice command against the editor. Returns a message key for the toast. */
import { applyAutoCut, clearCuts } from '../app/actions'
import { pause, play } from '../app/player'
import { enhanceVoice } from '../audio/actions'
import type { MessageKey } from '../i18n'
import { getProject, redo, setUi, undo, updateProject } from '../state/store'
import type { VoiceCommand } from './commands'

export interface VoiceResult {
  ok: boolean
  key: MessageKey
  vars?: Record<string, string | number>
}

const LANGUAGE_NAMES: Record<string, string> = { bn: 'বাংলা', hi: 'हिन्दी', en: 'English', es: 'Español', fr: 'Français', ur: 'اردو', ta: 'தமிழ்', te: 'తెలుగు', mr: 'मराठी', gu: 'ગુજરાતી', pa: 'ਪੰਜਾਬੀ', ar: 'العربية', de: 'Deutsch', ja: '日本語' }

export function languageName(code: string): string {
  return LANGUAGE_NAMES[code] ?? code
}

export function runVoiceCommand(cmd: VoiceCommand): VoiceResult {
  const p = getProject()
  if (!p) return { ok: false, key: 'voice.noProject' }
  switch (cmd.type) {
    case 'undo':
      undo()
      return { ok: true, key: 'voice.done.undo' }
    case 'redo':
      redo()
      return { ok: true, key: 'voice.done.redo' }
    case 'play':
      play()
      return { ok: true, key: 'voice.done.play' }
    case 'pause':
      pause()
      return { ok: true, key: 'voice.done.pause' }
    case 'export':
      setUi({ dialog: 'export' })
      return { ok: true, key: 'voice.done.export' }
    case 'aspect':
      updateProject((pp) => ({ ...pp, reframe: { ...pp.reframe, aspect: cmd.aspect } }))
      return { ok: true, key: 'voice.done.aspect', vars: { aspect: cmd.aspect === 'original' ? 'Original' : cmd.aspect } }
    case 'cut-silence':
    case 'remove-fillers': {
      if (!p.words.length) return { ok: false, key: 'voice.needTranscript' }
      const silences = cmd.type === 'cut-silence' ? true : p.cutSettings.silences
      const fillers = cmd.type === 'remove-fillers' ? true : p.cutSettings.fillers
      updateProject((pp) => ({ ...pp, cutSettings: { ...pp.cutSettings, silences, fillers } }), { key: 'voice-cuts' })
      applyAutoCut()
      return { ok: true, key: cmd.type === 'cut-silence' ? 'voice.done.silence' : 'voice.done.fillers' }
    }
    case 'clear-cuts':
      clearCuts()
      return { ok: true, key: 'voice.done.clearCuts' }
    case 'denoise':
      enhanceVoice()
      return { ok: true, key: 'voice.done.denoise' }
    case 'captions': {
      const lang = cmd.language
      if (!p.words.length) {
        setUi({ dialog: 'transcribe', transcribeLanguage: lang })
        return { ok: true, key: 'voice.done.transcribe', vars: { language: lang ? languageName(lang) : '…' } }
      }
      if (lang && lang !== p.language) {
        // Translation downloads a large model: hand over to the AI panel instead of starting it blind.
        setUi({ panel: 'ai' })
        return { ok: true, key: 'voice.done.translate', vars: { language: languageName(lang) } }
      }
      return { ok: true, key: 'voice.done.captionsReady' }
    }
  }
}
