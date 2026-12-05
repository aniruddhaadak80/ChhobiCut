/**
 * ChhobiCut for Node: programmatic API behind the `chhobicut` CLI and MCP server.
 * Everything runs locally (Whisper via transformers.js, ffmpeg, @napi-rs/canvas).
 */
export { transcribeFile, loadTranscript, getTranscript, createNodeRunner, defaultCacheDir, type TranscribeFileOptions } from './transcript'
export { listStyles, resolveStyle, summarize, UnknownStyleError, type StyleSummary } from './styles'
export { planCuts, editedTranscript, liveWords, cutMedia, type CutOptions, type CutPlan } from './cuts'
export { exportSubtitles, isSubtitleFormat, SUBTITLE_FORMATS, type SubtitleFormat, type SubtitleOptions } from './subtitles'
export { captionVideo, ASPECT_IDS, type CaptionVideoOptions, type CaptionVideoResult } from './render'
export { findClips, type ClipSummary, type FindClipsOptions } from './clips'
export { probe, decodeAudio16k, MediaError, type MediaInfo } from './media'
export { findBadTakes, type BadTake } from '../../../src/textedit/badtakes'
export { analyzeFile, decodeMono, planMontageFiles, renderMontage, syncProjectFile } from './beats'
export { detectBeats, beatSync, planMontage, buildMontage, type BeatAnalysis } from '../../../src/beat'
export { dubVideo, resolveVoice, type DubVideoOptions, type DubVideoResult, type DubModels } from './dub'
export { VOICES, voicesFor, type Voice } from '../../../src/dub/voices'
export { createServer, startStdioServer } from './mcp'
export { VERSION } from './version'
export { exportTimeline, exportChapters, importTimeline, writeProvenance, checkProvenance, cliTools, chaptersFor, type TimelineExportOptions } from './interop'
