import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { skipTour } from './helpers'

/** One-click bad-take removal in the text editor: keeps the last attempt, undoable. */

test.beforeEach(({ page }) => skipTour(page))

test('bad takes: one click cuts the abandoned attempt, export follows, undo restores', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles('e2e/fixtures/tiny.mp4')
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await page.getByTestId('import-captions').setInputFiles('e2e/fixtures/badtake.srt')
  await expect(page.getByTestId('transcript')).toContainText('show')
  await page.getByTestId('transcript-mode-text').click()
  await expect(page.getByTestId('te-body')).toBeVisible()

  const btn = page.getByTestId('te-badtakes')
  await expect(btn).toBeEnabled()
  await expect(btn).toContainText('1')
  const so = page.locator('[data-te-word="So"]')
  await expect(so).toHaveCount(2)

  await btn.click()
  // First attempt (5 words) cut, the retake kept.
  await expect(page.locator('[data-te-word][data-state="cut"]')).toHaveCount(5)
  await expect(so.nth(0)).toHaveAttribute('data-state', 'cut')
  await expect(so.nth(1)).toHaveAttribute('data-state', 'kept')
  await expect(page.locator('[data-te-word="this."]')).toHaveAttribute('data-state', 'kept')
  await expect(btn).toBeDisabled()

  // The SRT export only has the good take.
  await page.getByTestId('open-export').click()
  const dl = page.waitForEvent('download')
  await page.getByTestId('export-srt').click()
  const path = test.info().outputPath('badtakes.srt')
  await (await dl).saveAs(path)
  await page.keyboard.press('Escape')
  const srt = readFileSync(path, 'utf8')
  expect(srt.match(/So/g)).toHaveLength(1)
  expect(srt).toContain('show')

  // One undo brings the whole take back.
  await page.getByTestId('te-body').focus()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(page.locator('[data-te-word][data-state="cut"]')).toHaveCount(0)
  await expect(btn).toBeEnabled()
  expect(errors).toEqual([])
})
