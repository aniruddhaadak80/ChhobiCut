import { expect, test } from '@playwright/test'
import { skipTour } from './helpers'

/**
 * Error boundaries on the dev server (fault injection is compiled out of production):
 * a crashing part shows a friendly card, the rest of the editor keeps working, and retry recovers.
 */
test('a crashing timeline or panel is contained and recovers', async ({ page }) => {
  await skipTour(page)
  const pageErrors: string[] = []
  page.on('pageerror', (e) => pageErrors.push(e.message))
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toContainText('Americans', { timeout: 60_000 })

  await page.evaluate(() => window.dispatchEvent(new CustomEvent('chhobicut:crash-test', { detail: 'timeline' })))
  const card = page.getByTestId('panel-error')
  await expect(card).toBeVisible()
  await expect(card).toContainText('The timeline hit a problem')
  await expect(card).toContainText('saved on this device')
  // The rest of the editor is still alive.
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await expect(page.getByTestId('transcript')).toContainText('Americans')
  await page.getByTestId('panel-motion').click()
  await expect(page.getByTestId('motion-panel')).toBeVisible()
  await card.getByTestId('error-retry').click()
  await expect(page.getByTestId('panel-error')).toHaveCount(0)

  // A crashing side panel clears itself when you switch tabs.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('chhobicut:crash-test', { detail: 'panel' })))
  await expect(page.getByTestId('panel-error')).toContainText('Motion')
  await page.getByTestId('panel-style').click()
  await expect(page.getByTestId('panel-error')).toHaveCount(0)

  // Reload and restore: the open project comes back from IndexedDB.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('chhobicut:crash-test', { detail: 'preview' })))
  await page.waitForTimeout(1000)
  await page.getByTestId('panel-error').getByTestId('error-reload').click()
  await expect(page.getByTestId('restore-banner')).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('restore-open').click()
  await expect(page.getByTestId('transcript')).toContainText('Americans')
  expect(pageErrors).toEqual([])
})

test('a crashing Agent dock is contained: the editor and the rest of the top bar keep working', async ({ page }) => {
  await skipTour(page)
  const pageErrors: string[] = []
  page.on('pageerror', (e) => pageErrors.push(e.message))
  const warnings: string[] = []
  page.on('console', (m) => m.type() !== 'log' && warnings.push(`${m.type()}: ${m.text()}`))
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toContainText('Americans', { timeout: 60_000 })
  await page.getByTestId('agent-open').click()
  await expect(page.getByTestId('agent-dock')).toBeVisible()

  await page.evaluate(() => window.dispatchEvent(new CustomEvent('chhobicut:crash-test', { detail: 'agent' })))
  const card = page.getByTestId('panel-error')
  await expect(card).toBeVisible()
  await expect(card).toContainText('The Agent hit a problem')
  await expect(page.getByTestId('agent-dock')).toHaveCount(0)
  // Everything else is untouched.
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await expect(page.getByTestId('transcript')).toContainText('Americans')
  await page.getByTestId('panel-motion').click()
  await expect(page.getByTestId('motion-panel')).toBeVisible()
  await card.getByTestId('error-retry').click()
  await page.waitForTimeout(500)
  const left = await page.getByTestId('panel-error').allInnerTexts()
  expect(left, `still crashed after retry:\n${left.join('\n')}\n${warnings.join('\n')}`).toEqual([])
  await expect(page.getByTestId('agent-dock')).toBeVisible()
  expect(pageErrors).toEqual([])
})
