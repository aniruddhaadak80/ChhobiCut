import type { WordMeta } from '../captions/types'
import type { EditorWord } from '../timeline/edit'
import type { TimeRange } from '../engine/types'

/** Function words that never make good B-roll (English, Hindi, Bengali; native script and romanised). */
const STOP = new Set(
  (
    'a an the and or but so if then than that this these those there their they them we you your i me my mine our ours he she it its his her him ' +
    'is am are was were be been being do does did done have has had having will would can could should shall may might must ' +
    'to of in on at by for with from up down out over under about into onto off as just also very really actually like um uh ' +
    'what which who whom whose when where why how all any some each every no not only own same too more most other such yeah okay ' +
    'here now again once because while until after before during through between both few many much one two three going gonna wanna thing things ' +
    'something anything everything nothing someone everyone people know think want need make made get got say said tell told really right well ' +
    'hai hain tha thi the ka ki ke ko se mein par aur ya bhi nahi kya yeh woh jo toh kuch bahut ' +
    'है हैं था थी थे का की के को से में पर और या भी नहीं क्या यह वह जो तो कुछ बहुत ' +
    'ami tumi apni amra se ta ar o na ki kintu ebong je ei oi ' +
    'আমি তুমি আপনি আমরা সে তা আর ও না কি কিন্তু এবং যে এই ওই হয় ছিল আছে করে'
  ).split(' '),
)

export interface BrollSuggestion {
  wordId: string
  keyword: string
  start: number
  end: number
  score: number
}

function clean(text: string): string {
  return text.normalize('NFC').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, '')
}

/**
 * Score a word as a B-roll cue: emphasised words, numbers and capitalised names score highest,
 * then long content words (a cheap noun proxy that works across scripts).
 */
export function cueScore(w: EditorWord, prev: EditorWord | null, meta?: WordMeta): number {
  const k = clean(w.text)
  if (!k) return 0
  const lower = k.toLowerCase()
  if (STOP.has(lower)) return 0
  const latin = /^[\p{Script=Latin}\d'-]+$/u.test(k)
  const len = [...k].length
  if (latin ? len < 4 : len < 2) return 0
  let s = Math.min(3, len / 3)
  if (meta?.emphasis) s += 4
  if (/\d/.test(k)) s += 1.5
  const sentenceStart = !prev || /[.!?।]["')]*$/.test(prev.text)
  if (latin && /^\p{Lu}/u.test(k) && !sentenceStart) s += 2
  if (/(tion|ment|ness|ity|ism|er|or|ist|ure|age)$/.test(lower)) s += 0.75
  if (/(ly|ing|ed)$/.test(lower) && !meta?.emphasis) s -= 1
  return Math.max(0, s)
}

/**
 * Pick spaced-out keywords for B-roll placeholders: the best-scoring words, at most one per
 * `spacing` seconds, each slot `length` seconds long from the word's start, skipping cut words
 * and avoiding existing clips.
 */
export function suggestBroll(
  words: readonly EditorWord[],
  meta: Record<string, WordMeta>,
  opts: { duration: number; removed?: readonly TimeRange[]; existing?: readonly TimeRange[]; max?: number; spacing?: number; length?: number },
): BrollSuggestion[] {
  const length = opts.length ?? 2.2
  const spacing = opts.spacing ?? 4
  const max = opts.max ?? Math.max(1, Math.min(8, Math.round(opts.duration / 6)))
  const removed = opts.removed ?? []
  const inRemoved = (t: number) => removed.some((r) => t >= r.start && t < r.end)
  const cands: BrollSuggestion[] = []
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    if (w.cut || inRemoved(w.start)) continue
    const score = cueScore(w, i > 0 ? words[i - 1] : null, meta[w.id])
    if (score < 1.6) continue
    const start = Math.max(0, w.start - 0.05)
    const end = Math.min(opts.duration || start + length, start + length)
    if (end - start < 0.5) continue
    cands.push({ wordId: w.id, keyword: clean(w.text), start, end, score })
  }
  cands.sort((a, b) => b.score - a.score || a.start - b.start)
  const taken: BrollSuggestion[] = []
  const blocked = [...(opts.existing ?? [])]
  for (const c of cands) {
    if (taken.length >= max) break
    if (blocked.some((r) => c.start < r.end + spacing / 2 && c.end > r.start - spacing / 2)) continue
    if (taken.some((t) => Math.abs(t.start - c.start) < spacing)) continue
    taken.push(c)
  }
  return taken.sort((a, b) => a.start - b.start)
}
