import { describe, expect, it, vi } from 'vitest'
import { colorDistance, contrastRatio, frameDiff, frameStats, globalShift, overlap, relLuminance, type Pixels } from '../stats'
import { captionBoxOf, critique, editRanges, fmtTime, samplePlan, type FrameSample } from '../critic'
import { detectOllamaVision, ollamaDescribe } from '../ollama'
import { taskFor } from '../protocol'
import { describeRequest, INSPECT_TOOLS, isCritiqueRequest, runCritique, runDescribe, type VisionContext } from '../../agent/inspect'
import { readStream } from '../../agent/providers/openai-compat'
import { getTool, runCall } from '../../agent/tools'
import { fixtureProject } from '../../agent/__tests__/fixture'
import { visionBn, visionEn, visionHi } from '../i18n'

const W = 96
const H = 54

/** Solid frame, optionally with a square of another colour to give it structure. */
function frame(rgb: [number, number, number], square?: { x: number; y: number; size?: number; rgb?: [number, number, number] }): Pixels {
  const data = new Uint8ClampedArray(W * H * 4)
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4
      const inSq = square && x >= square.x && x < square.x + (square.size ?? 20) && y >= square.y && y < square.y + (square.size ?? 20)
      const c = inSq ? (square!.rgb ?? [255, 255, 255]) : rgb
      data[i] = c[0]
      data[i + 1] = c[1]
      data[i + 2] = c[2]
      data[i + 3] = 255
    }
  return { width: W, height: H, data }
}

/** Gradient frame (left→right), shifted by `dx` pixels, for shake / jump tests. */
function gradient(dx = 0): Pixels {
  const data = new Uint8ClampedArray(W * H * 4)
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4
      const v = Math.round(((((x + dx) % W) + W) % W) / W * 200 + ((y * 3) % 40))
      data[i] = v
      data[i + 1] = v
      data[i + 2] = v
      data[i + 3] = 255
    }
  return { width: W, height: H, data }
}

const sample = (px: Pixels, o: Partial<FrameSample> & { out: number }): FrameSample => ({ t: o.out, role: 'even', ...o, stats: frameStats(px) })

describe('frame stats', () => {
  it('measures brightness, contrast and palette', () => {
    const black = frameStats(frame([0, 0, 0]))
    expect(black.mean).toBeLessThan(0.01)
    expect(black.std).toBeLessThan(0.01)
    expect(frameStats(frame([255, 255, 255])).mean).toBeGreaterThan(0.99)
    expect(frameStats(frame([0, 0, 0], { x: 10, y: 10, size: 30 })).std).toBeGreaterThan(0.2)
    expect(frameStats(frame([255, 0, 0])).palette[0]).toBe('#ff0000')
  })

  it('compares frames and finds a global shift', () => {
    const a = frameStats(gradient(0))
    expect(frameDiff(a, frameStats(gradient(0)))).toBe(0)
    expect(globalShift(a, frameStats(gradient(0)))).toMatchObject({ dx: 0, dy: 0 })
    expect(Math.abs(globalShift(a, frameStats(gradient(-6))).dx)).toBeGreaterThanOrEqual(1)
  })

  it('computes WCAG contrast and colour distance', () => {
    expect(contrastRatio(relLuminance('#ffffff'), relLuminance('#000000'))).toBeCloseTo(21, 0)
    expect(contrastRatio(relLuminance('#777777'), relLuminance('#777777'))).toBe(1)
    expect(colorDistance('#ff0000', '#ff0000')).toBe(0)
    expect(colorDistance('#ff0000', '#00ff00')).toBeGreaterThan(300)
    expect(overlap({ x: 0, y: 0, w: 1, h: 1 }, { x: 0.5, y: 0, w: 0.5, h: 1 })).toBeCloseTo(0.5)
  })

  it('rejects malformed frames', () => {
    expect(() => frameStats({ width: 10, height: 10, data: new Uint8ClampedArray(10) })).toThrow(/too small/)
    expect(() => frameStats({ width: 0, height: 10, data: new Uint8ClampedArray(0) })).toThrow(/size/)
  })
})

