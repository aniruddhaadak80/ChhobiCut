import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { serializeFootage } from '../../../src/footage/serialize'
import { fakeEmbed, library } from '../../../src/footage/__tests__/fake-model'
import { footageContextFor, readFootageIndex, sampleTimes, searchIndex, type FootageModels } from '../src/footage'

const fake: FootageModels = { model: 'fake-clip', images: async (f) => f.map(() => fakeEmbed('frame')), texts: async (t) => t.map(fakeEmbed) }

describe('footage (CLI / MCP)', () => {
  it('samples frames evenly with a cap', () => {
    expect(sampleTimes(10, 2, 60)).toEqual([0.5, 2.5, 4.5, 6.5, 8.5])
    expect(sampleTimes(1000, 2, 20)).toHaveLength(20)
    expect(sampleTimes(0, 2, 20)).toEqual([0])
  })

  it('reads an index file and searches it with the (mocked) model', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cc-footage-'))
    const path = join(dir, 'lib.footage.json')
    await writeFile(path, serializeFootage(library()))
    const index = await readFootageIndex(path)
    const hits = await searchIndex(index, 'cat sleeping sofa', 3, fake)
    expect(hits[0]).toMatchObject({ mediaId: 'med_cat', t: 6, via: 'vector' })
    const ctx = await footageContextFor(index, ['a', 'a', ' b '], fake)
    expect([...ctx.vectors!.keys()]).toEqual(['a', 'b'])
    await expect(footageContextFor(index, ['x'], { ...fake, model: 'other' })).rejects.toThrow(/same model/)
    const kw = await searchIndex(index, 'hook', 3, null)
    expect(kw[0].via).toBe('keyword')
  })
})
