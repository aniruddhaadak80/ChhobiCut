/**
 * ChhobiCut on-device transcription engine.
 * Main-thread entry: importing this never loads transformers.js; that happens inside the worker.
 */
export type {
  CaptionPage,
  Device,
  EngineProgress,
  LoadEngineOptions,
  ModelSize,
  ProgressCallback,
  TimeRange,
  Transcript,
  TranscribeOptions,
  Word,
} from './types'
export type { LoadResult } from './protocol'

export { loadEngine, transcribe, transcribeAudio, disposeEngine, getEngineInfo } from './client'
export { AudioDecodeError, decodeToMono16k, decodeWav, downmix, resampleLinear, splitIntoWindows } from './audio'
export { detectSilences, tightenWordEnds, frameRms, SAMPLE_RATE, type SilenceOptions } from './silence'
export { markFillers, isHardFiller, normalizeToken, type MarkFillersOptions } from './fillers'
export {
  buildCutList,
  mergeRanges,
  invertRanges,
  keptDuration,
  sourceToEditedTime,
  editedToSourceTime,
  remapTranscript,
  type CutListOptions,
} from './cutlist'
export { regroupWords, joinWords, type RegroupOptions } from './regroup'
export {
  toSRT,
  toVTT,
  toASS,
  toJSON,
  fromJSON,
  formatTimestamp,
  formatAssTime,
  hexToAssColor,
  type AssOptions,
  type VttOptions,
  type JsonExport,
} from './exporters'
export { supportedLanguages, WHISPER_LANGUAGES, isSupportedLanguage, isRtl, joinsWithoutSpaces, type LanguageCode, type LanguageInfo } from './languages'
export { MODEL_IDS, MODEL_SIZE_MB } from './models'
export { transcribeSamples, type WhisperRunner } from './pipeline'
