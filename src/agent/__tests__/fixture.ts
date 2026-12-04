import { createProject, type Project } from '../../state/project'
import type { EditorWord } from '../../timeline/edit'

/**
 * A ~60 s talking-head project: sentences with long pauses, two fillers and an abandoned take.
 * Enough for every tool (silences, fillers, bad takes, trim, emphasis, emoji) to do something.
 */
export function fixtureProject(): Project {
  const lines = [
    'So today I want to',
    'So today I want to show you the fastest way to edit 100 videos.',
    'um',
    'This trick saved me 10 hours every single week and it is completely free.',
    'uh',
    'First you record everything in one take without stopping.',
    'Then you let the editor cut every silence and every mistake automatically.',
    'The secret is that captions keep people watching until the very end.',
    'Most creators lose half their viewers in the first 3 seconds.',
    'So start with a hook that makes a promise and pay it off fast.',
    'If this helped you then follow for more editing tips like this.',
  ]
  const words: EditorWord[] = []
  let t = 0.4
  let n = 0
  for (const line of lines) {
    const toks = line.split(' ')
    for (const tok of toks) {
      const d = 0.32
      words.push({ id: `w${n++}`, text: tok, start: t, end: t + d * 0.9, isFiller: tok === 'um' || tok === 'uh' })
      t += d
    }
    t += line.length > 30 ? 1.4 : 0.9 // long pauses between sentences
  }
  const p = createProject({ name: 'talk.mp4', type: 'video/mp4', size: 1, width: 1920, height: 1080, duration: Math.ceil(t + 1) }, 'Talk')
  return { ...p, language: 'en', words, cutSettings: { ...p.cutSettings, silences: false, fillers: false }, reframe: { ...p.reframe, aspect: 'original' } }
}