describe('sample plan', () => {
  it('samples evenly plus both sides of every cut, in output order', () => {
    const plan = samplePlan([{ start: 0, end: 10 }, { start: 15, end: 25 }], 8)
    expect(plan.filter((s) => s.role === 'even')).toHaveLength(8)
    const before = plan.find((s) => s.role === 'cutBefore')!
    const after = plan.find((s) => s.role === 'cutAfter')!
    expect(before.t).toBeCloseTo(9.96)
    expect(after.t).toBeCloseTo(15.04)
    expect(after.out).toBeCloseTo(10.04)
    expect(plan.map((s) => s.out)).toEqual([...plan.map((s) => s.out)].sort((a, b) => a - b))
    expect(samplePlan([], 8)).toEqual([])
  })
})

describe('critic', () => {
  const box = { x: 0.08, y: 0.6, w: 0.84, h: 0.18 }

  it('flags black frames with a cut_range fix', () => {
    const issues = critique({
      samples: [sample(frame([0, 0, 0]), { out: 1, t: 1 }), sample(frame([2, 2, 2]), { out: 2, t: 2 }), sample(gradient(), { out: 5, t: 5 })],
      captionBox: null,
      captionColor: '#ffffff',
      palette: [],
    })
    const black = issues.filter((i) => i.kind === 'black')
    expect(black).toHaveLength(1)
    expect(black[0].fix).toEqual({ tool: 'cut_range', args: { start_sec: 0.9, end_sec: 2.1 } })
    expect(black[0].message).toMatch(/^0:01 black frames/)
  })

  it('flags a jump cut when both sides of a cut are the same shot', () => {
    const issues = critique({
      samples: [sample(gradient(0), { out: 4.96, t: 4.96, role: 'cutBefore', pair: 0 }), sample(gradient(2), { out: 5.04, t: 8, role: 'cutAfter', pair: 0 })],
      captionBox: null,
      captionColor: '#ffffff',
      palette: [],
    })
    expect(issues.map((i) => i.kind)).toEqual(['jumpCut'])
    expect(issues[0].fix?.tool).toBe('auto_zoom')
  })

  it('does not flag a real shot change', () => {
    const issues = critique({
      samples: [sample(gradient(0), { out: 4.96, role: 'cutBefore', pair: 0 }), sample(frame([200, 30, 30], { x: 50, y: 5 }), { out: 5.04, role: 'cutAfter', pair: 0 })],
      captionBox: null,
      captionColor: '#ffffff',
      palette: [],
    })
    expect(issues.filter((i) => i.kind === 'jumpCut')).toEqual([])
  })

  it('moves captions off a face and fixes low contrast', () => {
    const issues = critique({
      samples: [sample(frame([235, 235, 235]), { out: 3, faces: [{ x: 0.4, y: 0.55, w: 0.2, h: 0.3 }] })],
      captionBox: box,
      captionColor: '#ffffff',
      palette: [],
    })
    expect(issues.find((i) => i.kind === 'captionFace')!.fix).toEqual({ tool: 'caption_position', args: { position: 'top' } })
    const contrast = issues.find((i) => i.kind === 'lowContrast')!
    expect(contrast.fix).toEqual({ tool: 'caption_colors', args: { text_color: '#111111' } })
    expect(contrast.severity).toBe('high')
  })

  it('keeps legible captions quiet', () => {
    expect(critique({ samples: [sample(frame([20, 20, 40]), { out: 3, faces: [] })], captionBox: box, captionColor: '#ffffff', palette: [] })).toEqual([])
  })

  it('detects shaky footage from shake probes', () => {
    const samples: FrameSample[] = []
    for (let i = 0; i < 5; i++) {
      samples.push(sample(gradient(0), { out: i * 3, pair: i, role: 'even' }))
      samples.push(sample(gradient(i % 2 ? 9 : -9), { out: i * 3 + 0.2, pair: i, role: 'shake' }))
    }
    expect(critique({ samples, captionBox: null, captionColor: '#ffffff', palette: [] }).find((i) => i.kind === 'shaky')?.fix?.tool).toBe('auto_zoom')
    const steady = samples.map((s) => (s.role === 'shake' ? { ...s, stats: frameStats(gradient(0)) } : s))
    expect(critique({ samples: steady, captionBox: null, captionColor: '#ffffff', palette: [] }).some((i) => i.kind === 'shaky')).toBe(false)
  })

  it('flags an off-brand caption colour with the nearest brand colour', () => {
    const issues = critique({ samples: [sample(frame([10, 10, 10], { x: 0, y: 0 }), { out: 1 })], captionBox: box, captionColor: '#00ff00', palette: ['#ff3366', '#ffcc00'] })
    const off = issues.find((i) => i.kind === 'offBrand')!
    expect(off.fix?.tool).toBe('caption_colors')
    expect(['#FF3366', '#FFCC00']).toContain(off.fix?.args.text_color)
  })

  it('passes VLM notes through, trimmed', () => {
    const issues = critique({ samples: [], captionBox: null, captionColor: '#fff', palette: [], notes: [{ out: 7, t: 9, text: '  The subject is   out of focus. ' }] })
    expect(issues[0]).toMatchObject({ kind: 'vlm', at: 7, sourceAt: 9, detail: 'The subject is out of focus.' })
  })

  it('formats times', () => {
    expect(fmtTime(0)).toBe('0:00')
    expect(fmtTime(75.4)).toBe('1:15')
  })
})

