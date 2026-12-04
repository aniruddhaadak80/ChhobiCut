import { expect, test } from '@playwright/test'
import { skipTour } from './helpers'

// The first-run tour is covered in qa.spec.ts; keep it out of the way here.
test.beforeEach(({ page }) => skipTour(page))

test('AI panel: smart emphasis, smart emoji and clip finder run on-device without downloads', async ({ page }) => {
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
  await expect(page.getByTestId('transcript')).toContainText('ChhobiCut')

  await page.getByTestId('panel-ai').click()
  await expect(page.getByTestId('ai-panel')).toBeVisible()

  await page.getByTestId('ai-emphasis').click()
  await expect(page.getByTestId('ai-note')).toContainText('Emphasised')
  await page.getByTestId('ai-emoji').click()
  await expect(page.getByTestId('ai-note')).toContainText('emoji')

  // The fixture is ~3 s: too short for a 15–60 s clip, and the heuristic path must say so.
  await page.getByTestId('ai-find-clips').click()
  await expect(page.getByTestId('ai-note')).toContainText('No 15–60 s moment')

  expect(modelRequests).toEqual([])
  expect(errors).toEqual([])
})
