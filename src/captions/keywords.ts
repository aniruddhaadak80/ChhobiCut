import { normalizeWord } from './emoji'

const STOP = new Set(
  (
    'a an the and or but so if then than that this these those there their they them we you your i me my mine our ours he she it its his her ' +
    'is am are was were be been being do does did done have has had having will would can could should shall may might must ' +
    'to of in on at by for with from up down out over under about into onto off as just also very really actually like um uh ' +
    'what which who whom whose when where why how all any some each every no not only own same too more most other such ' +
    'here now then again once because while until after before during through between both few many much one two'
  ).split(' '),
)

/**
 * Heuristic keyword detector for automatic emphasis: numbers, money, and longer content
 * words. Deterministic so preview and export agree.
 */
export function isKeyword(text: string): boolean {
  const raw = text.trim()
  if (/\d/.test(raw) || /[$€£₹%]/.test(raw)) return true
  const w = normalizeWord(raw)
  if (w.length < 6) return false
  if (STOP.has(w)) return false
  // Skip non-Latin scripts where length is a poor signal.
  if (!/^[\p{Script=Latin}\d]+$/u.test(w)) return false
  return w.length >= 7
}