describe('cut_range tool', () => {
  it('removes a source stretch and the words inside it', () => {
    const p = fixtureProject()
    const res = runCall(p, { tool: 'cut_range', args: { start_sec: 0, end_sec: 2 } })
    expect(res.project.autoCuts).toContainEqual({ start: 0, end: 2 })
    expect(res.project.words.filter((w) => w.end <= 2).every((w) => w.cut)).toBe(true)
    expect(() => runCall(p, { tool: 'cut_range', args: { start_sec: 3, end_sec: 2 } })).toThrow(/after/)
    expect(getTool('cut_range')?.role).toBe('editor')
  })
})

/** A fake VisionContext: black frames in the first 2 s of source, a dark-blue scene elsewhere. */
function fakeVision(extra: Partial<VisionContext> = {}): VisionContext & { grabbed: number[] } {
  const grabbed: number[] = []
  return {
    grabbed,
    grab: vi.fn(async (times: readonly number[]) => {
      grabbed.push(...times)
      return times.map((t) => (t < 2 ? frame([0, 0, 0]) : frame([30, 30, 60], { x: 10, y: 5 })))
    }),
    ...extra,
  }
}

describe('inspect tools', () => {
  it('registers critique and describe_frame with schemas', () => {
    expect(INSPECT_TOOLS.map((t) => t.name)).toEqual(['critique', 'describe_frame'])
    expect(INSPECT_TOOLS[1].parameters.required).toEqual(['time_sec'])
  })

  it('critique samples the edit and returns validated fixes', async () => {
    const p = fixtureProject()
    const v = fakeVision({ faces: vi.fn(async () => []) })
    const report = await runCritique(p, { samples: 20 }, v)
    expect(report.sampled).toBeGreaterThanOrEqual(20)
    expect(report.facesChecked).toBe(true)
    expect(report.issues.some((i) => i.kind === 'black')).toBe(true)
    expect(report.fixes.find((f) => f.tool === 'cut_range')).toBeTruthy()
    expect(report.vlm).toBeNull()
    expect(v.grabbed.every((t) => t >= 0 && t <= p.media!.duration)).toBe(true)
  })

  it('asks the VLM only when requested and keeps non-"ok" notes', async () => {
    const review = vi.fn(async (t: number) => (t > 20 ? 'Background is cluttered.' : 'ok'))
    const report = await runCritique(fixtureProject(), { samples: 8, vlm: true }, { ...fakeVision(), review, vlmLabel: 'ollama:moondream' })
    expect(review).toHaveBeenCalled()
    expect(report.vlm).toBe('ollama:moondream')
    expect(report.issues.some((i) => i.kind === 'vlm' && /cluttered/.test(i.message))).toBe(true)
  })

  it('validates arguments and needs media', async () => {
    await expect(runCritique(fixtureProject(), { samples: 1000 }, fakeVision())).rejects.toThrow(/samples/)
    await expect(runCritique({ ...fixtureProject(), media: null }, {}, fakeVision())).rejects.toThrow(/no video/)
  })

  it('describe_frame maps output time to source and needs a VLM', async () => {
    const p = fixtureProject()
    const cut = runCall(p, { tool: 'cut_range', args: { start_sec: 0, end_sec: 5 } }).project
    const start = editRanges(cut)[0].start
    expect(start).toBeGreaterThanOrEqual(5)
    const describeFn = vi.fn(async () => ' A person talking to the camera. ')
    const res = await runDescribe(cut, { time_sec: 1 }, { ...fakeVision(), describe: describeFn, vlmLabel: 'browser:Florence-2-base' })
    expect(res).toEqual({ time: '0:01', sourceSec: Math.round((start + 1) * 100) / 100, text: 'A person talking to the camera.', model: 'browser:Florence-2-base' })
    await expect(runDescribe(p, { time_sec: 1 }, fakeVision())).rejects.toThrow(/vision model/)
  })

  it('reads chat intents in en / bn / hi', () => {
    expect(isCritiqueRequest('Review my edit for problems')).toBe(true)
    expect(isCritiqueRequest('আমার এডিটে কোনো সমস্যা আছে কি না দেখো')).toBe(true)
    expect(isCritiqueRequest('मेरे एडिट में कमियाँ जाँचो')).toBe(true)
    expect(isCritiqueRequest('cut the silences')).toBe(false)
    expect(describeRequest('describe the frame at 1:05', 3)).toBe(65)
    expect(describeRequest("what's on screen", 3)).toBe(3)
    expect(describeRequest('add music', 3)).toBeNull()
  })

  it('caption box follows the brand position', () => {
    const p = fixtureProject()
    expect(captionBoxOf({ ...p, brand: { ...p.brand, positionY: 0.2 } })!.y).toBeLessThan(0.2)
    expect(captionBoxOf({ ...p, words: [] })).toBeNull()
  })
})

