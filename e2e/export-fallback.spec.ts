import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'

/**
 * Forces the ffmpeg.wasm fallback (as in browsers without WebCodecs encoders) on the production
 * build and checks that it works with the self-hosted single-thread core: no CDN requests and no
 * cross-origin isolation needed.
 */
test.setTimeout(300_000)

test('ffmpeg.wasm fallback exports an MP4 using only same-origin assets', async ({ page, baseURL }) => {
  await page.addInitScript(() => {
    // What Firefox < 130 / Safari < 16.4 look like to the exporter.
    for (const k of ['VideoEncoder', 'AudioEncoder']) delete (window as unknown as Record<string, unknown>)[k]
  })
  const origin = new URL(baseURL!).origin
  const foreign: string[] = []
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (/^https?:$/.test(u.protocol) && u.origin !== origin) foreign.push(r.url())
  })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))

  await page.goto('./')
  expect(await page.evaluate(() => typeof (window as unknown as { VideoEncoder?: unknown }).VideoEncoder)).toBe('undefined')
  expect(await page.evaluate(() => self.crossOriginIsolated)).toBe(false)

  await page.getByTestId('file-input').setInputFiles('e2e/fixtures/tiny.mp4')
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await page.getByTestId('import-captions').setInputFiles('e2e/fixtures/tiny.srt')
  await expect(page.getByTestId('transcript')).toContainText('ChhobiCut')
  await page.getByTestId('panel-format').click()
  await page.getByTestId('aspect-1:1').click()

  await page.getByTestId('open-export').click()
  await page.getByRole('radio', { name: '720p' }).click()
  const core = page.waitForResponse((r) => /ffmpeg-core.*\.wasm$/.test(r.url()))
  await page.getByTestId('export-start').click()
  const wasm = await core
  expect(new URL(wasm.url()).origin).toBe(origin)
  expect(wasm.status()).toBe(200)

  const done = page.getByTestId('export-done')
  await expect(done).toBeVisible({ timeout: 280_000 })
  await expect(done).toContainText('ffmpeg.wasm')

  const dl = page.waitForEvent('download')
  await page.getByTestId('download-mp4').click()
  const path = test.info().outputPath('fallback.mp4')
  await (await dl).saveAs(path)
  const bytes = readFileSync(path)
  expect(bytes.subarray(4, 8).toString('ascii')).toBe('ftyp')
  expect(bytes.length).toBeGreaterThan(10_000)

  expect(foreign).toEqual([])
  expect(errors).toEqual([])
})
