import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

/**
 * Apply a style pack and export: the grade, cut transitions, look and motion graphics must reach
 * the exported MP4, and the export worker must render the same frames as the main thread.
 */
test.setTimeout(420_000)

interface Out {
  b64: string
  worker: boolean
  items: number
  hasGrade: boolean
}

async function openSample(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })
  return errors
}

async function runExport(page: Page, worker: boolean, packId: string | null): Promise<Out> {
  return page.evaluate(
    async ({ worker, packId }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const load = (u: string): Promise<any> => import(/* @vite-ignore */ u)
      const [store, media, exp, actions] = await Promise.all([load('/src/state/store.ts'), load('/src/state/media.ts'), load('/src/export/index.ts'), load('/src/motion/actions.ts')])
      const p0 = store.getProject()
      // Cut in the middle so there is a join for the transition, keep 4 s.
      const base = { ...p0, autoCuts: [{ start: 1.5, end: 2.0 }, { start: 4.5, end: p0.media.duration }], audio: undefined }
      const project = packId ? actions.withPack(base, packId) : base
      const o = { ...exp.DEFAULT_EXPORT, resolution: 720, fps: 30, quality: 0.9, worker }
      const plan = exp.buildPlan(project, o)
      const r = await exp.exportVideo(project, media.getMedia().blob, o, () => undefined)
      const bytes = new Uint8Array(await r.blob.arrayBuffer())
      let bin = ''
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      return { b64: btoa(bin), worker: r.worker, items: plan.motion?.items.length ?? 0, hasGrade: !!plan.motion?.grade }
    },
    { worker, packId },
  )
}

function save(out: Out, name: string): string {
  const path = test.info().outputPath(`${name}.mp4`)
  writeFileSync(path, Buffer.from(out.b64, 'base64'))
  return path
}

function rgb(path: string, t: number): Buffer {
  return execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', path, '-frames:v', '1', '-vf', 'scale=90:160', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 24 })
}

function meanDiff(a: Buffer, b: Buffer): number {
  let s = 0
  for (let i = 0; i < Math.min(a.length, b.length); i++) s += Math.abs(a[i] - b[i])
  return s / Math.min(a.length, b.length)
}

/** Mean |r-g| + |g-b| per pixel: ~0 for a monochrome picture. */
function chromaOf(a: Buffer): number {
  let s = 0
  for (let i = 0; i < a.length; i += 3) s += Math.abs(a[i] - a[i + 1]) + Math.abs(a[i + 1] - a[i + 2])
  return s / (a.length / 3)
}

test('a style pack exports with grade, transitions and graphics; worker = main thread', async ({ page }) => {
  const errors = await openSample(page)
  const w = await runExport(page, true, 'kinetic-doc')
  const m = await runExport(page, false, 'kinetic-doc')
  const plain = await runExport(page, true, null)
  expect(w.worker).toBe(true)
  expect(m.worker).toBe(false)
  expect(w.items).toBeGreaterThan(0)
  expect(w.hasGrade).toBe(true)
  const pw = save(w, 'pack-worker')
  const pm = save(m, 'pack-main')
  const pp = save(plain, 'plain')
  // Worker and main thread agree (GPU vs CPU grade may differ by a level or two).
  for (const t of [0.4, 1.0, 2.2, 3.4]) expect(meanDiff(rgb(pw, t), rgb(pm, t))).toBeLessThan(3)
  // Kinetic Doc grades to black and white: the plain export has colour, the pack export almost none.
  expect(chromaOf(rgb(pp, 2.2))).toBeGreaterThan(chromaOf(rgb(pw, 2.2)) + 4)
  // And the pack changed the picture (graphics + grade + look).
  expect(meanDiff(rgb(pw, 1.0), rgb(pp, 1.0))).toBeGreaterThan(4)
  expect(errors).toEqual([])
})
