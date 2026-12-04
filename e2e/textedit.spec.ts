import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { skipTour } from './helpers'

/** Descript-style text editing: the transcript is the edit. */

test.beforeEach(({ page }) => skipTour(page))

async function openTextEdit(page: Page) {
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toContainText('Americans')
  await page.getByTestId('transcript-mode-text').click()
  await expect(page.getByTestId('te-body')).toBeVisible()
}

const word = (page: Page, text: string) => page.locator(`[data-te-word="${text}"]`).first()

async function exportSrt(page: Page): Promise<string> {
  await page.getByTestId('open-export').click()
  const dl = page.waitForEvent('download')
  await page.getByTestId('export-srt').click()
  const path = test.info().outputPath(`out-${Date.now()}.srt`)
  await (await dl).saveAs(path)
  await page.keyboard.press('Escape')
  return readFileSync(path, 'utf8')
}

test('select words, delete to cut, export follows, undo restores', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await openTextEdit(page)

  await word(page, 'fellow').click()
  await page.keyboard.press('Shift+ArrowRight')
  await expect(page.getByTestId('te-selection')).toContainText('2')
  await page.keyboard.press('Delete')
  await expect(word(page, 'fellow')).toHaveAttribute('data-state', 'cut')
  await expect(word(page, 'Americans,')).toHaveAttribute('data-state', 'cut')

  // The edit (and so every export) drops the cut words.
  const srt = await exportSrt(page)
  expect(srt).not.toContain('fellow')
  expect(srt).not.toContain('Americans')
  expect(srt).toContain('country')

  // Undo from the keyboard brings them back.
  await page.getByTestId('te-body').focus()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(word(page, 'fellow')).toHaveAttribute('data-state', 'kept')
  await expect(word(page, 'Americans,')).toHaveAttribute('data-state', 'kept')
  expect(errors).toEqual([])
})

test('drag-select a range and restore it with Delete again', async ({ page }) => {
  await openTextEdit(page)
  const from = await word(page, 'ask').boundingBox()
  const to = await word(page, 'your').boundingBox()
  await page.mouse.move(from!.x + 3, from!.y + from!.height / 2)
  await page.mouse.down()
  await page.mouse.move(to!.x + 3, to!.y + to!.height / 2, { steps: 6 })
  await page.mouse.up()
  await expect(page.getByTestId('te-selection')).toContainText('4')
  await page.keyboard.press('Delete')
  await expect(page.locator('[data-te-word][data-state="cut"]')).toHaveCount(4)
  await page.keyboard.press('Delete')
  await expect(page.locator('[data-te-word][data-state="cut"]')).toHaveCount(0)
})

test('find & replace rewrites captions; cut all matches', async ({ page }) => {
  await openTextEdit(page)
  await page.getByTestId('te-search').fill('country')
  await expect(page.getByTestId('te-match-count')).toHaveText('1/2')
  await page.getByTestId('te-toggle-replace').click()
  await page.getByTestId('te-replace').fill('nation')
  await page.getByTestId('te-replace-all').click()
  await expect(page.locator('[data-te-word^="nation"]')).toHaveCount(2)
  const srt = await exportSrt(page)
  expect(srt).toContain('nation')
  expect(srt).not.toContain('country')

  await page.getByTestId('te-search').fill('ask')
  await page.getByTestId('te-cut-matches').click()
  await expect(page.locator('[data-te-word="ask"][data-state="cut"]')).toHaveCount(2)
})

test('keyboard: split caption, nudge timing, hide removed words', async ({ page }) => {
  await openTextEdit(page)
  await word(page, 'ask').click()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('te-split')).toHaveAttribute('aria-pressed', 'true')

  const start = page.getByTestId('te-nudge-start-value')
  const before = Number(await start.textContent())
  await page.keyboard.press('Alt+ArrowLeft')
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(start).not.toHaveText(before.toFixed(2))

  await page.keyboard.press('x')
  await page.getByTestId('te-show-cuts').click()
  await expect(word(page, 'ask')).toHaveCount(1) // the second "ask" is still there
  await page.getByTestId('te-show-cuts').click()
  await expect(page.locator('[data-te-word="ask"]')).toHaveCount(2)
})

for (const scheme of ['light', 'dark'] as const) {
  test(`text edit view has no serious accessibility violations (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await openTextEdit(page)
    await word(page, 'fellow').click()
    await page.keyboard.press('Delete')
    await page.keyboard.press('ArrowRight')
    const r = await new AxeBuilder({ page }).include('[data-testid="textedit"]').analyze()
    const serious = r.violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`)
    expect(serious).toEqual([])
  })
}
