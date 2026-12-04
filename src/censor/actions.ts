import { getProject, updateProject } from '../state/store'
import { censoredIds, censorOf, isProfane, type CensorSettings } from './index'

export function setCensor(patch: Partial<CensorSettings>, key?: string): void {
  updateProject((p) => ({ ...p, censor: { ...censorOf(p), ...patch } }), { key })
}

/** Whether a word is censored right now. */
export function isWordCensored(id: string): boolean {
  const p = getProject()
  return !!p && censoredIds(p.words, censorOf(p)).has(id)
}

/**
 * Flip one word: censor it (turning the censor on if needed) or let it through. An override that
 * matches the automatic result is dropped, so the list stays clean.
 */
export function toggleWordCensor(id: string): void {
  updateProject((p) => {
    const cs = censorOf(p)
    const w = p.words.find((x) => x.id === id)
    if (!w) return p
    const now = cs.enabled && censoredIds([w], cs).has(id)
    const want = !now
    const overrides = { ...cs.overrides }
    if (want === isProfane(w.text)) delete overrides[id]
    else overrides[id] = want
    return { ...p, censor: { ...cs, enabled: cs.enabled || want, overrides } }
  })
}
