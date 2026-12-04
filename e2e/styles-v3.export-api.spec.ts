import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Caption styles v3 through the real export pipeline (dev server, like export-api.spec.ts): every new
 * renderer feature must come out of the OffscreenCanvas worker pixel-identical to the main thread.
 */
test.setTimeout(420_000)

interface Out {
  b64: string
  extension: string
  worker: boolean
}

async function openSample(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })
  return errors
}

async function runExport(page: Page, worker: boolean, extra: Record<string, unknown>, keep = 3): Promise<Out> {
  return page.evaluate(
    async ({ worker, extra, keep }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const load = (u: string): Promise<any> => import(/* @vite-ignore */ u)
      const [store, media, exp] = await Promise.all([load('/src/state/store.ts'), load('/src/state/media.ts'), load('/src/export/index.ts')])
      const p = store.getProject()
      const dur: number = p.media.duration
      const project = { ...p, ...extra, brand: { ...p.brand, ...(extra.brand as object) }, autoCuts: keep < dur ? [{ start: keep, end: dur }] : [] }
      const o = { ...exp.DEFAULT_EXPORT, resolution: 720, fps: 30, quality: 0.9, worker }
      const r = await exp.exportVideo(project, media.getMedia().blob, o, () => undefined)
      const bytes = new Uint8Array(await r.blob.arrayBuffer())
      let bin = ''
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      return { b64: btoa(bin), extension: r.extension, worker: r.worker }
    },
    { worker, extra, keep },
  )
}

function save(out: Out, name: string): string {
  const path = test.info().outputPath(`${name}.${out.extension}`)
  writeFileSync(path, Buffer.from(out.b64, 'base64'))
  return path
}

function grabGray(path: string, t: number): Buffer {
  return execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', path, '-frames:v', '1', '-vf', 'format=gray', '-f', 'rawvideo', '-'], {
    maxBuffer: 64 * 1024 * 1024,
  })
}

/** Mean absolute grey difference between two files at a few timestamps (mid-animation included). */
function drift(a: string, b: string, times = [0.35, 0.7, 1.15, 1.6, 2.5]): number[] {
  return times.map((t) => {
    const x = grabGray(a, t)
    const y = grabGray(b, t)
    expect(x.length).toBe(y.length)
    let d = 0
    for (let i = 0; i < x.length; i++) d += Math.abs(x[i] - y[i])
    return d / x.length
  })
}

/** How much a render differs from a plain (no captions) one: proves the feature actually drew something. */
function coverage(a: string, plain: string, t: number): number {
  const x = grabGray(a, t)
  const y = grabGray(plain, t)
  let n = 0
  for (let i = 0; i < x.length; i++) if (Math.abs(x[i] - y[i]) > 40) n++
  return n / x.length
}

// One style per new renderer feature (3D extrusion, gradients + glow + flip, blur, typewriter + plate,
// karaoke fill, highlighter + line boxes, lower-third bar, handwriting font, stamp, wave, shake).
// PW_STYLES=a,b re-runs the worker/main check for specific presets only.
const STYLES = process.env.PW_STYLES ? process.env.PW_STYLES.split(',') : ['beast-3d', 'cyber', 'dreamy', 'typewriter', 'karaoke-box', 'ali-pill', 'lower-third', 'handwritten', 'stamp', 'wave', 'comic-shake']

const OVERLAYS = {
  stickers: [
    { id: 's1', content: '🔥', x: 0.3, y: 0.3, size: 0.14, start: 0, end: 2, animation: 'bounce' },
    { id: 's2', content: '🚀', x: 0.7, y: 0.35, size: 0.12, start: 0.5, end: null, animation: 'spin' },
  ],
  progress: { enabled: true, position: 'bottom', color: '#FACC15', track: 'rgba(255,255,255,0.25)', thickness: 0.01 },
  title: { enabled: true, text: '3 habits that changed my life', look: 'pill', y: 0.16, color: '#111111', background: '#FACC15', duration: 0 },
}

