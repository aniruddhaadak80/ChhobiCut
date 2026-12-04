import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  appendProvenanceBox,
  buildManifest,
  DIGITAL_SOURCE,
  embedProvenance,
  findProvenanceBox,
  PROVENANCE_SCHEMA,
  readProvenance,
  sha256Hex,
  validateManifest,
  type AiToolUse,
} from '../provenance'
import { aiToolsFor, usesAi, whisperUse } from '../project-tools'
import { createProject } from '../../state/project'
import { badgeLayout } from '../badge'

/** The published schema (docs/schemas/provenance-v1.schema.json), mirrored in zod. */
const Tool = z.object({
  tool: z.string(),
  task: z.string(),
  model: z.string().optional(),
  kind: z.enum(['ai-model', 'algorithmic']),
  runtime: z.enum(['local', 'local-webgpu', 'local-wasm', 'cloud']),
  generative: z.boolean().optional(),
  at: z.number().optional(),
})
const Manifest = z.object({
  schema: z.literal(PROVENANCE_SCHEMA),
  claim_generator: z.string().regex(/^ChhobiCut\/\d+\.\d+\.\d+/),
  claim_generator_info: z.array(z.object({ name: z.string(), version: z.string() })).min(1),
  title: z.string(),
  format: z.string(),
  instance_id: z.string().startsWith('xmp:iid:'),
  created: z.iso.datetime(),
  ingredients: z.array(z.object({ title: z.string(), format: z.string().optional(), relationship: z.enum(['parentOf', 'componentOf']) })),
  assertions: z.array(z.object({ label: z.string(), data: z.record(z.string(), z.unknown()) })).refine((a) => a.some((x) => x.label === 'c2pa.actions.v2')),
  digital_source_type: z.enum(Object.values(DIGITAL_SOURCE) as [string, ...string[]]),
  ai: z.object({ used: z.boolean(), generative: z.boolean(), tools: z.array(Tool) }),
  hash: z.object({ alg: z.literal('sha256'), value: z.string().regex(/^[0-9a-f]{64}$/), scope: z.enum(['file', 'file-before-provenance-box']) }).optional(),
  signature: z.object({ status: z.literal('unsigned'), note: z.string() }),
})

const tools: AiToolUse[] = [whisperUse('base', 'webgpu'), { tool: 'silence-detector', task: 'cuts', kind: 'algorithmic', runtime: 'local' }]

/** Smallest plausible MP4: ftyp + mdat. */
function fakeMp4(): Uint8Array {
  const box = (type: string, body: number[]) => {
    const size = 8 + body.length
    return [size >>> 24, (size >>> 16) & 255, (size >>> 8) & 255, size & 255, ...[...type].map((c) => c.charCodeAt(0)), ...body]
  }
  return new Uint8Array([...box('ftyp', [...'isom'].map((c) => c.charCodeAt(0)).concat([0, 0, 2, 0])), ...box('mdat', [1, 2, 3, 4, 5, 6, 7, 8])])
}

describe('provenance manifest', () => {
  it('matches the schema and the published JSON Schema', () => {
    const m = buildManifest({ title: 'talk.mp4', format: 'video/mp4', source: { title: 'raw.mov' }, tools, generatorVersion: '0.1.0', hash: 'a'.repeat(64) })
    expect(Manifest.parse(m)).toBeTruthy()
    expect(validateManifest(m)).toEqual([])
    expect(m.digital_source_type).toBe(DIGITAL_SOURCE.algorithmicallyEnhanced)
    expect(m.ai.used).toBe(true)
    const actions = (m.assertions[0].data.actions as { action: string; softwareAgent?: { name: string } }[]).map((a) => a.action)
    expect(actions[0]).toBe('c2pa.opened')
    expect(actions.at(-1)).toBe('c2pa.published')
    expect(m.assertions[0].data.actions).toContainEqual(expect.objectContaining({ softwareAgent: { name: 'onnx-community/whisper-base_timestamped' } }))
    const schema = JSON.parse(readFileSync(resolve(process.cwd(), 'docs/schemas/provenance-v1.schema.json'), 'utf8'))
    expect(schema.required.sort()).toEqual(Object.keys(Manifest.shape).filter((k) => !(Manifest.shape as Record<string, z.ZodType>)[k].safeParse(undefined).success).sort())
  })
  it('marks generative tools as composite synthetic media and rule-only edits as capture', () => {
    expect(buildManifest({ title: 'a', format: 'video/mp4', tools: [{ tool: 'voice', task: 'voice clone', kind: 'ai-model', runtime: 'local', generative: true }], generatorVersion: '1.0.0' }).digital_source_type).toBe(
      DIGITAL_SOURCE.compositeWithTrainedAlgorithmicMedia,
    )
    const plain = buildManifest({ title: 'a', format: 'video/mp4', tools: [tools[1]], generatorVersion: '1.0.0' })
    expect(plain.digital_source_type).toBe(DIGITAL_SOURCE.digitalCapture)
    expect(plain.ai.used).toBe(false)
  })
  it('reports structural problems', () => {
    expect(validateManifest(null)).toEqual(['not an object'])
    expect(validateManifest({ schema: 'x' })).toContain('schema')
  })
})

