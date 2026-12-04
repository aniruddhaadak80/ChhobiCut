import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

/**
 * Integration of the 0.3.0 features in one export: AI auto-zoom + face-tracking reframe, overlays
 * (stickers, title card, progress bar) and text-edit line splits must all reach composeFrame together,
 * and the export worker must render the same frames as the main thread.
 */
test.setTimeout(420_000)

interface Out {
  b64: string
  worker: boolean
  pages: number
  basePages: number
  hasFx: boolean
  hasOverlays: boolean
}

async function openSample(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })
  return errors
}

async function runExport(page: Page, worker: boolean, combined: boolean): Promise<Out> {
  return page.evaluate(
    async ({ worker, combined }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const load = (u: string): Promise<any> => import(/* @vite-ignore */ u)
      const [store, media, exp] = await Promise.all([load('/src/state/store.ts'), load('/src/state/media.ts'), load('/src/export/index.ts')])
      const p = store.getProject()
      const meta = { ...p.meta }
      for (const w of p.words.slice(0, 12)) meta[w.id] = { ...meta[w.id], emphasis: true }
      // Text edit: start a new caption line at words 2 and 5.
      const words = p.words.map((w: { brk?: string }, i: number) => (combined && (i === 2 || i === 5) ? { ...w, brk: 'split' } : w))
      const fx = combined
        ? {
            zoom: { enabled: true, intensity: 1 },
            sfx: { enabled: false, volume: 0.6 },
            faceTrack: true,
            track: { points: [{ t: 0, x: 0.1, y: 0.5 }, { t: 1.5, x: 0.1, y: 0.5 }, { t: 2.5, x: 0.9, y: 0.5 }, { t: 30, x: 0.9, y: 0.5 }], coverage: 1, fps: 3 },
          }
        : undefined
      const overlays = combined
        ? {
            stickers: [{ id: 's1', content: '🔥', x: 0.3, y: 0.3, size: 0.14, start: 0, end: 2, animation: 'bounce' }],
            progress: { enabled: true, position: 'bottom', color: '#FACC15', track: 'rgba(255,255,255,0.25)', thickness: 0.01 },
            title: { enabled: true, text: 'Integration', look: 'pill', y: 0.16, color: '#111111', background: '#FACC15', duration: 0 },
          }
        : undefined
      const project = {
        ...p,
        words,
        meta,
        fx,
        overlays,
        reframe: { aspect: '9:16', fit: 'fill', x: 0.5, y: 0.5, zoom: 1 },
        autoCuts: [{ start: 3, end: p.media.duration }],
      }
      const o = { ...exp.DEFAULT_EXPORT, resolution: 720, fps: 30, quality: 0.9, worker }
      const plan = exp.buildPlan(project, o)
      const basePlan = exp.buildPlan({ ...project, words: p.words }, o)
      const r = await exp.exportVideo(project, media.getMedia().blob, o, () => undefined)
      const bytes = new Uint8Array(await r.blob.arrayBuffer())
      let bin = ''
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      return {
        b64: btoa(bin),
        worker: r.worker,
        pages: plan.pages.length,
        basePages: basePlan.pages.length,
        hasFx: !!plan.fx && (plan.fx.zooms?.length ?? 0) > 0,
        hasOverlays: !!plan.overlays,
      }
    },
    { worker, combined },
  )
}

function save(out: Out, name: string): string {
  const path = test.info().outputPath(`${name}.mp4`)
  writeFileSync(path, Buffer.from(out.b64, 'base64'))
  return path
}

function gray(path: string, t: number): Buffer {
  return execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', path, '-frames:v', '1', '-vf', 'scale=180:320,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 24 })
}

function meanDiff(a: Buffer, b: Buffer): number {
  let s = 0
  for (let i = 0; i < Math.min(a.length, b.length); i++) s += Math.abs(a[i] - b[i])
  return s / Math.min(a.length, b.length)
}

test('fx zoom + face reframe, overlays and edited caption lines export together, worker = main thread', async ({ page }) => {
  const errors = await openSample(page)
  const w = await runExport(page, true, true)
  const m = await runExport(page, false, true)
  const plain = await runExport(page, true, false)
  expect(w.worker).toBe(true)
  expect(m.worker).toBe(false)
  expect(w.hasFx).toBe(true)
  expect(w.hasOverlays).toBe(true)
  // The split edits produced extra caption pages.
  expect(w.pages).toBeGreaterThan(w.basePages)
  const pw = save(w, 'combined-worker')
  const pm = save(m, 'combined-main')
  const pp = save(plain, 'plain')
  for (const t of [0.4, 1.0, 1.6, 2.4]) expect(meanDiff(gray(pw, t), gray(pm, t))).toBeLessThan(1.5)
  // And the combined render differs from the plain one (fx, overlays and captions all changed the picture).
  expect(meanDiff(gray(pw, 1.0), gray(pp, 1.0))).toBeGreaterThan(2)
  expect(errors).toEqual([])
})
