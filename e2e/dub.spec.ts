import { expect, test } from '@playwright/test'
import { skipTour } from './helpers'

test.beforeEach(({ page }) => skipTour(page))

test('Dub & voiceover: consent gate blocks the run and nothing downloads before a dub', async ({ page }) => {
  const errors: string[] = []
  const modelRequests: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (/huggingface\.co|hf\.co/.test(r.url())) modelRequests.push(r.url())
  })
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles('e2e/fixtures/tiny.mp4')
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await page.getByTestId('import-captions').setInputFiles('e2e/fixtures/tiny.srt')
  await page.getByTestId('panel-ai').click()

  const section = page.getByTestId('dub-section')
  await expect(section).toBeVisible()
  const run = page.getByTestId('dub-run')
  await expect(run).toBeDisabled()

  // Hindi uses an MMS (non-commercial) voice: all three boxes are needed.
  await page.getByTestId('dub-target').selectOption('hi')
  await expect(section).toContainText('CC-BY-NC-4.0')
  await page.getByTestId('dub-consent-rights').check()
  await page.getByTestId('dub-consent-disclose').check()
  await expect(run).toBeDisabled()
  await page.getByTestId('dub-consent-nonCommercial').check()
  await expect(run).toBeEnabled()

  // Unticking a box blocks the run again.
  await page.getByTestId('dub-consent-disclose').uncheck()
  await expect(run).toBeDisabled()

  expect(modelRequests).toEqual([])
  expect(errors).toEqual([])
})
