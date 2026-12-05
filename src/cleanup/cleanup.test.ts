import { describe, expect, it } from 'vitest'
import type { Word } from '../engine/types'
import { markFillers } from '../engine/fillers'
import type { EditorWord } from '../timeline/edit'
import {
  applyCleanup,
  boundaryScores,
  chapterTitlesPrompt,
  chaptersToText,
  cleanExtraFillers,
  detectChapters,
  fitTags,
  formatTimestamp,
  parseChapterTitles,
  planCleanup,
  summarizeCleanup,
  toggleCut,
  toggleKind,
  withLlmTitles,
  youtubeChapterIssues,
  youtubeKit,
} from '.'
import { splitSegments } from '../ai/segments'

/** Words from a script: each word 0.3 s; `|` adds a 1.2 s pause, `||` a 3 s one. */
function speak(script: string, t0 = 0): EditorWord[] {
  const out: EditorWord[] = []
  let t = t0
  for (const tok of script.split(/\s+/).filter(Boolean)) {
    if (tok === '|' || tok === '||') {
      t += tok === '|' ? 1.2 : 3
      continue
    }
    out.push({ id: `w${out.length}`, text: tok, start: +t.toFixed(3), end: +(t + 0.26).toFixed(3) })
    t += 0.3
  }
  return out
}
const dur = (w: Word[]) => (w.at(-1)?.end ?? 0) + 0.5

describe('filler lists', () => {
  it('marks Hinglish and Banglish discourse markers', () => {
    const hi = markFillers(speak('Matlab ki, yeh tool bahut fast hai.'), 'hi')
    expect(hi.filter((w) => w.isFiller).map((w) => w.text)).toEqual(['Matlab', 'ki,'])
    const bn = markFillers(speak('Ashole, ei app ta khub bhalo.'), 'bn')
    expect(bn.filter((w) => w.isFiller).map((w) => w.text)).toEqual(['Ashole,'])
    expect(markFillers(speak('um the uhh plan'), 'en').filter((w) => w.isFiller)).toHaveLength(2)
  })

  it('keeps soft words that carry meaning', () => {
    const w = markFillers(speak('I really like this camera.'), 'en')
    expect(w.some((x) => x.isFiller)).toBe(false)
  })
})

describe('planCleanup', () => {
  const words = speak('Um, so today I want to | So today I want to show you the the editor. || It is uh fast.')
  const plan = planCleanup(words, [], dur(words), { language: 'en', minPauseSec: 0.6, padSec: 0.1 })

  it('finds every kind of cut, sorted by time', () => {
    const kinds = new Set(plan.map((c) => c.kind))
    expect(kinds).toEqual(new Set(['filler', 'pause', 'retake', 'repeat']))
    for (let i = 1; i < plan.length; i++) expect(plan[i].start).toBeGreaterThanOrEqual(plan[i - 1].start)
    expect(plan.find((c) => c.kind === 'retake')?.text).toMatch(/today I want to$/)
    expect(plan.find((c) => c.kind === 'repeat')?.text).toBe('the')
    expect(plan.filter((c) => c.kind === 'filler').map((c) => c.text)).toContain('uh')
  })

  it('never puts one word in two cuts', () => {
    const all = plan.flatMap((c) => c.indices)
    expect(new Set(all).size).toBe(all.length)
  })

  it('pads pauses and respects the threshold', () => {
    const p = plan.find((c) => c.kind === 'pause' && c.end - c.start > 2)!
    expect(p).toBeTruthy()
    const before = words.find((w) => w.end <= p.start + 0.2 && w.text === 'editor.')!
    expect(p.start).toBeCloseTo(before.end + 0.1, 2)
    const strict = planCleanup(words, [], dur(words), { fillers: false, retakes: false, repeats: false, minPauseSec: 5 })
    expect(strict).toHaveLength(0)
  })

  it('applies only enabled cuts, in one transform, and finds nothing new afterwards', () => {
    const retake = plan.find((c) => c.kind === 'retake')!
    const edited = toggleCut(plan, retake.id, false)
    const p = applyCleanup({ words, autoCuts: [] }, edited)
    expect(retake.indices.every((i) => !p.words[i].cut)).toBe(true)
    expect(plan.find((c) => c.kind === 'repeat')!.indices.every((i) => p.words[i].cut)).toBe(true)
    expect(p.autoCuts.length).toBeGreaterThan(0)
    const again = planCleanup(p.words, p.autoCuts, dur(words), { language: 'en', minPauseSec: 0.6, padSec: 0.1, retakes: false })
    expect(again).toHaveLength(0)
  })

  it('summarizes enabled cuts and toggles a whole kind', () => {
    const s = summarizeCleanup(plan)
    expect(s.enabled).toBe(plan.length)
    expect(s.savedSec).toBeGreaterThan(3)
    const off = summarizeCleanup(toggleKind(plan, 'pause', false))
    expect(off.counts.pause).toBe(0)
    expect(off.savedSec).toBeLessThan(s.savedSec)
    expect(applyCleanup({ words, autoCuts: [] }, toggleKind(toggleKind(toggleKind(toggleKind(plan, 'pause', false), 'filler', false), 'retake', false), 'repeat', false)).words).toBe(words)
  })

  it('treats undefined options as defaults', () => {
    const same = planCleanup(words, [], dur(words), { language: 'en', fillers: undefined, pauses: undefined, minPauseSec: undefined, padSec: undefined })
    expect(same.map((c) => c.id)).toEqual(planCleanup(words, [], dur(words), { language: 'en' }).map((c) => c.id))
  })

  it('honours extra filler words and caps them', () => {
    const w = speak('This is basically okay yaar trust me.')
    expect(planCleanup(w, [], dur(w), { pauses: false, extraFillers: ['yaar'] }).map((c) => c.text)).toContain('yaar')
    expect(cleanExtraFillers(Array.from({ length: 80 }, (_, i) => `w${i}`))).toHaveLength(50)
    expect(cleanExtraFillers(['  ok ', 3 as never, 'ok'])).toEqual(['ok'])
  })
})