describe('streaming', () => {
  function sse(chunks: string[]): ReadableStream<Uint8Array> {
    const enc = new TextEncoder()
    return new ReadableStream({
      start(c) {
        for (const ch of chunks) c.enqueue(enc.encode(ch))
        c.close()
      },
    })
  }

  it('streams text deltas token by token and stitches tool calls', async () => {
    const tokens: string[] = []
    const res = await readStream(
      sse([
        'data: {"choices":[{"delta":{"content":"Hel"}}]}\n',
        'data: {"choices":[{"delta":{"content":"lo"}}]}\n\ndata: not json\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"cut_","arguments":"{\\"min_"}}]}}]}\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"silences","arguments":"gap_sec\\":0.4}"}}]}}]}\n',
        'data: [DONE]\n',
        'data: {"choices":[{"delta":{"content":"ignored"}}]}\n',
      ]),
      (t) => tokens.push(t),
    )
    expect(tokens).toEqual(['Hel', 'lo'])
    expect(res.text).toBe('Hello')
    expect(res.toolCalls).toEqual([{ name: 'cut_silences', arguments: { min_gap_sec: 0.4 } }])
  })

  it('handles a stream split mid-line', async () => {
    const res = await readStream(sse(['data: {"choices":[{"del', 'ta":{"content":"ok"}}]}\n']), () => undefined)
    expect(res.text).toBe('ok')
  })
})

describe('ollama vision', () => {
  const json = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body }) as unknown as Response

  it('detects the smallest vision model', async () => {
    const f = vi.fn(async () => json({ models: [{ name: 'qwen2.5:1.5b' }, { name: 'llava:7b' }, { name: 'moondream:latest' }] }))
    expect(await detectOllamaVision('http://localhost:11434', f)).toBe('moondream:latest')
    expect(await detectOllamaVision('http://localhost:11434', vi.fn(async () => json({ models: [{ name: 'qwen2.5:1.5b' }] })))).toBeNull()
    expect(await detectOllamaVision('javascript:alert(1)', f)).toBeNull()
    expect(await detectOllamaVision('http://localhost:11434', vi.fn(async () => Promise.reject(new Error('down'))))).toBeNull()
  })

  it('sends one image and reads the answer', async () => {
    const f = vi.fn(async (_u: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body))
      expect(body.messages[0].images).toEqual(['AAAA'])
      expect(body.stream).toBe(false)
      return json({ message: { content: '<think>hmm</think> A cat on a sofa.' } })
    })
    expect(await ollamaDescribe('http://localhost:11434/', 'moondream', 'AAAA', 'Describe', { fetchImpl: f })).toBe('A cat on a sofa.')
    await expect(ollamaDescribe('http://localhost:11434', 'm', 'A', 'p', { fetchImpl: vi.fn(async () => json({}, false)) })).rejects.toThrow(/500/)
  })

  it('maps prompts to Florence-2 tasks', () => {
    expect(taskFor('Describe this video frame in detail')).toBe('<MORE_DETAILED_CAPTION>')
    expect(taskFor('Describe this video frame in one sentence.')).toBe('<CAPTION>')
  })
})

describe('vision i18n', () => {
  it('has every key in bn and hi', () => {
    for (const k of Object.keys(visionEn) as (keyof typeof visionEn)[]) {
      expect(visionBn[k], k).toBeTruthy()
      expect(visionHi[k], k).toBeTruthy()
    }
  })
})
