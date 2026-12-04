/** Subtitle exports, laid out with a caption style's line rules (same exporters as the web app). */
import { toASS, toJSON, toSRT, toVTT } from '../../../src/engine/exporters'
import type { Transcript } from '../../../src/engine/types'
import { buildPages } from '../../../src/render/captions'
import { resolveStyle } from './styles'

export const SUBTITLE_FORMATS = ['srt', 'vtt', 'ass', 'json'] as const
export type SubtitleFormat = (typeof SUBTITLE_FORMATS)[number]

export function isSubtitleFormat(f: string): f is SubtitleFormat {
  return (SUBTITLE_FORMATS as readonly string[]).includes(f)
}

export interface SubtitleOptions {
  /** Caption style whose line rules (words per line, lines per page) and colours to use (default hormozi). */
  style?: string
  /** VTT: inline per-word timestamps. */
  wordTimestamps?: boolean
  /** ASS play resolution (default 1080x1920). */
  width?: number
  height?: number
}

export function exportSubtitles(transcript: Transcript, format: SubtitleFormat, opts: SubtitleOptions = {}): string {
  const style = resolveStyle(opts.style)
  const pages = buildPages(transcript.words, style, transcript.language)
  switch (format) {
    case 'srt':
      return toSRT(pages)
    case 'vtt':
      return toVTT(pages, { wordTimestamps: opts.wordTimestamps })
    case 'ass': {
      const W = opts.width ?? 1080
      const H = opts.height ?? 1920
      return toASS(pages, {
        playResX: W,
        playResY: H,
        fontName: style.font.family.replace(/ Variable$/, ''),
        fontSize: Math.round(style.font.size * Math.min(W, H)),
        highlightColor: style.colors.active,
        baseColor: style.colors.text,
        outlineColor: style.colors.stroke ?? '#000000',
        uppercase: style.font.uppercase,
        bold: style.font.weight >= 600,
        title: 'ChhobiCut',
      })
    }
    case 'json':
      return toJSON(transcript, pages)
  }
}
