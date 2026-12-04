import { expect, test, type Page } from '@playwright/test'
import { readFileSync, statSync } from 'node:fs'
import { skipTour } from './helpers'

/** Sum of absolute RGB differences between two snapshots of the preview canvas. */
async function previewPixels(page: Page): Promise<number[]> {
  return page.getByTestId('preview-canvas').evaluate((c: HTMLCanvasElement) => {
    const ctx = c.getContext('2d')!
    const d = ctx.getImageData(0, 0, c.width, c.height).data
    const out: number[] = []
    for (let i = 0; i < d.length; i += 16) out.push(d[i] + d[i + 1] + d[i + 2])
    return out
  })
}

// The first-run tour is covered in qa.spec.ts; keep it out of the way here.
test.beforeEach(({ page }) => skipTour(page))

test('landing renders with drop zone and live style previews', async ({ page }) => {
  await page.goto('./')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('The AI video editor')
  await expect(page.getByTestId('dropzone')).toBeVisible()
  await expect(page.locator('canvas').first()).toBeVisible()
})

test('drop a video, import captions, render on canvas, export MP4 + SRT', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('./')

  await page.getByTestId('file-input').setInputFiles('e2e/fixtures/tiny.mp4')
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await expect(page.getByTestId('transcribe-cta')).toBeVisible()

  // Park the playhead at 1 s (ArrowRight) and snapshot the frame without captions.
  await page.locator('body').click({ position: { x: 700, y: 5 } })
  await page.keyboard.press('ArrowRight')
  await page.waitForTimeout(600)
  const before = await previewPixels(page)

  await page.getByTestId('import-captions').setInputFiles('e2e/fixtures/tiny.srt')
  await expect(page.getByTestId('transcript')).toContainText('ChhobiCut')
  await page.waitForTimeout(600)
  const after = await previewPixels(page)

  // The caption renderer must have changed a meaningful share of the frame.
  let changed = 0
  for (let i = 0; i < before.length; i++) if (Math.abs(before[i] - after[i]) > 60) changed++
  expect(changed / before.length).toBeGreaterThan(0.004)

  // Switch style and aspect to exercise the renderer paths.
  await page.getByTestId('style-highlight').click()
  await page.getByTestId('panel-format').click()
  await page.getByTestId('aspect-1:1').click()

  // Export subtitles.
  await page.getByTestId('open-export').click()
  const srtDl = page.waitForEvent('download')
  await page.getByTestId('export-srt').click()
  const srt = await srtDl
  const srtPath = test.info().outputPath('out.srt')
  await srt.saveAs(srtPath)
  expect(readFileSync(srtPath, 'utf8')).toContain('Hello')

  // Export MP4 (WebCodecs in Chromium).
  await page.getByRole('radio', { name: '720p' }).click()
  await page.getByTestId('export-start').click()
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 90_000 })
  // Success is announced with a toast (and confetti, unless reduced motion).
  await expect(page.getByTestId('toast').filter({ hasText: 'Export ready' })).toBeVisible()
  const mp4Dl = page.waitForEvent('download')
  await page.getByTestId('download-mp4').click()
  const mp4 = await mp4Dl
  const mp4Path = test.info().outputPath('out.mp4')
  await mp4.saveAs(mp4Path)
  const bytes = readFileSync(mp4Path)
  expect(statSync(mp4Path).size).toBeGreaterThan(10_000)
  expect(bytes.subarray(4, 8).toString('ascii')).toBe('ftyp')

  expect(errors).toEqual([])
})