// One test (fresh page) per style keeps browser memory flat on small CI machines.
for (const styleId of STYLES) {
  test(`${styleId}: worker render matches the main thread`, async ({ page }) => {
    const errors = await openSample(page)
    const w = await runExport(page, true, { styleId })
    const m = await runExport(page, false, { styleId })
    expect(w.worker).toBe(true)
    expect(m.worker).toBe(false)
    const pw = save(w, `${styleId}-worker`)
    const pm = save(m, `${styleId}-main`)
    for (const d of drift(pw, pm)) expect(d).toBeLessThan(1.5)
    // The captions really drew: compare with the same clip with no words.
    const plain = save(await runExport(page, true, { words: [] }), 'plain')
    expect(coverage(pw, plain, 1.6)).toBeGreaterThan(0.002)
    expect(errors).toEqual([])
  })
}

test('stickers, title card, progress bar, per-word colour/size and horizontal position match in the worker', async ({ page }) => {
  const errors = await openSample(page)
  const meta = await page.evaluate(async () => {
    const url = '/src/state/store.ts'
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const store: any = await import(/* @vite-ignore */ url)
    const words = store.getProject().words as { id: string }[]
    return { [words[1].id]: { color: '#EF4444', scale: 1.6 }, [words[3].id]: { color: '#3B82F6' } }
  })
  const extra = { styleId: 'hormozi', overlays: OVERLAYS, meta, brand: { positionX: 0.4 } }
  const base = save(await runExport(page, true, { styleId: 'hormozi' }), 'base')
  const w = await runExport(page, true, extra)
  const m = await runExport(page, false, extra)
  expect(w.worker).toBe(true)
  const pw = save(w, 'overlays-worker')
  const pm = save(m, 'overlays-main')
  for (const d of drift(pw, pm)) expect(d).toBeLessThan(1.5)
  // The overlays changed the picture (stickers + title + progress bar).
  expect(coverage(pw, base, 1.0)).toBeGreaterThan(0.01)
  // Progress bar: bottom rows are bright yellow-ish late in the clip, on the left part only.
  const frame = grabGray(pw, 2.5)
  const W = 720
  const H = frame.length / W
  const row = H - 3
  const left = frame[row * W + 20]
  const right = frame[row * W + W - 20]
  expect(left).toBeGreaterThan(right + 40)
  expect(errors).toEqual([])
})

test('an uploaded font renders in the worker export exactly like the preview', async ({ page }) => {
  const errors = await openSample(page)
  const fontPath = join(process.cwd(), 'node_modules/@fontsource/bangers/files/bangers-latin-400-normal.woff2')
  const b64 = readFileSync(fontPath).toString('base64')
  const family = await page.evaluate(async (b64) => {
    const url = '/src/captions/custom-fonts.ts'
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fonts: any = await import(/* @vite-ignore */ url)
    const font = await fonts.addCustomFont('My Brand Font.woff2', fonts.base64ToBytes(b64))
    return font.family as string
  }, b64)
  expect(family).toBe('My Brand Font')
  const extra = { styleId: 'minimal', brand: { fontFamily: family, scale: 1.6 } }
  const w = await runExport(page, true, extra)
  const m = await runExport(page, false, extra)
  const builtin = await runExport(page, true, { styleId: 'minimal', brand: { scale: 1.6 } })
  expect(w.worker).toBe(true)
  const pw = save(w, 'customfont-worker')
  const pm = save(m, 'customfont-main')
  const pb = save(builtin, 'builtin-font')
  for (const d of drift(pw, pm)) expect(d).toBeLessThan(1.5)
  // The uploaded face really was used (it differs from the style's own font).
  expect(coverage(pw, pb, 1.6)).toBeGreaterThan(0.002)
  expect(errors).toEqual([])
})
