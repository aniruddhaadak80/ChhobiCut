/**
 * On-device text-to-speech voices for dubbing and voiceover (transformers.js). Nothing is
 * downloaded until the user runs a dub; weights are then cached by the browser / CLI cache.
 *
 * Licences matter here: Meta's MMS-TTS weights are CC-BY-NC-4.0, so they are never bundled
 * and only download after the user acknowledges the non-commercial licence. A permissive voice
 * (Kokoro, Apache-2.0) is planned; the catalogue already carries a licence flag per voice.
 * SpeechT5 is left out on purpose: its ONNX export fails in the current transformers.js.
 */
export type VoiceKind = 'speecht5' | 'vits'

export interface Voice {
  /** Language this voice speaks (ISO 639-1). */
  lang: string
  /** Hugging Face model id (ONNX, transformers.js layout). */
  id: string
  kind: VoiceKind
  label: string
  licence: string
  /** True when the licence forbids commercial use (needs an explicit opt-in). */
  nonCommercial: boolean
  /** Approximate one-time download in MB. */
  sizeMB: number
  /** SpeechT5 only: speaker embedding file. */
  speakerEmbeddings?: string
}

export const SPEECHT5_SPEAKER = 'https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/speaker_embeddings.bin'

const mms = (lang: string, code: string, label: string, id = `Xenova/mms-tts-${code}`): Voice => ({
  lang,
  id,
  kind: 'vits',
  label: `MMS-TTS ${label}`,
  licence: 'CC-BY-NC-4.0',
  nonCommercial: true,
  sizeMB: 40,
})

export const VOICES: readonly Voice[] = [
  mms('en', 'eng', 'English'),
  mms('hi', 'hin', 'हिन्दी'),
  // Community ONNX conversion of facebook/mms-tts-ben (same licence as the original).
  mms('bn', 'ben', 'বাংলা', 'payam1394/traxlate-mms-tts-ben'),
  mms('es', 'spa', 'Español'),
  mms('fr', 'fra', 'Français'),
  mms('de', 'deu', 'Deutsch'),
  mms('pt', 'por', 'Português'),
  mms('ru', 'rus', 'Русский'),
  mms('ar', 'ara', 'العربية'),
  mms('vi', 'vie', 'Tiếng Việt'),
  mms('ko', 'kor', '한국어'),
  mms('ro', 'ron', 'Română'),
]

/** Languages a dub can be spoken in. */
export const DUB_LANGS: readonly string[] = [...new Set(VOICES.map((v) => v.lang))]

export function voicesFor(lang: string): Voice[] {
  const l = lang.split('-')[0].toLowerCase()
  return VOICES.filter((v) => v.lang === l)
}

/** The default voice for a language, or a specific one by id. */
export function pickVoice(lang: string, id?: string): Voice | null {
  const list = voicesFor(lang)
  if (id) return list.find((v) => v.id === id) ?? null
  return list[0] ?? null
}

export function findVoice(id: string): Voice | null {
  return VOICES.find((v) => v.id === id) ?? null
}
