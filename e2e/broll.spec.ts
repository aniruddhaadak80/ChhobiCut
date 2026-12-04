import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'
import { skipTour } from './helpers'

/** B-roll lane, Suggest B-roll, PiP drag in the preview, the profanity filter, palette, mobile sheet and i18n. */

const FACE = join(process.cwd(), 'e2e/fixtures/face.jpg')

test.beforeEach(({ page }) => skipTour(page))

async function openSample(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toContainText('Americans')
  return errors
}

test('suggest B-roll, fill a slot, switch to PiP and drag it in the preview', async ({ page }) => {
  const errors = await openSample(page)
  // Number key 7 opens the B-roll panel (6 is Audio).
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('7')
  await expect(page.getByTestId('broll-panel')).toBeVisible()
  await page.getByTestId('panel-style').click()
  await page.getByTestId('panel-broll').click()
  await expect(page.getByTestId('broll-panel')).toBeVisible()
  await page.getByTestId('broll-suggest').click()
  const lane = page.getByTestId('broll-lane-clip')
  await expect(lane.first()).toBeVisible()
  const slots = await lane.count()
  expect(slots).toBeGreaterThan(0)
  await expect(page.getByTestId('broll-clip').first()).toHaveAttribute('data-placeholder', 'true')

  // Drop an image into the first slot.
  const row = page.getByTestId('broll-clip').first()
  await row.getByTestId('broll-clip-file').setInputFiles(FACE)
  await expect(row).not.toHaveAttribute('data-placeholder', 'true')
  await expect(lane.first()).not.toHaveAttribute('data-placeholder', 'true')

  // Jump to it (click on the lane) and see the preview change when the layout changes.
  await lane.first().click()
  await row.click()
  const canvas = page.getByTestId('preview-canvas')
  await page.waitForTimeout(400)
  const full = await canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL())
  await row.getByRole('radio', { name: 'PiP' }).click()
  await expect(row).toHaveAttribute('data-mode', 'pip')
  await page.waitForTimeout(400)
  const pip = await canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL())
  expect(pip).not.toBe(full)

  // Drag the PiP window to the left in the preview.
  const box = (await canvas.boundingBox())!
  const x0 = Number(await row.getAttribute('data-x'))
  const sx = box.x + box.width * x0
  const sy = box.y + box.height * 0.3
  await page.mouse.move(sx, sy)
  await page.mouse.down()
  await page.mouse.move(sx - box.width * 0.2, sy, { steps: 6 })
  await page.mouse.up()
  await expect.poll(async () => Number(await row.getAttribute('data-x'))).toBeLessThan(x0 - 0.1)

  // Remove a clip from the lane with the keyboard.
  await lane.first().focus()
  await page.keyboard.press('Delete')
  await expect(lane).toHaveCount(slots - 1)
  expect(errors).toEqual([])
})

test('profanity filter: turn it on, censor a word by hand, then allow it again', async ({ page }) => {
  const errors = await openSample(page)
  await page.getByTestId('panel-cuts').click()
  await page.getByRole('switch', { name: /Auto-censor swear words/ }).check({ force: true })
  await expect(page.getByTestId('censor-count')).toContainText('Censored words: 0')
  await page.getByRole('radio', { name: 'Bleep' }).click()
  const word = page.locator('[data-word]').nth(2)
  await word.click()
  await page.getByRole('button', { name: 'Censor this word' }).click()
  await expect(word).toHaveAttribute('data-censored', 'true')
  await expect(page.getByTestId('censor-count')).toContainText('Censored words: 1')
  await page.getByTestId('censor-list').getByRole('button', { name: /^Allow/ }).click()
  await expect(word).not.toHaveAttribute('data-censored', 'true')
  expect(errors).toEqual([])
})

test('command palette has B-roll and censor commands', async ({ page }) => {
  await openSample(page)
  await page.keyboard.press('Control+k')
  await page.getByTestId('palette-input').fill('b-roll')
  await expect(page.getByRole('option', { name: /Suggest B-roll at key words/ })).toBeVisible()
  await page.getByRole('option', { name: /Suggest B-roll at key words/ }).click()
  await expect(page.getByTestId('broll-lane-clip').first()).toBeVisible()
  await page.keyboard.press('Control+k')
  await page.getByTestId('palette-input').fill('profanity')
  await page.getByRole('option', { name: /profanity filter/ }).click()
  await page.getByTestId('panel-cuts').click()
  await expect(page.getByRole('switch', { name: /Auto-censor swear words/ })).toBeChecked()
})

test('B-roll opens in a bottom sheet on phones, and the panel is translated', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => localStorage.setItem('oc:locale', 'bn'))
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toBeVisible()
  await page.getByTestId('sheet-tab-broll').click()
  const sheet = page.getByTestId('bottom-sheet')
  await expect(sheet.getByTestId('broll-panel')).toBeVisible()
  await expect(sheet).toContainText('বি-রোল সাজেস্ট করুন')
  await sheet.getByTestId('broll-suggest').click()
  await expect(sheet.getByTestId('broll-clip').first()).toBeVisible()
})
