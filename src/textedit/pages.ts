import type { CaptionStyle } from '../captions/types'
import type { CaptionPage, Word } from '../engine'
import { buildPages } from '../render/captions'
import { applyLineEdits } from './model'

/** Caption pages with the user's manual split/merge line edits applied (preview + export). */
export function buildEditedPages(words: readonly Word[], style: CaptionStyle, language?: string): CaptionPage[] {
  return applyLineEdits(buildPages(words, style, language), language)
}
