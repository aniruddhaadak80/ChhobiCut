import { describe, expect, it, vi } from 'vitest'
import { createProject } from '../../state/project'
import { clipFileName, clipProject, exportClips } from '../batch'
import type { Clip } from '../clips'
import { script } from './helpers'

const media = { name: 'talk.mp4', type: 'video/mp4', size: 1, width: 1920, height: 1080, duration: 120 }

function project() {
  const p = createProject(media)
  p.words = script(Array.from({ length: 40 }, (_, i) => `Sentence number ${i} is here.`))
  p.meta = { [p.words[0].id]: { emphasis: true }, [p.words[100].id]: { emphasis: true } }
  return p
}

const clip = (start: number, end: number, score: number): Clip => ({
  id: `c${score}`,
  start,
  end,
  score,
  breakdown: { hook: 0.5, completeness: 1, keywords: 0.5, energy: null, pace: 1, duration: 1 },
  reason: '',
  reasonParts: [{ kind: 'balanced' }],
  hookText: '',
  text: '',
  keywords: [],
})

describe('batch clip export', () => {
  it('builds a standalone project with only the clip kept', () => {
    const p = project()
    const c = clipProject(p, clip(10, 30, 80), 'x')
    expect(c.id).not.toBe(p.id)
    expect(c.words.every((w) => w.end > 10 && w.start < 30)).toBe(true)
    expect(c.autoCuts).toEqual([
      { start: 0, end: 10 },
      { start: 30, end: 120 },
    ])
    expect(Object.keys(c.meta).every((id) => c.words.some((w) => w.id === id))).toBe(true)
    expect(p.autoCuts).toEqual([]) // original untouched
  })

  it('names files by rank and score', () => {
    expect(clipFileName('My talk!', 2, { score: 87 }, 'mp4')).toBe('My-talk-clip-02-87.mp4')
  })

  it('exports each clip in order and reports overall progress', async () => {
    const p = project()
    const calls: { start: number; end: number }[] = []
    const exporter = vi.fn(async (proj, _m, _o, onProgress) => {
      calls.push({ start: proj.autoCuts[0].end, end: proj.autoCuts[1].start })
      onProgress({ phase: 'video', progress: 0.5 })
      return { blob: new Blob(['x']), extension: 'mp4' } as never
    })
    const progress: number[] = []
    const files: string[] = []
    const out = await exportClips(
      p,
      new Blob(),
      [clip(10, 30, 90), clip(50, 70, 70)],
      { resolution: 720, fps: 30, captions: true, engine: 'auto' },
      (bp) => progress.push(bp.progress),
      (item) => files.push(item.fileName),
      undefined,
      exporter as never,
    )
    expect(out).toHaveLength(2)
    expect(calls).toEqual([
      { start: 10, end: 30 },
      { start: 50, end: 70 },
    ])
    expect(files[0]).toMatch(/clip-01-90\.mp4$/)
    expect(progress[progress.length - 1]).toBe(1)
    for (let i = 1; i < progress.length; i++) expect(progress[i]).toBeGreaterThanOrEqual(progress[i - 1])
  })
})
