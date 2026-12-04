import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

/**
 * AI motion + sound in the real export path (src/export driven on the dev server): auto-zoom and the
 * face-tracking crop must render in the export worker, and auto SFX must be in the encoded audio.
 */
test.setTimeout(300_000)

interface Out {
  b64: string
  worker: boolean
  zoomAt: number | null
}

async function openSample(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })
  return errors
}

/** Export the sample with `patch` merged into the project; `cuts` replaces autoCuts. */
async function runExport(page: Page, patch: Record<string, unknown>, cuts: { start: number; end: number }[], emphasise = false): Promise<Out> {
  return page.evaluate(
    async ({ patch, cuts, emphasise }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const load = (u: string): Promise<any> => import(/* @vite-ignore */ u)
      const [store, media, exp] = await Promise.all([load('/src/state/store.ts'), load('/src/state/media.ts'), load('/src/export/index.ts')])
      const p = store.getProject()
      const meta = { ...p.meta }
      if (emphasise) for (const w of p.words.slice(0, 12)) meta[w.id] = { ...meta[w.id], emphasis: true }
      const project = { ...p, ...patch, meta, autoCuts: cuts }
      const plan = exp.buildPlan(project, { ...exp.DEFAULT_EXPORT, resolution: 720 })
      const z = plan.fx?.zooms?.[0]
      const r = await exp.exportVideo(project, media.getMedia().blob, { ...exp.DEFAULT_EXPORT, resolution: 720 }, () => undefined)
      const bytes = new Uint8Array(await r.blob.arrayBuffer())
      let bin = ''
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      return { b64: btoa(bin), worker: r.worker, zoomAt: z ? z.start + z.attack + 0.1 : null }
    },
    { patch, cuts, emphasise },
  )
}

function save(out: Out, name: string): string {
  const path = test.info().outputPath(`${name}.mp4`)
  writeFileSync(path, Buffer.from(out.b64, 'base64'))
  return path
}

function gray(path: string, t: number): Buffer {
  return execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', path, '-frames:v', '1', '-vf', 'scale=90:160,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 24 })
}

function meanDiff(a: Buffer, b: Buffer): number {
  let s = 0
  for (let i = 0; i < Math.min(a.length, b.length); i++) s += Math.abs(a[i] - b[i])
  return s / Math.min(a.length, b.length)
}

/** RMS of mono f32 audio in [from, to) seconds. */
function rms(path: string, from: number, to: number): number {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 26 })
  const f = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4)
  let s = 0
  let n = 0
  for (let i = Math.floor(from * 48000); i < Math.min(f.length, to * 48000); i++, n++) s += f[i] * f[i]
  return Math.sqrt(s / Math.max(1, n))
}

const FX_OFF = { fx: { zoom: { enabled: false, intensity: 0.5 }, sfx: { enabled: false, volume: 0.6 }, faceTrack: false, track: null } }

test('auto-zoom and face tracking render in the export worker', async ({ page }) => {
  const errors = await openSample(page)
  const keep = [{ start: 4, end: 11 }]
  const base = await runExport(page, FX_OFF, keep, true)
  const zoom = await runExport(page, { fx: { ...FX_OFF.fx, zoom: { enabled: true, intensity: 1 } } }, keep, true)
  expect(zoom.worker).toBe(true)
  expect(zoom.zoomAt).not.toBeNull()
  const a = save(base, 'fx-off')
  const b = save(zoom, 'fx-zoom')
  const t = Math.min(3.5, zoom.zoomAt!)
  expect(meanDiff(gray(a, t), gray(b, t))).toBeGreaterThan(1.5)

  // A face path from the far left to the far right: the 9:16 crop must pan with it.
  const track = { points: [{ t: 0, x: 0.05, y: 0.5 }, { t: 2, x: 0.05, y: 0.5 }, { t: 3, x: 0.95, y: 0.5 }, { t: 11, x: 0.95, y: 0.5 }], coverage: 1, fps: 3 }
  const tracked = await runExport(page, { reframe: { aspect: '9:16', fit: 'fill', x: 0.5, y: 0.5, zoom: 1 }, fx: { ...FX_OFF.fx, faceTrack: true, track } }, [{ start: 0, end: 5 }])
  const centred = await runExport(page, { reframe: { aspect: '9:16', fit: 'fill', x: 0.5, y: 0.5, zoom: 1 }, ...FX_OFF }, [{ start: 0, end: 5 }])
  expect(tracked.worker).toBe(true)
  const tp = save(tracked, 'fx-track')
  const cp = save(centred, 'fx-centred')
  const early = meanDiff(gray(tp, 1), gray(cp, 1))
  const late = meanDiff(gray(tp, 4), gray(cp, 4))
  expect(early).toBeGreaterThan(1)
  expect(late).toBeGreaterThan(1)
  // Left crop at 1 s and right crop at 4 s differ from each other too.
  expect(meanDiff(gray(tp, 1), gray(tp, 4))).toBeGreaterThan(meanDiff(gray(cp, 1), gray(cp, 4)) * 0.5)
  expect(errors).toEqual([])
})

test('auto SFX are mixed into the exported audio at the cut', async ({ page }) => {
  const errors = await openSample(page)
  // One 2 s cut: a whoosh peaks at edited 2.5 s.
  const cuts = [{ start: 2.5, end: 4.5 }]
  const off = await runExport(page, FX_OFF, cuts)
  const on = await runExport(page, { fx: { ...FX_OFF.fx, sfx: { enabled: true, volume: 1 } } }, cuts)
  const a = save(off, 'sfx-off')
  const b = save(on, 'sfx-on')
  const near = (p: string) => rms(p, 2.2, 2.6)
  const far = (p: string) => rms(p, 5.5, 6.5)
  expect(near(b)).toBeGreaterThan(near(a) * 1.15 + 0.005)
  // Away from any event the audio is unchanged.
  expect(Math.abs(far(b) - far(a))).toBeLessThan(0.01)
  expect(errors).toEqual([])
})
