/**
 * ChhobiCut NLE: the public, framework-free API of the multi-track timeline.
 * Everything here is pure (no React, no DOM) except the lossless helpers, which need
 * WebCodecs-free Mediabunny packet I/O only. See docs/NLE.md.
 */
export * from './schema'
export * from './ops'
export { createHistory, type TimelineHistory } from './history'
export { cubicBezier, ease, transformAt, upsertKeyframe, valueAt, volumeAt } from './keyframes'
export { snapPoints, snapTime, type SnapOptions } from './snap'
export {
  clipDuration,
  clipEnd,
  defaultTimeline,
  editedToSequenceTime,
  findClip,
  getSequence,
  isSimpleSequence,
  mainSequence,
  MAIN_IDS,
  nid,
  NleError,
  sequenceDuration,
  type NleEnv,
} from './model'
export { evaluateAudio, evaluateVisual, layersOf, topMainLayer, transitionWindows, type AudioItem, type LayerState, type VisualItem } from './evaluate'
export { mixSequenceAudio, type Pcm } from './audio-mix'
export { MIGRATIONS, migrateProjectFile, parseProjectFile, ProjectFileError, serializeProject, stableStringify, validateTimeline } from './serialize'
