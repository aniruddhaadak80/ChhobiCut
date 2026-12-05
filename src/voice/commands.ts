/**
 * Spoken editor commands in English, Bengali and Hindi → editor actions. Pure (no DOM), so the
 * grammar is unit-tested on its own. Whisper often writes English loanwords in the spoken
 * script ("আনডু", "साइलेंस"), so every intent accepts both.
 */
import type { AspectId } from '../render/frame'

export type VoiceCommand =
  | { type: 'cut-silence' }
  | { type: 'remove-fillers' }
  | { type: 'clear-cuts' }
  | { type: 'aspect'; aspect: AspectId }
  | { type: 'captions'; language?: string }
  | { type: 'denoise' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'export' }

export type CommandLang = 'en' | 'bn' | 'hi'

export interface ParsedCommand {
  command: VoiceCommand
  /** Script/language the matching phrase was in. */
  lang: CommandLang
  /** The normalised text that matched. */
  text: string
}

/** Lowercase, NFC, no punctuation (incl. danda) or zero-width joiners, single spaces. */
export function normalizeSpeech(s: string): string {
  return s
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    // Nukta spellings vary (ड़ / ड़, য় / য়, ज़ / ज): compare without it. Patterns get the same treatment.
    .replace(/[\u093c\u09bc]/g, '')
    .replace(/[।॥.,!?¿¡;:"'“”‘’()[\]{}…\-–—]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Normalise a pattern like the input: NFC, then without nukta. */
function R(r: RegExp): RegExp {
  return new RegExp(r.source.normalize('NFC').replace(/[\u093c\u09bc]/g, ''), r.flags)
}

/** Spoken language names → Whisper codes. */
const LANGUAGE_WORDS: [RegExp, string][] = [
  [R(/\b(bengali|bangla|bengla)\b|বাংলা|বাঙলা|बंगाली|बांग्ला|बंगला|बांगला/), 'bn'],
  [R(/\b(hindi)\b|হিন্দি|हिंदी|हिन्दी/), 'hi'],
  [R(/\b(english)\b|ইংরেজি|ইংলিশ|अंग्रेज़ी|अंग्रेजी|इंग्लिश/), 'en'],
  [R(/\b(spanish)\b|স্প্যানিশ|स्पेनिश/), 'es'],
  [R(/\b(french)\b|ফরাসি|फ़्रेंच|फ्रेंच/), 'fr'],
  [R(/\b(urdu)\b|উর্দু|उर्दू/), 'ur'],
  [R(/\b(tamil)\b|তামিল|तमिल/), 'ta'],
  [R(/\b(telugu)\b|তেলুগু|तेलुगु/), 'te'],
  [R(/\b(marathi)\b|মারাঠি|मराठी/), 'mr'],
  [R(/\b(gujarati)\b|গুজরাটি|गुजराती/), 'gu'],
  [R(/\b(punjabi)\b|পাঞ্জাবি|पंजाबी/), 'pa'],
  [R(/\b(arabic)\b|আরবি|अरबी/), 'ar'],
  [R(/\b(german)\b|জার্মান|जर्मन/), 'de'],
  [R(/\b(japanese)\b|জাপানি|जापानी/), 'ja'],
]

export function spokenLanguage(text: string): string | undefined {
  for (const [re, code] of LANGUAGE_WORDS) if (re.test(text)) return code
  return undefined
}

const BN = /[\u0980-\u09ff]/
const HI = /[\u0900-\u097f]/
function scriptOf(t: string): CommandLang {
  return BN.test(t) ? 'bn' : HI.test(t) ? 'hi' : 'en'
}

// Verb families.
const REMOVE_EN = R(/\b(cut|cuts|remove|trim|delete|drop|kill|skip|get rid of|take out|strip|tighten)\b/)
const REMOVE_BN = R(/কাট|কেটে|কাটা|বাদ|সরাও|সরিয়ে|মুছে|মোছো|ফেলে দাও|রিমুভ/)
const REMOVE_HI = R(/काट|काटो|हटा|हटाओ|हटाएं|निकाल|मिटा|रिमूव|डिलीट/)
const ADD_EN = R(/\b(add|make|generate|create|put|turn on|show|give me|transcribe|caption)\b/)
const ADD_BN = R(/যোগ|দাও|দিন|করো|করুন|বানাও|লাগাও|তৈরি|চালু/)
const ADD_HI = R(/जोड़|जोड़ो|जोड़ें|डाल|डालो|लगा|लगाओ|बना|बनाओ|चालू|दिखा|दो/)
const MAKE_BN = R(/করো|করুন|কর|বানাও|বানিয়ে|দাও/)
const MAKE_HI = R(/करो|करें|कर दो|बनाओ|बना दो|बनाएं/)

const SILENCE = R(/\b(silence|silences|silent|pauses?|gaps?|dead air|quiet parts?|breaks)\b|নীরবতা|নিস্তব্ধতা|সাইলেন্স|চুপ|ফাঁকা|বিরতি|পজ|साइलेंस|साइलेन्स|खामोशी|ख़ामोशी|चुप्पी|सन्नाटा|पॉज़|पॉज|गैप|खाली/)
const FILLER = R(/\b(fillers?|filler words|ums?|uhs?|umm+|uhm+|ahs?|likes)\b|ফিলার|উম|আম্ম|অ্যা|फिलर|उम्म?|अं+|अह/)
const CUTS = R(/\b(all )?(the )?cuts\b|সব কাট|সমস্ত কাট|কাটগুলো|सारे कट|सभी कट|कट्स/)
const CAPTION = R(/\b(captions?|subtitles?|subs|closed captions)\b|ক্যাপশন|সাবটাইটেল|উপশিরোনাম|कैप्शन|कैपशन|सबटाइटल|उपशीर्षक/)
const NOISE = R(/\b(noise|background noise|hiss|hum|denoise|de noise)\b|নয়েজ|নয়েজ|আওয়াজ|আওয়াজ|গোলমাল|শোর|शोर|नॉइज़|नॉइज|आवाज़ साफ|आवाज साफ/)

const VERTICAL = R(/\b(vertical|portrait|9 ?(by|x|on|to)? ?16|tik ?tok|reels?|shorts|story)\b|ভার্টিকাল|ভার্টিক্যাল|উল্লম্ব|লম্বালম্বি|পোর্ট্রেট|রিলস|শর্টস|वर्टिकल|खड़ा|खडा|लंबवत|पोर्ट्रेट|रील्स|शॉर्ट्स/)
const HORIZONTAL = R(/\b(horizontal|landscape|widescreen|wide|16 ?(by|x|on|to)? ?9|youtube)\b|হরাইজন্টাল|হরিজন্টাল|আনুভূমিক|ল্যান্ডস্কেপ|চওড়া|ইউটিউব|हॉरिजॉन्टल|हॉरिज़ॉन्टल|होरिजोंटल|लैंडस्केप|आड़ा|आडा|चौड़ा|यूट्यूब/)
const SQUARE = R(/\b(square|1 ?(by|x|on|to)? ?1|instagram feed)\b|স্কোয়ার|স্কয়ার|বর্গ|স্কোয়্যার|स्क्वायर|स्क्वेयर|चौकोर|वर्गाकार/)
const ORIGINAL = R(/\b(original (size|aspect|ratio|format))\b|আসল মাপ|মূল মাপ|ओरिजिनल साइज|असली साइज/)

const UNDO = R(/\b(undo|go back|revert|take that back|oops)\b|আনডু|আন্ডু|ফিরিয়ে আনো|ফিরিয়ে দাও|আগের মতো|আগেরটা|পূর্বাবস্থা|अनडू|अन्डू|अंडू|वापस करो|वापस लाओ|पहले जैसा|पूर्ववत|उलट दो/)
const REDO = R(/\b(redo|do it again|re do)\b|রিডু|রিডো|আবার করো|পুনরায় করো|रीडू|रिडू|री डू|फिर से करो|दोबारा करो/)
const PLAY = R(/^(play|resume|start playing|play (it|the video|video))$|^(ভিডিও )?(চালাও|চালু করো|প্লে করো|প্লে)$|^(वीडियो )?(चलाओ|चलाइए|प्ले करो|प्ले)$/)
const PAUSE = R(/^(pause|stop|hold on|pause (it|the video|video)|stop (it|the video|playing))$|^(ভিডিও )?(থামাও|থামো|পজ করো|পজ|স্টপ)$|^(वीडियो )?(रोको|रुको|पॉज़ करो|पॉज करो|पॉज़|पॉज|स्टॉप)$/)
const EXPORT = R(/\b(export|render( the)? video|download( the)? video|save( the)? video)\b|এক্সপোর্ট|রপ্তানি|ভিডিও সেভ|एक्सपोर्ट|वीडियो सेव|निर्यात/)

const FIRIYE = R(/ফিরিয়ে|वापस/)
const LESS = R(/\b(reduce|clean|fix|less)\b|কমাও|কম করো|পরিষ্কার|कम करो|कम|साफ/)
const ENHANCE = R(/\benhance (the )?(voice|audio)\b|ভয়েস ভালো|আওয়াজ ভালো|आवाज़ बेहतर|आवाज बेहतर/)
const MAKE_EN = /\b(make|turn|switch|change|convert|set|go|crop|reframe)\b|\bto\b/

type Rule = { test: (t: string) => boolean; make: (t: string) => VoiceCommand }

const removing = (t: string) => REMOVE_EN.test(t) || REMOVE_BN.test(t) || REMOVE_HI.test(t)
const adding = (t: string) => ADD_EN.test(t) || ADD_BN.test(t) || ADD_HI.test(t)
const making = (t: string) => MAKE_EN.test(t) || MAKE_BN.test(t) || MAKE_HI.test(t)

/** Ordered: more specific intents first ("undo all cuts" is clear-cuts, not undo). */
const RULES: Rule[] = [
  { test: (t) => CUTS.test(t) && (/\b(clear|reset|undo|remove|restore|bring back)\b/.test(t) || REMOVE_BN.test(t) || REMOVE_HI.test(t) || FIRIYE.test(t)), make: () => ({ type: 'clear-cuts' }) },
  { test: (t) => SILENCE.test(t) && (removing(t) || /^\s*(no )?(silence|silences)\s*$/.test(t)), make: () => ({ type: 'cut-silence' }) },
  { test: (t) => FILLER.test(t) && removing(t), make: () => ({ type: 'remove-fillers' }) },
  { test: (t) => CAPTION.test(t) && (adding(t) || !removing(t)), make: (t) => ({ type: 'captions', language: spokenLanguage(t) }) },
  { test: (t) => NOISE.test(t) && (removing(t) || LESS.test(t) || /denoise|de noise/.test(t)), make: () => ({ type: 'denoise' }) },
  { test: (t) => ENHANCE.test(t), make: () => ({ type: 'denoise' }) },
  { test: (t) => VERTICAL.test(t) && (making(t) || t.split(' ').length <= 2), make: () => ({ type: 'aspect', aspect: '9:16' }) },
  { test: (t) => HORIZONTAL.test(t) && (making(t) || t.split(' ').length <= 2), make: () => ({ type: 'aspect', aspect: '16:9' }) },
  { test: (t) => SQUARE.test(t) && (making(t) || t.split(' ').length <= 2), make: () => ({ type: 'aspect', aspect: '1:1' }) },
  { test: (t) => ORIGINAL.test(t), make: () => ({ type: 'aspect', aspect: 'original' }) },
  { test: (t) => REDO.test(t), make: () => ({ type: 'redo' }) },
  { test: (t) => UNDO.test(t), make: () => ({ type: 'undo' }) },
  { test: (t) => EXPORT.test(t), make: () => ({ type: 'export' }) },
  { test: (t) => PAUSE.test(t), make: () => ({ type: 'pause' }) },
  { test: (t) => PLAY.test(t), make: () => ({ type: 'play' }) },
]

/** Strip polite fillers so "please, could you cut the silence" still matches the short forms. */
function stripPolite(t: string): string {
  return t
    .replace(/^(hey |ok |okay )?(chhobicut |chobicut )?/, '')
    .replace(/\b(please|can you|could you|would you|kindly|now|just)\b/g, ' ')
    .replace(/(প্লিজ|দয়া করে|দয়া করে|একটু|এবার)/g, ' ')
    .replace(/(कृपया|प्लीज़|प्लीज|ज़रा|जरा|अब)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Parse one utterance. Returns null when nothing matched (the UI then says it did not understand). */
export function parseVoiceCommand(raw: string): ParsedCommand | null {
  const text = stripPolite(normalizeSpeech(raw))
  if (!text || text.length > 200) return null
  for (const r of RULES) if (r.test(text)) return { command: r.make(text), lang: scriptOf(text), text }
  return null
}

/** Example phrases per language (help text, tests and the UI hint). */
export const VOICE_EXAMPLES: Record<CommandLang, string[]> = {
  en: ['cut the silence', 'make it vertical', 'add captions in Bengali', 'undo'],
  bn: ['নীরবতা কেটে দাও', 'ভার্টিকাল করো', 'বাংলায় ক্যাপশন যোগ করো', 'আনডু'],
  hi: ['खामोशी हटाओ', 'वर्टिकल बनाओ', 'बंगाली में कैप्शन जोड़ो', 'अनडू'],
}
