import { describe, expect, it } from 'vitest'
import { normalizeSpeech, parseVoiceCommand, spokenLanguage, VOICE_EXAMPLES, type VoiceCommand } from '../commands'

const cases: [string, VoiceCommand, 'en' | 'bn' | 'hi'][] = [
  // English
  ['Cut the silence.', { type: 'cut-silence' }, 'en'],
  ['please remove all the pauses', { type: 'cut-silence' }, 'en'],
  ['Make it vertical!', { type: 'aspect', aspect: '9:16' }, 'en'],
  ['switch to landscape', { type: 'aspect', aspect: '16:9' }, 'en'],
  ['make it square', { type: 'aspect', aspect: '1:1' }, 'en'],
  ['Add captions in Bengali', { type: 'captions', language: 'bn' }, 'en'],
  ['generate subtitles', { type: 'captions', language: undefined }, 'en'],
  ['Undo.', { type: 'undo' }, 'en'],
  ['redo', { type: 'redo' }, 'en'],
  ['undo all the cuts', { type: 'clear-cuts' }, 'en'],
  ['remove the ums', { type: 'remove-fillers' }, 'en'],
  ['remove background noise', { type: 'denoise' }, 'en'],
  ['play', { type: 'play' }, 'en'],
  ['pause', { type: 'pause' }, 'en'],
  ['export the video', { type: 'export' }, 'en'],
  // Bengali (Whisper output, incl. English loanwords in Bengali script)
  ['নীরবতা কেটে দাও।', { type: 'cut-silence' }, 'bn'],
  ['সাইলেন্স কাটো', { type: 'cut-silence' }, 'bn'],
  ['ভার্টিকাল করো', { type: 'aspect', aspect: '9:16' }, 'bn'],
  ['ল্যান্ডস্কেপ করে দাও', { type: 'aspect', aspect: '16:9' }, 'bn'],
  ['বাংলায় ক্যাপশন যোগ করো', { type: 'captions', language: 'bn' }, 'bn'],
  ['হিন্দিতে সাবটাইটেল দাও', { type: 'captions', language: 'hi' }, 'bn'],
  ['আনডু', { type: 'undo' }, 'bn'],
  ['আগের মতো করে দাও', { type: 'undo' }, 'bn'],
  ['রিডু', { type: 'redo' }, 'bn'],
  ['ফিলার বাদ দাও', { type: 'remove-fillers' }, 'bn'],
  ['থামাও', { type: 'pause' }, 'bn'],
  ['এক্সপোর্ট করো', { type: 'export' }, 'bn'],
  // Hindi
  ['खामोशी हटाओ', { type: 'cut-silence' }, 'hi'],
  ['साइलेंस काट दो।', { type: 'cut-silence' }, 'hi'],
  ['वर्टिकल बनाओ', { type: 'aspect', aspect: '9:16' }, 'hi'],
  ['इसे स्क्वायर कर दो', { type: 'aspect', aspect: '1:1' }, 'hi'],
  ['बंगाली में कैप्शन जोड़ो', { type: 'captions', language: 'bn' }, 'hi'],
  ['हिंदी में सबटाइटल लगाओ', { type: 'captions', language: 'hi' }, 'hi'],
  ['अनडू', { type: 'undo' }, 'hi'],
  ['वापस करो', { type: 'undo' }, 'hi'],
  ['सारे कट हटाओ', { type: 'clear-cuts' }, 'hi'],
  ['शोर कम करो', { type: 'denoise' }, 'hi'],
  ['रोको', { type: 'pause' }, 'hi'],
  ['चलाओ', { type: 'play' }, 'hi'],
]

describe('voice command parser', () => {
  for (const [text, command, lang] of cases) {
    it(`${lang}: “${text}”`, () => {
      const r = parseVoiceCommand(text)
      expect(r?.command).toEqual(command)
      expect(r?.lang).toBe(lang)
    })
  }
  it('understands every example phrase it advertises', () => {
    for (const list of Object.values(VOICE_EXAMPLES)) for (const p of list) expect(parseVoiceCommand(p), p).not.toBeNull()
  })
  it('ignores chatter and over-long input', () => {
    expect(parseVoiceCommand('what a lovely day')).toBeNull()
    expect(parseVoiceCommand('')).toBeNull()
    expect(parseVoiceCommand('আজ আবহাওয়া ভালো')).toBeNull()
    expect(parseVoiceCommand('undo '.repeat(60))).toBeNull()
  })
  it('normalises punctuation, danda and zero-width joiners', () => {
    expect(normalizeSpeech('  Cut—the   SILENCE!! ')).toBe('cut the silence')
    expect(normalizeSpeech('আনডু।')).toBe('আনডু')
    expect(normalizeSpeech('ক্\u200dযাপশন')).toBe('ক্যাপশন')
  })
  it('maps spoken language names', () => {
    expect(spokenLanguage('in bangla')).toBe('bn')
    expect(spokenLanguage('हिन्दी में')).toBe('hi')
    expect(spokenLanguage('ইংরেজিতে')).toBe('en')
    expect(spokenLanguage('in klingon')).toBeUndefined()
  })
})