const TOPICS = [
  'Cameras matter. A good camera sensor gives clean video. Camera lenses change the camera look. Sensor size and lens choice shape every camera shot.',
  'Next, lighting. Soft lighting flatters faces. A key light and fill light balance shadows. Lighting colour temperature keeps skin natural under lighting.',
  'Now audio. Microphone placement beats microphone price. A lavalier microphone stays close. Audio levels and microphone gain avoid clipping audio.',
  'Finally editing. Editing removes pauses. Good editing keeps pace. Editing captions and editing colour finish the video edit.',
]

function lecture(): Word[] {
  // Repeat each topic so each chapter lasts well over 30 s.
  const script = TOPICS.map((t) => `${t} ${t} ${t}`).join(' | ')
  return speak(script)
}

describe('detectChapters', () => {
  const words = lecture()
  const chapters = detectChapters(words, { minChapterSec: 15, targetChapterSec: 20 })

  it('finds the topic boundaries', () => {
    expect(chapters.length).toBe(4)
    expect(chapters[0].start).toBe(0)
    expect(chapters.map((c) => c.title.toLowerCase())).toEqual([
      expect.stringContaining('camera'),
      expect.stringContaining('lighting'),
      expect.stringContaining('microphone'),
      expect.stringContaining('editing'),
    ])
    for (let i = 1; i < chapters.length; i++) expect(chapters[i].start).toBe(chapters[i - 1].end)
    expect(youtubeChapterIssues(chapters)).toEqual([])
  })

  it('respects min length and max count', () => {
    const one = detectChapters(words, { maxChapters: 1 })
    expect(one).toHaveLength(1)
    expect(one[0].end).toBeCloseTo(words.at(-1)!.end, 2)
    for (const c of detectChapters(words, { minChapterSec: 60, targetChapterSec: 20 })) expect(c.end - c.start).toBeGreaterThanOrEqual(60)
    expect(detectChapters([])).toEqual([])
  })

  it('scores cue words and pauses as boundaries', () => {
    const segs = splitSegments(words, { pauseSec: 1, maxWords: 35 })
    const scores = boundaryScores(words, segs)
    const cue = segs.findIndex((s) => s.text.startsWith('Next,'))
    expect(scores[cue]).toBeGreaterThan(Math.max(...scores.slice(1, cue)))
  })

  it('flags chapters YouTube would ignore', () => {
    expect(youtubeChapterIssues([{ start: 5, end: 8 }])).toEqual(['too-few', 'first-not-zero', 'too-short'])
  })

  it('handles Bengali and Hindi text', () => {
    const bn = speak('ক্যামেরা খুব জরুরি। ক্যামেরা সেন্সর ভালো। '.repeat(12) + ' || এবার আলো। আলো নরম রাখুন। '.repeat(12))
    const ch = detectChapters(bn, { minChapterSec: 10, targetChapterSec: 20, maxChapters: 2 })
    expect(ch).toHaveLength(2)
    expect(ch[1].title).toMatch(/আলো/)
  })
})