describe('MP4 provenance box', () => {
  it('embeds, finds and verifies; detects tampering', async () => {
    const mp4 = fakeMp4()
    const { bytes, manifest, embedded } = await embedProvenance(mp4, { title: 't.mp4', format: 'video/mp4', tools, generatorVersion: '0.1.0' })
    expect(embedded).toBe(true)
    expect(bytes.byteLength).toBeGreaterThan(mp4.byteLength)
    expect(bytes.subarray(0, mp4.byteLength)).toEqual(mp4)
    expect(manifest.hash).toEqual({ alg: 'sha256', value: await sha256Hex(mp4), scope: 'file-before-provenance-box' })
    const box = findProvenanceBox(bytes)
    expect(box?.offset).toBe(mp4.byteLength)
    const check = await readProvenance(bytes)
    expect(check).toMatchObject({ found: true, intact: true, problems: [] })
    expect(check.manifest?.ai.tools).toHaveLength(2)
    // The sidecar verifies against the same file.
    expect((await readProvenance(bytes, JSON.stringify(manifest))).intact).toBe(true)
    const tampered = bytes.slice()
    tampered[20] ^= 0xff
    const bad = await readProvenance(tampered)
    expect(bad.intact).toBe(false)
    expect(bad.problems).toContain('file changed after export (hash mismatch)')
  })
  it('leaves non-MP4 output untouched (sidecar only)', async () => {
    const gif = new TextEncoder().encode('GIF89a....')
    const { bytes, embedded, manifest } = await embedProvenance(gif, { title: 'a.gif', format: 'image/gif', tools: [], generatorVersion: '0.1.0' })
    expect(embedded).toBe(false)
    expect(bytes).toBe(gif)
    expect(manifest.hash?.scope).toBe('file')
    expect((await readProvenance(gif)).found).toBe(false)
  })
  it('skips foreign uuid boxes', () => {
    const mp4 = fakeMp4()
    const foreign = appendProvenanceBox(mp4, '{}')
    foreign[mp4.byteLength + 8] ^= 1 // different usertype
    expect(findProvenanceBox(foreign)).toBeNull()
  })
})

describe('AI tools of a project', () => {
  it('combines the ledger with what the project state implies', () => {
    const p = createProject({ name: 'a.mp4', type: 'video/mp4', size: 1, width: 1920, height: 1080, duration: 10 })
    expect(aiToolsFor(p)).toEqual([])
    expect(usesAi(p)).toBe(false)
    const withWords = { ...p, words: [{ id: 'a', text: 'hi', start: 0, end: 1 }], autoCuts: [{ start: 2, end: 3 }], aiLog: [whisperUse('tiny', 'wasm')] }
    const list = aiToolsFor(withWords)
    expect(list.map((t) => t.tool)).toEqual(['whisper', 'silence-detector'])
    expect(list[0]).toMatchObject({ model: 'onnx-community/whisper-tiny_timestamped', runtime: 'local-wasm' })
    expect(usesAi(withWords)).toBe(true)
    const noLedger = aiToolsFor({ ...withWords, aiLog: undefined, subtitles: [{ start: 0, end: 1, text: 'হাই' }] })
    expect(noLedger.map((t) => t.tool)).toEqual(['speech-recognition', 'translation', 'silence-detector'])
  })
})

describe('AI badge', () => {
  it('sits inside the frame, below the top platform strip', () => {
    for (const [w, h] of [
      [1080, 1920],
      [1920, 1080],
      [480, 480],
    ]) {
      const l = badgeLayout(w, h, 'AI-edited')
      expect(l.x).toBeGreaterThan(0)
      expect(l.x + l.w).toBeLessThan(w)
      expect(l.y).toBeGreaterThanOrEqual(h * 0.08)
      expect(l.y + l.h).toBeLessThan(h)
      const r = badgeLayout(w, h, 'AI-edited', 'bottom-right')
      expect(r.x + r.w).toBeLessThan(w)
    }
  })
})
