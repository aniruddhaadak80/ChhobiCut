import { expect, test } from '@playwright/test'
import { skipTour } from './helpers'

/** Device storage full: IndexedDB refuses project writes, the editor says so instead of failing silently. */
test('storage full: a refused autosave shows a warning badge and a toast', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await skipTour(page)
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      if ((window as unknown as { __quotaFull?: boolean }).__quotaFull && typeof key === 'string' && key.startsWith('project:'))
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
      return put.call(this, value, key)
    }
  })
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toBeVisible()
  await expect(page.getByTestId('storage-warning')).toHaveCount(0)

  await page.evaluate(() => ((window as unknown as { __quotaFull?: boolean }).__quotaFull = true))
  await page.getByLabel('Project name').fill('Quota test')
  const badge = page.getByTestId('storage-warning')
  await expect(badge).toBeVisible({ timeout: 10_000 })
  await expect(badge).toHaveAttribute('data-health', 'full')
  await expect(page.getByText(/Storage full: your latest changes are not saved/)).toBeVisible()

  // Space frees up: the next save goes through and the badge clears.
  await page.evaluate(() => ((window as unknown as { __quotaFull?: boolean }).__quotaFull = false))
  await page.getByLabel('Project name').fill('Quota test 2')
  await expect(badge).toHaveCount(0, { timeout: 10_000 })
  expect(errors).toEqual([])
})