describe('LLM chapter titles', () => {
  const words = lecture()
  const chapters = detectChapters(words, { minChapterSec: 15, targetChapterSec: 20 })

  it('builds a bounded prompt', () => {
    const msgs = chapterTitlesPrompt(words, chapters, { language: 'bn' })
    expect(msgs[0].content).toContain('JSON array')
    expect(msgs[0].content).toContain('(bn)')
    expect(msgs[1].content.length).toBeLessThan(4 * 620 + 200)
  })

  it('accepts a clean JSON array, even inside prose or a code fence', () => {
    const r = withLlmTitles(chapters, 'Sure!\n```json\n["Camera basics", "1. Light it right", "0:45 - Clean audio", "\\"Edit fast\\""]\n```')
    expect(r.used).toBe(true)
    expect(r.chapters.map((c) => c.title)).toEqual(['Camera basics', 'Light it right', 'Clean audio', 'Edit fast'])
  })

  it('rejects malformed or wrong-length replies', () => {
    expect(parseChapterTitles('no json here', 4)).toBeNull()
    expect(parseChapterTitles('["a", "b"]', 4)).toBeNull()
    expect(parseChapterTitles('["a", 2, "c", "d"]', 4)).toBeNull()
    expect(parseChapterTitles('["a", "", "c", "d"]', 4)).toBeNull()
    expect(parseChapterTitles('[' + '"x",'.repeat(6000) + '"x"]', 6001)).toBeNull()
    expect(withLlmTitles(chapters, '{}').used).toBe(false)
    const ctl = parseChapterTitles('["a\\u0000b", "c", "d", "e"]', 4)!
    expect(ctl[0]).toBe('a b')
  })
})

describe('YouTube kit', () => {
  it('formats timestamps the way YouTube parses them', () => {
    expect(formatTimestamp(0)).toBe('0:00')
    expect(formatTimestamp(65.9)).toBe('1:05')
    expect(formatTimestamp(3725)).toBe('1:02:05')
    expect(formatTimestamp(NaN)).toBe('0:00')
    expect(chaptersToText([{ start: 0, title: 'Intro\nline' }, { start: 75, title: 'Next' }])).toBe('0:00 Intro line\n1:15 Next')
  })

  it('keeps tags inside the 500-character budget', () => {
    const many = Array.from({ length: 200 }, (_, i) => `tag number ${i}`)
    const tags = fitTags(many)
    const cost = tags.reduce((s, t, i) => s + t.length + (t.includes(' ') ? 2 : 0) + (i ? 1 : 0), 0)
    expect(cost).toBeLessThanOrEqual(500)
    expect(fitTags(['A', 'a', '#b,c', ''])).toEqual(['A', 'b c'])
  })

  it('builds titles, hashtags and a description with chapters', () => {
    const words = lecture()
    const chapters = detectChapters(words, { minChapterSec: 15, targetChapterSec: 20 })
    const kit = youtubeKit(words, chapters, { llmTitle: 'Make better videos at home', extraTags: ['chhobicut'] })
    expect(kit.titles[0]).toBe('Make better videos at home')
    expect(kit.titles.every((t) => t.length <= 100)).toBe(true)
    expect(kit.hashtags.length).toBeLessThanOrEqual(3)
    expect(kit.hashtags.every((h) => h.startsWith('#'))).toBe(true)
    expect(kit.tags[0]).toBe('chhobicut')
    expect(kit.description).toContain('Chapters\n0:00 ')
    expect(kit.description.length).toBeLessThanOrEqual(5000)
    expect(kit.chapterText.split('\n')).toHaveLength(chapters.length)
  })
})
