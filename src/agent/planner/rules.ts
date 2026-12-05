/**
 * Zero-model fallback planner: maps a chat request (English, Bengali, Hindi, Hinglish) to tool
 * calls with keyword rules. It is what runs when no LLM is available, when a model returns
 * nothing usable, and for roles the user assigned to "rules" (cheap, instant, deterministic).
 */
import { PRESETS } from '../../captions/presets'
import { checkCall, getTool, type Role, type ToolCall } from '../tools'

export interface PlannedCall extends ToolCall {
  /** Why: the phrase in the request it came from, or the model's own reason. */
  reason: string
}

interface Rule {
  tool: string
  re: RegExp
  /** Build args from the full text and the match; return null to skip. */
  args?: (text: string, m: RegExpExecArray) => Record<string, unknown> | null
}

const OFF = String.raw`(?:no|without|turn off|switch off|disable|remove|stop|drop|kill|বন্ধ|বাদ|हटा|बंद)`

const COLORS: Record<string, string> = {
  yellow: '#FFE600', হলুদ: '#FFE600', पीला: '#FFE600', पीले: '#FFE600',
  red: '#FF3B30', লাল: '#FF3B30', लाल: '#FF3B30',
  green: '#34C759', সবুজ: '#34C759', हरा: '#34C759', हरे: '#34C759',
  blue: '#0A84FF', নীল: '#0A84FF', नीला: '#0A84FF', नीले: '#0A84FF',
  white: '#FFFFFF', সাদা: '#FFFFFF', सफेद: '#FFFFFF',
  black: '#000000', কালো: '#000000', काला: '#000000',
  pink: '#FF2D92', গোলাপি: '#FF2D92', गुलाबी: '#FF2D92',
  orange: '#FF9500', কমলা: '#FF9500', नारंगी: '#FF9500',
  purple: '#AF52DE', বেগুনি: '#AF52DE', बैंगनी: '#AF52DE',
  cyan: '#32D7FF', gold: '#FFC800',
}

const DIGITS: Record<string, string> = { '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9', '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9' }

/** Lowercase and turn Bengali / Devanagari digits into ASCII. */
export function normalizeRequest(text: string): string {
  return text.toLowerCase().replace(/[০-৯०-९]/g, (d) => DIGITS[d] ?? d).replace(/\s+/g, ' ').trim()
}

/** "30 seconds", "1 min", "1:30", "৩০ সেকেন্ড", "30 सेकंड" → seconds. */
export function parseDuration(text: string): number | null {
  const t = normalizeRequest(text)
  const mmss = /\b(\d{1,2}):([0-5]\d)\b/.exec(t)
  if (mmss && !/\b\d{1,2}:\d{1,2}\s*(?:aspect|ratio|format)/.test(t) && !/\b(?:9:16|16:9|1:1|4:5)\b/.test(mmss[0])) return Number(mmss[1]) * 60 + Number(mmss[2])
  const min = /(\d+(?:\.\d+)?)\s*(?:-|\s)?(?:m\b|min|mins|minute|minutes|মিনিট|मिनट)/.exec(t)
  const sec = /(\d+(?:\.\d+)?)\s*(?:-|\s)?(?:s\b|sec|secs|second|seconds|সেকেন্ড|সেকেন্ডের|सेकंड|सेकेंड)/.exec(t)
  let total = 0
  if (min) total += Number(min[1]) * 60
  if (sec) total += Number(sec[1])
  return total > 0 ? total : null
}

function styleIn(text: string): string | null {
  // Longest names first so "neon pop" wins over "neon".
  const names = PRESETS.flatMap((s) => [
    [s.id, s.id],
    [s.name.toLowerCase(), s.id],
  ]).sort((a, b) => b[0].length - a[0].length)
  for (const [name, id] of names) {
    if (name.length < 3) continue
    const re = new RegExp(`(^|[^\\p{L}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`, 'u')
    if (re.test(text)) return id
  }
  const generic = /\b(bold|neon|karaoke|minimal|clean|fun|boxed|classy|elegant|retro|comic|glow)\b/.exec(text)
  return generic ? generic[1] : null
}

