/** Keyword → emoji map used by styles with `emoji: true`. Matched on lowercase stems. */
const EMOJI: Record<string, string> = {
  money: '💰', cash: '💵', dollar: '💵', dollars: '💵', rich: '🤑', price: '🏷️', free: '🆓', pay: '💳', paid: '💳',
  fire: '🔥', hot: '🔥', lit: '🔥', viral: '🚀', grow: '📈', growth: '📈', rocket: '🚀', launch: '🚀', fast: '⚡', speed: '⚡',
  love: '❤️', heart: '❤️', happy: '😄', sad: '😢', cry: '😭', laugh: '😂', funny: '😂', lol: '😂', angry: '😡', crazy: '🤯',
  mind: '🧠', brain: '🧠', think: '🤔', idea: '💡', ideas: '💡', smart: '🧠', learn: '📚', book: '📖', books: '📚', study: '📚',
  time: '⏰', clock: '⏰', today: '📅', tomorrow: '📅', year: '📅', years: '📅', week: '📅',
  work: '💼', job: '💼', business: '💼', boss: '😎', team: '🤝', deal: '🤝', win: '🏆', winner: '🏆', winning: '🏆', best: '🏆',
  goal: '🎯', goals: '🎯', target: '🎯', focus: '🎯', secret: '🤫', truth: '💯', true: '💯', real: '💯', hundred: '💯',
  food: '🍔', eat: '🍽️', coffee: '☕', water: '💧', sleep: '😴', tired: '😴', gym: '💪', strong: '💪', power: '💪', health: '🩺',
  world: '🌍', earth: '🌍', travel: '✈️', home: '🏠', house: '🏠', car: '🚗', phone: '📱', computer: '💻', code: '💻', ai: '🤖', robot: '🤖',
  music: '🎵', video: '🎬', camera: '📸', photo: '📸', youtube: '▶️', game: '🎮', games: '🎮',
  stop: '🛑', warning: '⚠️', danger: '⚠️', problem: '⚠️', mistake: '❌', wrong: '❌', no: '🙅', yes: '✅', right: '✅', correct: '✅',
  wow: '😮', amazing: '🤩', awesome: '🤩', incredible: '🤩', insane: '🤯', huge: '🐘', big: '🐘', star: '⭐', magic: '✨', new: '✨',
  question: '❓', why: '❓', how: '🤔', look: '👀', see: '👀', watch: '👀', listen: '👂', talk: '🗣️', say: '🗣️',
  sun: '☀️', rain: '🌧️', night: '🌙', party: '🎉', celebrate: '🎉', gift: '🎁', key: '🔑', lock: '🔒', start: '🏁', finish: '🏁',
}

export function normalizeWord(text: string): string {
  return text.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '')
}

/** The emoji for a word, or null. Tries exact, then naive singular / -ing stems. */
export function emojiFor(text: string): string | null {
  const w = normalizeWord(text)
  if (!w) return null
  if (EMOJI[w]) return EMOJI[w]
  if (w.endsWith('s') && EMOJI[w.slice(0, -1)]) return EMOJI[w.slice(0, -1)]
  if (w.endsWith('ing') && EMOJI[w.slice(0, -3)]) return EMOJI[w.slice(0, -3)]
  return null
}

export const EMOJI_PALETTE = ['🔥', '💰', '🚀', '🤯', '😂', '❤️', '✅', '❌', '💡', '👀', '🎯', '💯', '⚡', '🏆', '🤔', '✨', '📈', '⚠️', '🙌', '😎']
