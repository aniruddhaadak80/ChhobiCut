import type { WordMeta } from '../captions/types'
import { getProject, updateProject } from '../state/store'
import type { EditorWord } from '../timeline/edit'

/**
 * Replace a word's text. Typing several words splits the original timing between them
 * (by character length); an empty string deletes the word.
 */
export function editWordText(id: string, text: string): void {
  updateProject((p) => {
    const i = p.words.findIndex((w) => w.id === id)
    if (i < 0) return p
    const w = p.words[i]
    const tokens = text.trim().split(/\s+/).filter(Boolean)
    if (tokens.length === 0) return { ...p, words: p.words.filter((x) => x.id !== id) }
    if (tokens.length === 1) {
      if (tokens[0] === w.text) return p
      return { ...p, words: p.words.map((x) => (x.id === id ? { ...x, text: tokens[0], isFiller: false } : x)) }
    }
    const total = tokens.reduce((s, tk) => s + tk.length + 1, 0)
    let t = w.start
    const parts: EditorWord[] = tokens.map((tk, k) => {
      const dur = ((w.end - w.start) * (tk.length + 1)) / total
      const part = { ...w, id: k === 0 ? w.id : `${w.id}.${k}.${Date.now().toString(36)}`, text: tk, start: t, end: t + dur, isFiller: false }
      t += dur
      return part
    })
    const words = [...p.words.slice(0, i), ...parts, ...p.words.slice(i + 1)]
    return { ...p, words }
  })
}

export function toggleCut(id: string): void {
  updateProject((p) => ({ ...p, words: p.words.map((w) => (w.id === id ? { ...w, cut: !w.cut } : w)) }))
}

function patchMeta(id: string, patch: Partial<WordMeta>): void {
  updateProject((p) => {
    const next: WordMeta = { ...p.meta[id], ...patch }
    for (const k of Object.keys(next) as (keyof WordMeta)[]) if (next[k] === undefined) delete next[k]
    const meta = { ...p.meta }
    if (Object.keys(next).length) meta[id] = next
    else delete meta[id]
    return { ...p, meta }
  })
}

export function setEmphasis(id: string, on: boolean | undefined): void {
  patchMeta(id, { emphasis: on })
}

/** `undefined` = automatic, "" = none, otherwise the emoji. */
export function setEmoji(id: string, emoji: string | undefined): void {
  patchMeta(id, { emoji })
}

/** Per-word colour; `undefined` = back to the style's colours. */
export function setWordColor(id: string, color: string | undefined): void {
  patchMeta(id, { color })
}

/** Per-word size multiplier; `undefined` or 1 = normal size. */
export function setWordScale(id: string, scale: number | undefined): void {
  patchMeta(id, { scale: scale === 1 ? undefined : scale })
}

export function adjacentWordId(id: string | null, dir: 1 | -1): string | null {
  const p = getProject()
  if (!p || !p.words.length) return null
  if (!id) return dir > 0 ? p.words[0].id : p.words[p.words.length - 1].id
  const i = p.words.findIndex((w) => w.id === id)
  const j = Math.max(0, Math.min(p.words.length - 1, i + dir))
  return p.words[j].id
}

export function wordAtTime(words: readonly EditorWord[], t: number): EditorWord | null {
  let lo = 0
  let hi = words.length - 1
  let best: EditorWord | null = null
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (words[mid].start <= t) {
      best = words[mid]
      lo = mid + 1
    } else hi = mid - 1
  }
  return best && t < best.end + 0.25 ? best : null
}
