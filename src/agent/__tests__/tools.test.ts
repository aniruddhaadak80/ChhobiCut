import { library } from '../../footage/__tests__/fake-model'
import { describe, expect, it } from 'vitest'
import { signature, validateArgs, type ObjectSchema } from '../schema'
import { checkCall, editedDuration, getTool, openAiTools, resolveStyleId, ROLES, runCall, TOOLS, toolsForRole } from '../tools'
import { diffStats, editStats } from '../diff'
import { fixtureProject } from './fixture'

describe('schema validation', () => {
  const schema: ObjectSchema = {
    type: 'object',
    properties: {
      n: { type: 'number', description: 'n', minimum: 1, maximum: 10, default: 5 },
      b: { type: 'boolean', description: 'b' },
      e: { type: 'string', description: 'e', enum: ['x', 'y'] },
      hex: { type: 'string', description: 'hex', pattern: '^#[0-9a-f]{6}$' },
    },
    required: ['e'],
    additionalProperties: false,
  }

  it('fills defaults and coerces quoted numbers / booleans from small models', () => {
    expect(validateArgs(schema, { e: 'x' })).toEqual({ ok: true, value: { n: 5, e: 'x' } })
    expect(validateArgs(schema, { e: 'y', n: '7', b: 'yes' })).toEqual({ ok: true, value: { n: 7, b: true, e: 'y' } })
  })

  it('rejects out-of-range, wrong enum, bad pattern, unknown and missing args', () => {
    const r = validateArgs(schema, { n: 50, e: 'z', hex: 'red', extra: 1 })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors.join(' ')).toMatch(/≤ 10.*one of x, y|one of x, y/s)
    expect(validateArgs(schema, {}).ok).toBe(false)
    expect(validateArgs(schema, 'nope').ok).toBe(false)
    expect(validateArgs(schema, [1]).ok).toBe(false)
  })

  it('prints a compact signature for prompts', () => {
    expect(signature('t', schema)).toBe('t(n?: number 1–10, b?: boolean, e: "x"|"y", hex?: string)')
  })
})

describe('tool registry', () => {
  it('has unique names, a role each and a well-formed schema', () => {
    const names = TOOLS.map((t) => t.name)
    expect(new Set(names).size).toBe(names.length)
    for (const t of TOOLS) {
      expect(ROLES).toContain(t.role)
      expect(t.name).toMatch(/^[a-z_]+$/)
      expect(t.parameters.type).toBe('object')
      expect(t.description.length).toBeGreaterThan(10)
      for (const [k, p] of Object.entries(t.parameters.properties)) {
        expect(k).toMatch(/^[a-z_]+$/)
        if (p.type === 'number' && p.default !== undefined) {
          expect(p.default).toBeGreaterThanOrEqual(p.minimum ?? -Infinity)
          expect(p.default).toBeLessThanOrEqual(p.maximum ?? Infinity)
        }
        if (p.type === 'string' && p.enum && p.default !== undefined) expect(p.enum).toContain(p.default)
      }
      for (const r of t.parameters.required ?? []) expect(t.parameters.properties).toHaveProperty(r)
    }
    for (const role of ROLES) expect(toolsForRole(role).length).toBeGreaterThan(0)
  })

  it('exports OpenAI function definitions', () => {
    const defs = openAiTools()
    expect(defs).toHaveLength(TOOLS.length)
    expect(defs[0]).toMatchObject({ type: 'function', function: { name: TOOLS[0].name, parameters: { type: 'object' } } })
    expect(JSON.parse(JSON.stringify(defs))).toEqual(defs)
  })

  it('checkCall rejects unknown tools and bad args', () => {
    expect(checkCall('rm_rf', {}).ok).toBe(false)
    expect(checkCall('trim_to_length', { seconds: 2 }).ok).toBe(false)
    expect(checkCall('reframe', { aspect: '3:2' }).ok).toBe(false)
    expect(checkCall('reframe', { aspect: '9:16' })).toEqual({ ok: true, call: { tool: 'reframe', args: { aspect: '9:16', fit: 'fill', face_track: false } } })
  })
})

