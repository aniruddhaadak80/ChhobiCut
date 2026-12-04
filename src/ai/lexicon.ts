/**
 * Small word lists shared by the heuristic scorers. English-first; other languages still
 * get the language-neutral signals (numbers, punctuation, pacing, audio energy).
 */

export const STOPWORDS = new Set(
  (
    'a an the and or but so if then than that this these those there their they them we you your yours i me my mine our ours he she it its his her ' +
    'is am are was were be been being do does did done have has had having will would can could should shall may might must ' +
    'to of in on at by for with from up down out over under about into onto off as just also very really actually like um uh ' +
    'what which who whom whose when where why how all any some each every no not only own same too more most other such ' +
    "here now then again once because while until after before during through between both few many much one two get got gonna wanna " +
    "it's that's i'm you're don't can't didn't isn't we're they're there's let's okay ok yeah yes oh well thing things kind sort lot"
  ).split(' '),
)

/** Words that make a sentence feel like a hook when they open a clip. */
export const HOOK_WORDS = new Set(
  (
    'secret secrets truth nobody never stop mistake mistakes biggest best worst only why how imagine wrong ' +
    'hack hacks trick tricks shocking crazy insane actually honestly warning important everyone nothing ' +
    'quit hate love free money rich million billion first last real fake'
  ).split(' '),
)

/** Multi-word openers that strongly predict a scroll-stopping first line. */
export const HOOK_PHRASES = [
  "here's",
  'here is',
  'what if',
  'how to',
  'the truth',
  'the secret',
  'the reason',
  'nobody tells',
  'no one tells',
  'stop doing',
  'you need to',
  'you have to',
  "you won't believe",
  'did you know',
  'let me tell you',
  'the biggest',
  'the one thing',
  "i've never",
  'i wish i',
  'this is why',
  'this is how',
  'most people',
]

/** Weak openers: a clip starting with one of these usually begins mid-thought. */
export const WEAK_OPENERS = new Set(['and', 'but', 'so', 'because', 'or', 'also', 'then', 'which', 'um', 'uh', 'like', 'anyway'])

/** High-arousal words that deserve emphasis in captions. */
export const POWER_WORDS = new Set(
  (
    'free never always secret truth mistake biggest best worst only instantly guaranteed proven simple easy fast ' +
    'crazy insane huge massive viral million billion money rich broke love hate stop must need ' +
    'everyone nobody nothing everything impossible incredible amazing shocking powerful dangerous'
  ).split(' '),
)

/**
 * Extra keyword → emoji pairs used by smart emoji on top of the base caption map. Keys are
 * lowercase stems; matched by prefix for words of 5+ letters (e.g. "invest" ⇒ "investing").
 */
export const EXTRA_EMOJI: Record<string, string> = {
  invest: '📈', profit: '💸', salary: '💵', budget: '🧾', save: '🐷', savings: '🐷', crypto: '🪙', bitcoin: '🪙', stock: '📈',
  startup: '🚀', founder: '🧑‍💼', product: '📦', customer: '🛒', sell: '🛍️', sales: '🛍️', market: '📊', data: '📊', chart: '📊',
  explode: '💥', boom: '💥', shock: '😱', scary: '😱', fear: '😨', afraid: '😨', surprise: '😲', excited: '🤩', proud: '🥹',
  sick: '🤒', doctor: '🩺', run: '🏃', running: '🏃', workout: '🏋️', diet: '🥗', weight: '⚖️', heal: '❤️‍🩹',
  school: '🏫', teacher: '🧑‍🏫', exam: '📝', college: '🎓', degree: '🎓', write: '✍️', read: '📖', email: '📧', internet: '🌐',
  baby: '👶', family: '👨‍👩‍👧', friend: '🫂', friends: '🫂', mom: '👩', dad: '👨', kids: '🧒', dog: '🐶', cat: '🐱',
  chess: '♟️', ball: '⚽', football: '⚽', cricket: '🏏', basketball: '🏀', movie: '🎬', film: '🎬', song: '🎶', sing: '🎤',
  plan: '🗺️', strategy: '♟️', rule: '📏', rules: '📏', step: '👣', steps: '👣', tip: '💡', tips: '💡', hack: '🛠️', tool: '🛠️', tools: '🛠️',
  build: '🏗️', create: '🎨', design: '🎨', art: '🎨', change: '🔄', fail: '📉', failure: '📉', lose: '📉', success: '🏆', succeed: '🏆',
  happy: '😄', smile: '😊', kill: '💀', dead: '💀', die: '💀', god: '🙏', pray: '🙏', thanks: '🙏', thank: '🙏', please: '🙏',
  zero: '0️⃣', one: '1️⃣', first: '🥇', second: '🥈', third: '🥉', number: '🔢', percent: '💯', double: '✌️', million: '💰', billion: '💰',
}

/** Sentiment words that pull a sentence's emoji towards a mood when no keyword matches. */
export const POSITIVE = new Set('good great love amazing awesome happy best win winning success incredible beautiful perfect excited'.split(' '))
export const NEGATIVE = new Set('bad worst hate sad fail failure wrong mistake problem terrible awful broke lose lost scared'.split(' '))
