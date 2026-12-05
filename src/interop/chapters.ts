/**
 * Chapters from the edited transcript: sentence-aligned sections of roughly even length, titled
 * by their opening line. Exported as YouTube description timestamps, WebVTT chapters, FFMETADATA
 * (for `ffmpeg -i video -i chapters.txt -map_metadata 1`) and markers in every NLE format.
 */
import { clampTitle } from '../ai/metadata'
import { splitSegments } from '../ai/segments'
import { formatTimestamp } from '../engine/exporters'
import type { Word } from '../engine/types'

export interface Chapter {
  /** Edited-timeline seconds. */
  start: number
  end: number
  title: string
}

export interface ChapterOptions {
  /** Shortest chapter (YouTube requires 10 s). */
  minSec?: number
  /** Aim for one chapter about this often (default: duration / 6, at least 45 s). */
  targetSec?: number
  /** Join words with spaces (false for zh / ja / th). */
  spaced?: boolean
  /** Longest title (default 48 chars). */
  titleMax?: number
}

/** Build chapters over `[0, duration]` from words already on the edited timeline. */
export function buildChapters(words: readonly Word[], duration: number, opts: ChapterOptions = {}): Chapter[] {
  if (!(duration > 0) || !words.length) return []
  const minSec = opts.minSec ?? 10
  const target = Math.max(minSec, opts.targetSec ?? Math.max(45, duration / 6))
  const segs = splitSegments(words, { spaced: opts.spaced ?? true, pauseSec: 0.8 })
  const title = (text: string) => clampTitle(text.replace(/[.?!…。？！]+$/u, ''), opts.titleMax ?? 48) || 'Chapter'
  const out: Chapter[] = [{ start: 0, end: duration, title: title(segs[0]?.text ?? '') }]
  for (let i = 1; i < segs.length; i++) {
    const cur = out[out.length - 1]
    const s = segs[i]
    const prevTerminal = segs[i - 1].terminal || s.start - segs[i - 1].end >= 0.8
    if (s.start - cur.start >= target && prevTerminal && duration - s.start >= minSec) {
      cur.end = s.start
      out.push({ start: s.start, end: duration, title: title(s.text) })
    }
  }
  return out.map((c) => ({ ...c, start: r3(c.start), end: r3(c.end) }))
}

const r3 = (x: number) => Math.round(x * 1000) / 1000

/** True when YouTube will turn the list into chapters (starts at 0:00, ≥ 3 chapters, each ≥ 10 s). */
export function isYoutubeValid(chapters: readonly Chapter[]): boolean {
  return chapters.length >= 3 && chapters[0].start === 0 && chapters.every((c) => c.end - c.start >= 10)
}

/** 75 → "1:15", 3725 → "1:02:05". */
export function youtubeTime(sec: number): string {
  const s = Math.floor(sec + 1e-6)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

export function chaptersToYoutube(chapters: readonly Chapter[]): string {
  return chapters.map((c) => `${youtubeTime(c.start)} ${c.title}`).join('\n') + (chapters.length ? '\n' : '')
}

export function chaptersToVTT(chapters: readonly Chapter[]): string {
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const cues = chapters.map((c, i) => `chapter-${i + 1}\n${formatTimestamp(c.start, '.')} --> ${formatTimestamp(c.end, '.')}\n${esc(c.title)}`)
  return `WEBVTT\n\n${cues.join('\n\n')}\n`
}

/** FFmpeg metadata file (`;FFMETADATA1`), millisecond timebase. */
export function chaptersToFFMetadata(chapters: readonly Chapter[], title?: string): string {
  const esc = (t: string) => t.replace(/[\\=;#\n]/g, (ch) => (ch === '\n' ? ' ' : `\\${ch}`))
  const lines = [';FFMETADATA1']
  if (title) lines.push(`title=${esc(title)}`)
  for (const c of chapters) {
    lines.push('', '[CHAPTER]', 'TIMEBASE=1/1000', `START=${Math.round(c.start * 1000)}`, `END=${Math.round(c.end * 1000)}`, `title=${esc(c.title)}`)
  }
  return `${lines.join('\n')}\n`
}

export type ChapterFormat = 'youtube' | 'vtt' | 'ffmetadata' | 'json'
export const CHAPTER_FORMATS: readonly ChapterFormat[] = ['youtube', 'vtt', 'ffmetadata', 'json']

export function formatChapters(chapters: readonly Chapter[], format: ChapterFormat, title?: string): { text: string; mime: string; extension: string } {
  switch (format) {
    case 'youtube':
      return { text: chaptersToYoutube(chapters), mime: 'text/plain', extension: 'chapters.txt' }
    case 'vtt':
      return { text: chaptersToVTT(chapters), mime: 'text/vtt', extension: 'chapters.vtt' }
    case 'ffmetadata':
      return { text: chaptersToFFMetadata(chapters, title), mime: 'text/plain', extension: 'ffmetadata.txt' }
    case 'json':
      return { text: `${JSON.stringify({ version: 1, generator: 'ChhobiCut', chapters }, null, 2)}\n`, mime: 'application/json', extension: 'chapters.json' }
  }
}
