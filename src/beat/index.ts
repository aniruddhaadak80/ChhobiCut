/**
 * ChhobiCut beat sync: on-device beat / tempo / onset / energy detection plus timeline tools that
 * snap cuts, transitions, text pops and markers to the beat, and an energy-based highlight
 * montage. Pure and framework-free; see docs/BEAT_SYNC.md.
 */
export { BeatError, clickTrack, detectBeats, energyAt, type BeatAnalysis, type DetectOptions, type EnergyCurve, type Onset } from './detect'
export {
  BEAT_MARKER_PREFIX,
  beatPeriod,
  beatSync,
  musicOffsetOf,
  nearestIndex,
  sequenceGrid,
  snapToGrid,
  type BeatSyncOptions,
  type BeatSyncReport,
  type BeatSyncResult,
} from './sync'
export { buildMontage, planMontage, type BuildMontageOptions, type MontageOptions, type MontagePlan, type MontageShot, type MontageSource } from './montage'
export { isBeatRequest, type BeatRequest, type BeatResponse } from './protocol'
