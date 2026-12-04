import { captionsAi, opusclip, submagic } from './alternatives'
import { bengali, bengaliBn, hindi, hindiHi } from './languages'
import { noWatermark, srt } from './tools'
import type { Guide } from './types'

export type { Guide } from './types'

/** Every guide page, keyed by route id (see ../routes.ts). */
export const GUIDES: Record<string, Guide> = Object.fromEntries(
  [submagic, opusclip, captionsAi, bengali, bengaliBn, hindi, hindiHi, srt, noWatermark].map((g) => [g.id, g]),
)