function colorsIn(text: string): Record<string, string> | null {
  const out: Record<string, string> = {}
  const hex = /#[0-9a-f]{6}\b/i.exec(text)
  for (const [name, hexv] of Object.entries(COLORS)) {
    const re = new RegExp(`(^|[^\\p{L}])${name}($|[^\\p{L}])`, 'u')
    if (!re.test(text)) continue
    if (/highlight|emphasi|keyword|হাইলাইট|हाइलाइट/.test(text)) out.emphasis_color = hexv
    else if (/active|current|spoken|karaoke/.test(text)) out.active_color = hexv
    else out.text_color = hexv
    break
  }
  if (!Object.keys(out).length && hex) out.text_color = hex[0].toUpperCase()
  return Object.keys(out).length ? out : null
}

const RULES: Rule[] = [
  { tool: 'restore_all_cuts', re: /(undo|restore|bring back|reset) (all|every)( the)? cuts|restore (the )?(full|whole|original)|সব কাট ফেরাও|सारे कट वापस/ },
  {
    tool: 'cut_silences',
    re: /silen|pause|dead air|gaps?\b|tighten|tight|jump ?cut|নীরব|চুপ|ফাঁকা|সাইলেন্স|विराम|खामोश|चुप्पी|साइलेंस|clean ?up|ক্লিন|साफ/,
    args: (t) => {
      const over = /(?:longer than|over|more than|above|>)\s*(\d+(?:\.\d+)?)\s*(?:s\b|sec|second)/.exec(t)
      const gap = over ? Math.min(5, Math.max(0.15, Number(over[1]))) : /aggressive|tight|fast|snappy|জোরে|ज़्यादा|তাড়াতাড়ি/.test(t) ? 0.3 : 0.5
      return { min_gap_sec: gap }
    },
  },
  { tool: 'remove_fillers', re: /filler|\bu+m+s?\b|\bu+h+s?\b|\bahs?\b|\berms?\b|you know|\blike\b.*\blike\b|ফিলার|ইয়ে|मतलब|फिलर|उम्म|clean ?up|ক্লিন|साफ/ },
  { tool: 'remove_bad_takes', re: /bad takes?|retakes?|mistakes?|restarts?|false starts?|repeat(ed|s)? (lines|sentences)|ভুল|गलती|दोबारा/ },
  {
    tool: 'trim_to_length',
    re: /(trim|cut|shorten|make|keep|clip|reduce|under|max|within|ছোট|কর|कम|छोटा|बना).*(\d+(?:\.\d+)?\s*(?:s\b|sec|second|min|minute|সেকেন্ড|মিনিট|सेकंड|मिनट)|\d{1,2}:\d\d)|(\d+(?:\.\d+)?\s*(?:s\b|sec|second|min|minute|সেকেন্ড|মিনিট|सेकंड|मिनट)).*(clip|short|reel|video|version|ভিডিও|শর্ট|রিল|ক্লিপ|वीडियो|शॉर्ट|रील|क्लिप)/,
    args: (t) => {
      // "remove pauses longer than 2 seconds" is about silences, not the video's length.
      if (/(pause|silen|gap|নীরব|विराम)[^.]*(longer than|over|more than|above)/.test(t)) return null
      const s = parseDuration(t)
      return s && s >= 5 && s <= 600 ? { seconds: s } : null
    },
  },
  {
    tool: 'reframe',
    re: /9:16|vertical|portrait|shorts?\b|reels?\b|tiktok|story|stories|1:1|square|4:5|16:9|landscape|horizontal|widescreen|youtube video|ভার্টিকাল|উল্লম্ব|वर्टिकल|खड़ा|follow (my |the )?face|track (my |the )?face|keep me (in frame|centered)/,
    args: (t) => {
      const aspect = /1:1|square/.test(t)
        ? '1:1'
        : /4:5/.test(t)
          ? '4:5'
          : /16:9|landscape|horizontal|widescreen|youtube video/.test(t)
            ? '16:9'
            : /9:16|vertical|portrait|shorts?\b|reels?\b|tiktok|stor(y|ies)|ভার্টিকাল|উল্লম্ব|वर्टिकल|खड़ा/.test(t)
              ? '9:16'
              : null
      const face = /follow (my |the )?face|track (my |the )?face|keep me (in frame|centered)|face/.test(t)
      if (!aspect && !face) return null
      return { aspect: aspect ?? '9:16', fit: /blur/.test(t) ? 'blur' : 'fill', face_track: face }
    },
  },
  {
    tool: 'set_caption_style',
    re: /style|look|font|caption|subtitle|সাবটাইটেল|ক্যাপশন|স্টাইল|कैप्शन|सबटाइटल|स्टाइल|neon|karaoke|minimal/,
    args: (t) => {
      const s = styleIn(t)
      return s ? { style: s } : null
    },
  },
  { tool: 'emphasize_keywords', re: /highlight|emphasi[sz]|key ?words|important words|bold (the )?words|হাইলাইট|জোর|हाइलाइट|ज़ोर/, args: (t) => (colorsIn(t) && /colou?r/.test(t) ? null : { density: /more|lots|many|বেশি|ज़्यादा/.test(t) ? 0.2 : 0.12 }) },
  { tool: 'add_emoji', re: /emoji|emojis|ইমোজি|इमोजी/, args: (t) => (new RegExp(`${OFF}[^.]*emoji`).test(t) ? null : {}) },
  {
    tool: 'caption_position',
    re: /(caption|subtitle|text|ক্যাপশন|कैप्शन)s?[^.]*\b(top|middle|center|centre|bottom|up|down|উপরে|নিচে|মাঝে|ऊपर|नीचे|बीच)|(move|put|place)[^.]*(top|middle|center|bottom)/,
    args: (t) => ({
      position: /top|\bup\b|উপরে|ऊपर/.test(t) ? 'top' : /middle|cent(er|re)|মাঝে|बीच/.test(t) ? 'middle' : 'bottom',
    }),
  },
  { tool: 'censor_profanity', re: /swear|curse|cuss|profan|bleep|censor|bad words|গালি|गाली|अपशब्द/, args: (t) => ({ mode: /mute|silent/.test(t) ? 'mute' : /bleep|beep/.test(t) ? 'bleep' : 'both' }) },
  {
    tool: 'remove_music',
    re: new RegExp(`${OFF}[^.]*(music|song|bgm|গান|মিউজিক|संगीत|म्यूजिक)|(music|গান|মিউজিক|म्यूजिक)[^.]*(off|বন্ধ|बंद)`),
  },
  {
    tool: 'add_music',
    re: /music|song|\bbgm\b|background (track|beat)|soundtrack|গান|মিউজিক|সঙ্গীত|संगीत|म्यूजिक|गाना/,
    args: (t) => {
      if (new RegExp(`${OFF}[^.]*(music|song|bgm|গান|মিউজিক|संगीत|म्यूजिक)`).test(t)) return null
      const bed = /upbeat|energetic|hype|fast|happy|fun|party|জোশ|জমজমাট|जोश/.test(t) ? 'upbeat' : /ambient|cinematic|soft|calm|emotional|sad|দুঃখ|शांत/.test(t) ? 'ambient' : 'lofi'
      return { bed, volume_db: /quiet|soft|low|subtle|আস্তে|धीमा/.test(t) ? -24 : /loud|louder|জোরে|तेज़/.test(t) ? -12 : -18, duck: true }
    },
  },
  {
    tool: 'clean_audio',
    re: /noise|denoise|hiss|hum\b|background sound|clean (up )?(the )?(audio|sound|voice)|loudness|normali[sz]e|louder voice|audio (level|volume)|নয়েজ|আওয়াজ পরিষ্কার|शोर|आवाज़ साफ/,
    args: (t) => ({ denoise: !/loudness|normali[sz]e/.test(t) || /noise/.test(t), loudness: /youtube|-16|podcast/.test(t) ? '-16' : '-14' }),
  },
  {
    tool: 'sound_effects',
    re: /sound effects?|\bsfx\b|whoosh|swoosh|pop sounds?|সাউন্ড এফেক্ট|साउंड इफ़ेक्ट/,
    args: (t) => ({ enabled: !new RegExp(`${OFF}[^.]*(sound effect|sfx|whoosh)`).test(t), volume: 0.6 }),
  },
  {
    tool: 'auto_zoom',
    re: /zoom|punch.?ins?|dynamic|জুম|ज़ूम|जूम/,
    args: (t) => ({ enabled: !new RegExp(`${OFF}[^.]*(zoom|punch)`).test(t), intensity: /subtle|light|little|slight|হালকা|हल्का/.test(t) ? 0.3 : /strong|big|lots|more|বেশি|ज़्यादा/.test(t) ? 0.8 : 0.5 }),
  },
  {
    tool: 'auto_broll',
    re: /b[- ]?roll|cutaways?|cover (the )?(shots?|footage)|from my (library|clips|footage)|বি[- ]?রোল|বি-রোল|बी[- ]?रोल/,
    args: (t) => ({ max_shots: /more|lots|many|বেশি|ज़्यादा/.test(t) ? 10 : 6 }),
  },
  {
    tool: 'find_footage',
    re: /(find|search|look for|show me) (a |the |some )?(shot|clip|footage|scene)s? (of|with|where|showing) /,
    args: (t) => {
      const m = /(?:shot|clip|footage|scene)s? (?:of|with|where|showing) (.{2,120}?)(?:[.!?]|$)/.exec(t)
      return m ? { query: m[1].trim() } : null
    },
  },
  { tool: 'caption_colors', re: /colou?r|#[0-9a-f]{6}|রং|रंग|yellow|red|green|blue|pink|orange|purple|white|হলুদ|लाल|पीला/, args: (t) => colorsIn(t) },
]

/** "Make it viral / engaging / punchy": a sensible bundle when nothing more specific matched. */
const MACRO = /viral|engaging|punchy|polish|pro(fessional)?|make it (better|good|great)|improve|best version|ভাইরাল|সুন্দর|ভালো করে|वायरल|बढ़िया|अच्छा बना/
const MACRO_CALLS: { tool: string; args: Record<string, unknown> }[] = [
  { tool: 'cut_silences', args: {} },
  { tool: 'remove_fillers', args: {} },
  { tool: 'emphasize_keywords', args: {} },
  { tool: 'auto_zoom', args: { enabled: true, intensity: 0.5 } },
]

/**
 * Plan with rules. `roles` limits the result to those specialists' tools. Calls come back
 * de-duplicated (last mention wins) and in a safe order (cuts before trimming before looks).
 */
export function planWithRules(request: string, opts: { roles?: readonly Role[] } = {}): PlannedCall[] {
  const text = normalizeRequest(request)
  const found = new Map<string, PlannedCall>()
  for (const rule of RULES) {
    const m = rule.re.exec(text)
    if (!m) continue
    const args = rule.args ? rule.args(text, m) : {}
    if (!args) continue
    const checked = checkCall(rule.tool, args)
    if (!checked.ok) continue
    found.set(rule.tool, { ...checked.call, reason: `“${m[0].trim().slice(0, 48)}”` })
  }
  // "Remove music" is an explicit off switch: never add music in the same breath.
  if (found.has('remove_music')) found.delete('add_music')
  // A colour request about highlights is not a style request.
  if (found.has('caption_colors') && found.has('set_caption_style') && !styleIn(text)) found.delete('set_caption_style')
  if (!found.size && MACRO.test(text)) {
    for (const c of MACRO_CALLS) {
      const checked = checkCall(c.tool, c.args)
      if (checked.ok) found.set(c.tool, { ...checked.call, reason: `“${MACRO.exec(text)?.[0] ?? ''}”` })
    }
  }
  let calls = [...found.values()]
  if (opts.roles) calls = calls.filter((c) => opts.roles!.includes(getTool(c.tool)!.role))
  return sortCalls(calls)
}

export function sortCalls<T extends ToolCall>(calls: readonly T[]): T[] {
  return [...calls].sort((a, b) => (getTool(a.tool)?.phase ?? 99) - (getTool(b.tool)?.phase ?? 99))
}
