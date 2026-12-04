import { expect, test, type Locator, type Page } from '@playwright/test'
import { skipTour } from './helpers'

test.beforeEach(({ page }) => skipTour(page))

async function openEditor(page: Page) {
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles('e2e/fixtures/tiny.mp4')
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await page.getByTestId('import-captions').setInputFiles('e2e/fixtures/tiny.srt')
  await expect(page.getByTestId('transcript')).toContainText('ChhobiCut')
}

const overlaps = async (a: Locator, b: Locator) => {
  const [x, y] = [await a.boundingBox(), await b.boundingBox()]
  if (!x || !y) return false
  return x.x < y.x + y.width && y.x < x.x + x.width && x.y < y.y + y.height && y.y < x.y + x.height
}

test('timeline zoom buttons sit beside the timeline, never over the caption blocks', async ({ page }) => {
  await openEditor(page)
  const zoom = page.getByTestId('timeline-zoom')
  const timeline = page.getByTestId('timeline')
  await expect(zoom).toBeVisible()
  expect(await overlaps(zoom, timeline)).toBe(false)
  await page.getByRole('button', { name: 'Zoom in timeline' }).click()
  await page.getByRole('button', { name: 'Zoom in timeline' }).click()
  // Zoomed, the timeline scrolls, but its visible part still ends before the zoom gutter.
  const scroller = page.getByTestId('timeline').locator('xpath=..')
  expect(await overlaps(zoom, scroller)).toBe(false)
})

test('timeline slider exposes the live playhead time', async ({ page }) => {
  await openEditor(page)
  const timeline = page.getByTestId('timeline')
  await expect(timeline).toHaveAttribute('aria-valuenow', '0')
  const box = (await timeline.boundingBox())!
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height / 2)
  await expect(timeline).not.toHaveAttribute('aria-valuenow', '0')
  const now = Number(await timeline.getAttribute('aria-valuenow'))
  expect(now).toBeGreaterThan(0)
  await expect(timeline).toHaveAttribute('aria-valuetext', /\d:\d\d \/ \d:\d\d/)
})

test('"ready to work offline" toast stays clear of the timeline', async ({ page }) => {
  await openEditor(page)
  const toast = page.getByTestId('pwa-toast')
  // The toast only appears when the service worker installs; when it does, it must not cover the timeline.
  const shown = await toast.waitFor({ state: 'visible', timeout: 8_000 }).then(
    () => true,
    () => false,
  )
  test.skip(!shown, 'service worker toast did not appear in this run')
  expect(await overlaps(toast, page.getByTestId('timeline'))).toBe(false)
  expect(await overlaps(toast, page.getByTestId('open-export'))).toBe(false)
})

for (const [locale, sample] of [
  ['bn', 'বাংলা'],
  ['hi', 'हिन्दी'],
] as const) {
  test(`${locale} UI text uses Noto Sans at regular weight`, async ({ page }) => {
    await page.addInitScript((l) => localStorage.setItem('oc:locale', l), locale)
    await page.goto('./')
    await page.evaluate(() => document.fonts.ready)
    const family = locale === 'bn' ? 'Noto Sans Bengali' : 'Noto Sans Devanagari'
    const ok = await page.evaluate(
      async ({ family, sample }) => {
        await document.fonts.load(`400 16px "${family}"`, sample)
        return [...document.fonts].some((f) => f.family.replace(/"/g, '') === family && f.weight === '400' && f.status === 'loaded')
      },
      { family, sample },
    )
    expect(ok).toBe(true)
  })
}
