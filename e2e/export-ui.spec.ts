import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { skipTour } from './helpers'

test.setTimeout(180_000)
test.beforeEach(({ page }) => skipTour(page))

async function openEditor(page: Page) {
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles('e2e/fixtures/tiny.mp4')
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await page.getByTestId('import-captions').setInputFiles('e2e/fixtures/tiny.srt')
  await expect(page.getByTestId('transcript')).toContainText('ChhobiCut')
}

test('export dialog: platform presets set size and fps; GIF export downloads a .gif', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await openEditor(page)
  await page.getByTestId('open-export').click()

  const start = page.getByTestId('export-start')
  await page.getByTestId('export-preset-social-60').click()
  await expect(page.getByTestId('export-preset-social-60')).toHaveAttribute('aria-checked', 'true')
  await expect(start).toContainText('1080×1920')
  await expect(page.getByRole('radio', { name: '60', exact: true })).toHaveAttribute('aria-checked', 'true')
  await page.getByTestId('export-preset-square').click()
  await expect(start).toContainText('1080×1080')
  await page.getByTestId('export-preset-landscape').click()
  await expect(start).toContainText('1920×1080')
  // Changing a setting by hand turns the preset into a custom export.
  await page.getByRole('radio', { name: '720p' }).click()
  await expect(page.getByTestId('export-preset-landscape')).toHaveAttribute('aria-checked', 'false')
  await expect(start).toContainText('1280×720')

  await page.getByTestId('export-preset-social-30').click()
  await page.getByRole('radio', { name: 'GIF', exact: true }).click()
  await expect(start).toContainText('Export GIF')
  await expect(page.getByRole('radiogroup', { name: 'Resolution' })).toHaveCount(0)
  await expect(page.getByRole('slider', { name: 'Quality' })).toBeVisible()
  await page.getByRole('slider', { name: 'Quality' }).fill('0')
  await expect(start).toContainText('360×640')

  await start.click()
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 120_000 })
  await expect(page.getByTestId('export-done').locator('img')).toBeVisible()
  const dl = page.waitForEvent('download')
  await page.getByTestId('download-mp4').click()
  const file = await dl
  expect(file.suggestedFilename()).toMatch(/\.gif$/)
  const path = test.info().outputPath('out.gif')
  await file.saveAs(path)
  expect(readFileSync(path).subarray(0, 6).toString('ascii')).toBe('GIF89a')
  expect(errors).toEqual([])
})

test('export dialog: transparent overlay downloads a .webm', async ({ page }) => {
  await openEditor(page)
  await page.getByTestId('open-export').click()
  await page.getByRole('radio', { name: 'Overlay', exact: true }).click()
  await expect(page.getByTestId('export-format-hint')).toContainText('transparent')
  await page.getByRole('radio', { name: '720p' }).click()
  await page.getByTestId('export-start').click()
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 150_000 })
  const dl = page.waitForEvent('download')
  await page.getByTestId('download-mp4').click()
  const file = await dl
  expect(file.suggestedFilename()).toMatch(/\.webm$/)
  const path = test.info().outputPath('overlay.webm')
  await file.saveAs(path)
  // EBML magic
  expect(readFileSync(path).subarray(0, 4).toString('hex')).toBe('1a45dfa3')
})

for (const [locale, preset, quality, ai, clips] of [
  ['bn', 'প্ল্যাটফর্ম প্রিসেট', 'কোয়ালিটি', 'ডিভাইসেই AI', 'ভাইরাল ক্লিপ খুঁজুন'],
  ['hi', 'प्लैटफ़ॉर्म प्रीसेट', 'क्वालिटी', 'डिवाइस पर AI', 'वायरल क्लिप ढूँढें'],
] as const) {
  test(`export dialog and AI panel are translated (${locale})`, async ({ page }) => {
    await page.addInitScript((l) => localStorage.setItem('oc:locale', l), locale)
    await openEditor(page)
    await page.getByTestId('panel-ai').click()
    await expect(page.getByTestId('ai-panel')).toContainText(ai)
    await expect(page.getByTestId('ai-find-clips')).toContainText(clips)
    await page.getByTestId('open-export').click()
    await expect(page.getByRole('dialog')).toContainText(preset)
    await expect(page.getByRole('slider', { name: quality })).toBeVisible()
  })
}