describe('tools on a project', () => {
  const base = fixtureProject()

  it('every tool runs on a copy and never mutates the input', () => {
    const snapshot = JSON.stringify(base)
    for (const t of TOOLS) {
      const required = Object.fromEntries((t.parameters.required ?? []).map((k) => [k, k === 'start_sec' ? 1 : k === 'end_sec' ? 3 : k === 'seconds' ? 20 : k === 'style' ? 'neon' : k === 'aspect' ? '9:16' : k === 'query' ? 'cat sofa' : 'top']))
      const res = runCall(base, { tool: t.name, args: required }, { footage: { index: library() } })
      expect(res.project, t.name).toBeTruthy()
      expect(res.note.length, t.name).toBeGreaterThan(0)
    }
    expect(JSON.stringify(base)).toBe(snapshot)
  })

  it('cuts silences and fillers: shorter, more cuts', () => {
    const before = editedDuration(base)
    const s = runCall(base, { tool: 'cut_silences', args: {} }).project
    expect(editedDuration(s)).toBeLessThan(before - 5)
    const f = runCall(s, { tool: 'remove_fillers', args: {} }).project
    expect(editedDuration(f)).toBeLessThan(editedDuration(s))
    expect(f.cutSettings).toMatchObject({ silences: true, fillers: true })
  })

  it('removes the abandoned take', () => {
    const r = runCall(base, { tool: 'remove_bad_takes', args: {} }).project
    expect(r.words.filter((w) => w.cut).map((w) => w.text).join(' ')).toBe('So today I want to')
  })

  it('trims to about the requested length', () => {
    const r = runCall(base, { tool: 'trim_to_length', args: { seconds: 20 } }).project
    expect(editedDuration(r)).toBeLessThanOrEqual(21)
    expect(editedDuration(r)).toBeGreaterThan(8)
  })

  it('sets style, reframe, music, zoom and colours', () => {
    let p = runCall(base, { tool: 'set_caption_style', args: { style: 'neon' } }).project
    expect(p.styleId).toBe(resolveStyleId('neon'))
    p = runCall(p, { tool: 'reframe', args: { aspect: '9:16' } }).project
    expect(p.reframe.aspect).toBe('9:16')
    p = runCall(p, { tool: 'add_music', args: { bed: 'upbeat' } }).project
    expect(p.audio?.music).toMatchObject({ enabled: true, source: { kind: 'bed', id: 'upbeat' }, duck: true })
    p = runCall(p, { tool: 'auto_zoom', args: {} }).project
    expect(p.fx?.zoom.enabled).toBe(true)
    p = runCall(p, { tool: 'caption_colors', args: { text_color: '#FFE600' } }).project
    expect(p.brand.textColor).toBe('#FFE600')
    const changes = diffStats(editStats(base), editStats(p)).map((c) => c.key)
    expect(changes).toEqual(expect.arrayContaining(['style', 'aspect', 'music', 'zoom', 'colors']))
  })

  it('throws a readable error without a transcript', () => {
    expect(() => runCall({ ...base, words: [] }, { tool: 'cut_silences', args: {} })).toThrow(/transcript/)
    expect(() => runCall(base, { tool: 'set_caption_style', args: { style: 'zzzz-nothing' } })).toThrow(/No caption style/)
  })

  it('declares the fields it touches', () => {
    for (const t of TOOLS) {
      const res = runCall(base, { tool: t.name, args: Object.fromEntries((t.parameters.required ?? []).map((k) => [k, k === 'start_sec' ? 1 : k === 'end_sec' ? 3 : k === 'seconds' ? 20 : k === 'style' ? 'karaoke' : k === 'aspect' ? '1:1' : k === 'query' ? 'cat sofa' : 'middle'])) }, { footage: { index: library() } })
      for (const key of Object.keys(res.project) as (keyof typeof res.project)[]) {
        if (key === 'updatedAt') continue
        if (JSON.stringify(res.project[key]) !== JSON.stringify(base[key])) expect(getTool(t.name)!.touches, `${t.name} changed ${key}`).toContain(key)
      }
    }
  })
})
