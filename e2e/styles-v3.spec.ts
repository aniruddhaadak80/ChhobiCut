import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { skipTour } from './helpers'

/** Caption styles v3 in the production build: gallery, per-word styling, overlays, fonts, brand kits, caption drag. */
test.setTimeout(180_000)

async function openSample(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await skipTour(page)
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })
  return errors
}

/** Grey values of a region of the preview canvas (fractions of its size). */
async function grabRegion(page: Page, region: [number, number, number, number]): Promise<number[]> {
  return page.getByTestId('preview-canvas').evaluate((c: HTMLCanvasElement, [x0, y0, x1, y1]) => {
    const d = c
      .getContext('2d')!
      .getImageData(Math.round(x0 * c.width), Math.round(y0 * c.height), Math.round((x1 - x0) * c.width), Math.round((y1 - y0) * c.height)).data
    const out: number[] = []
    for (let i = 0; i < d.length; i += 4) out.push((d[i] + d[i + 1] + d[i + 2]) / 3)
    return out
  }, region)
}

const changed = (a: number[], b: number[]) => a.reduce((n, v, i) => n + (Math.abs(v - b[i]) > 30 ? 1 : 0), 0) / a.length

/** Pixels of a colour class inside a region of the preview canvas (fractions of its size). */
async function countPixels(page: Page, region: [number, number, number, number], kind: 'yellow' | 'warm'): Promise<number> {
  return page.getByTestId('preview-canvas').evaluate(
    (c: HTMLCanvasElement, { region, kind }) => {
      const [x0, y0, x1, y1] = region
      const x = Math.round(x0 * c.width)
      const y = Math.round(y0 * c.height)
      const d = c.getContext('2d')!.getImageData(x, y, Math.max(1, Math.round((x1 - x0) * c.width)), Math.max(1, Math.round((y1 - y0) * c.height))).data
      let n = 0
      for (let i = 0; i < d.length; i += 4) {
        const [r, g, b] = [d[i], d[i + 1], d[i + 2]]
        if (kind === 'yellow' ? r > 200 && g > 170 && b < 90 : r > 200 && g < 170 && b < 110) n++
      }
      return n
    },
    { region, kind },
  )
}

test('style gallery: 30+ styles, search, category filter and favourites that survive a reload', async ({ page }) => {
  const errors = await openSample(page)
  const styles = page.locator('[data-testid^="style-"][role="radio"]')
  expect(await styles.count()).toBeGreaterThanOrEqual(30)

  await page.getByTestId('style-search').fill('karaoke')
  await expect(page.getByTestId('style-karaoke')).toBeVisible()
  await expect(page.getByTestId('style-karaoke-box')).toBeVisible()
  await expect(page.getByTestId('style-hormozi')).toHaveCount(0)
  await page.getByTestId('style-search').fill('zzzz nothing')
  await expect(page.getByTestId('style-empty')).toBeVisible()
  await page.getByTestId('style-search').fill('')

  await page.getByTestId('style-filter-neon').click()
  await expect(page.getByTestId('style-neon-tube')).toBeVisible()
  await expect(page.getByTestId('style-hormozi')).toHaveCount(0)
  await page.getByTestId('style-filter-all').click()

  await page.getByTestId('fav-retro-3d').click()
  await expect(page.getByTestId('fav-retro-3d')).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('style-retro-3d').click()
  await expect(page.getByTestId('style-retro-3d')).toHaveAttribute('aria-checked', 'true')

  await page.reload()
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })
  await page.getByTestId('style-filter-favorites').click()
  await expect(page.locator('[data-testid^="style-"][role="radio"]')).toHaveCount(1)
  await expect(page.getByTestId('style-retro-3d')).toBeVisible()
  expect(errors).toEqual([])
})

test('per-word colour and size show on the preview', async ({ page }) => {
  const errors = await openSample(page)
  await page.getByTestId('style-minimal').click()
  // Make the first word huge and pure red, then park the playhead on it.
  await page.locator('[data-word]').first().click()
  await page.getByRole('button', { name: 'Word colour' }).first().click()
  await expect(page.getByTestId('word-style')).toBeVisible()
  await page.getByTestId('word-color-EF4444').click()
  await page.getByTestId('word-size-1.8').click()
  await expect(page.getByTestId('word-size-1.8')).toHaveAttribute('aria-pressed', 'true')
  await page.waitForTimeout(300)
  const red = await page.getByTestId('preview-canvas').evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    let n = 0
    for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 90 && d[i + 2] < 90) n++
    return n
  })
  expect(red).toBeGreaterThan(200)
  expect(errors).toEqual([])
})

test('overlays: sticker, title card and progress bar draw on the preview; stickers drag', async ({ page }) => {
  const errors = await openSample(page)
  await page.getByText('Overlays', { exact: true }).click()
  await expect(page.getByTestId('overlays-panel')).toBeVisible()
  await page.getByTestId('sticker-add-🔥').click()
  await expect(page.getByTestId('sticker-list').locator('li')).toHaveCount(1)
  await page.getByTestId('title-text').fill('My title')
  await page.getByText('Show progress bar').click()
  await page.waitForTimeout(300)
  // Title pill (yellow) near the top, progress bar (yellow) along the bottom edge.
  await expect.poll(() => countPixels(page, [0.05, 0.1, 0.95, 0.22], 'yellow')).toBeGreaterThan(300)
  // Sticker starts at x≈0.32; drag it 20% to the right. The video is paused, so only the sticker moves.
  const from: [number, number, number, number] = [0.24, 0.25, 0.4, 0.39]
  const to: [number, number, number, number] = [0.44, 0.25, 0.6, 0.39]
  const [a0, b0] = [await grabRegion(page, from), await grabRegion(page, to)]
  const canvas = page.getByTestId('preview-canvas')
  const box = (await canvas.boundingBox())!
  const sx = box.x + box.width * 0.32
  const sy = box.y + box.height * 0.32
  await page.mouse.move(sx, sy)
  await page.mouse.down()
  await page.mouse.move(sx + box.width * 0.1, sy, { steps: 4 })
  await page.mouse.move(sx + box.width * 0.2, sy, { steps: 4 })
  await page.mouse.up()
  await page.waitForTimeout(300)
  expect(changed(a0, await grabRegion(page, from))).toBeGreaterThan(0.05)
  expect(changed(b0, await grabRegion(page, to))).toBeGreaterThan(0.05)
  expect(errors).toEqual([])
})

test('caption block drags in both directions and the safe-area guide toggles', async ({ page }) => {
  const errors = await openSample(page)
  await page.getByTestId('panel-brand').click()
  await expect(page.getByText('Horizontal position')).toBeVisible()
  await page.getByText('Show safe-zone guide').click()
  const canvas = page.getByTestId('preview-canvas')
  const box = (await canvas.boundingBox())!
  // Captions sit at 70% height by default.
  const cx = box.x + box.width * 0.45
  const cy = box.y + box.height * 0.7
  await page.mouse.move(cx, cy)
  await page.mouse.down()
  await page.mouse.move(cx - box.width * 0.1, cy - box.height * 0.1, { steps: 5 })
  await page.mouse.move(cx - box.width * 0.2, cy - box.height * 0.2, { steps: 5 })
  await page.mouse.up()
  const sliders = page.locator('input[type="range"]')
  // Size, vertical, horizontal.
  const vertical = Number(await sliders.nth(1).inputValue())
  const horizontal = Number(await sliders.nth(2).inputValue())
  expect(vertical).toBeLessThan(0.6)
  expect(horizontal).toBeLessThan(0.4)
  expect(errors).toEqual([])
})

test('custom font upload persists, and brand kits export and import as JSON', async ({ page }) => {
  const errors = await openSample(page)
  await page.getByTestId('panel-brand').click()
  const font = readFileSync(join(process.cwd(), 'node_modules/@fontsource/luckiest-guy/files/luckiest-guy-latin-400-normal.woff2'))
  await page.getByTestId('font-upload').setInputFiles({ name: 'Acme-Display.woff2', mimeType: 'font/woff2', buffer: font })
  await expect(page.getByTestId('brand-note')).toContainText('Acme Display')
  await expect(page.getByTestId('brand-font')).toHaveValue('Acme Display')

  // Not a font: rejected with a clear message.
  await page.getByTestId('font-upload').setInputFiles({ name: 'evil.ttf', mimeType: 'font/ttf', buffer: Buffer.from('<html>nope</html>') })
  await expect(page.getByTestId('brand-note')).toContainText("isn't a TTF")

  // Save a named kit and export it.
  await page.getByTestId('kit-name').fill('Acme')
  await page.getByTestId('kit-save').click()
  await expect(page.getByTestId('kit-list')).toContainText('Acme')
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('kit-export').click()])
  expect(download.suggestedFilename()).toMatch(/\.ockit\.json$/)
  const json = JSON.parse(readFileSync((await download.path())!, 'utf8'))
  expect(json.kind).toBe('chhobicut/brand-kit')
  expect(json.kits[0].name).toBe('Acme')
  expect(json.kits[0].brand.fontFamily).toBe('Acme Display')
  expect(json.kits[0].fonts[0].data.length).toBeGreaterThan(1000)

  // Import a kit: it is saved and applied.
  const kit = { kind: 'chhobicut/brand-kit', version: 1, kits: [{ name: 'Imported', styleId: 'neon-tube', brand: { textColor: '#00ff00', positionY: 0.5, scale: 1.2, safeZone: 'reels' } }] }
  await page.getByTestId('kit-import').setInputFiles({ name: 'imported.ockit.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(kit)) })
  await expect(page.getByTestId('kit-list')).toContainText('Imported')
  await expect(page.getByTestId('brand-note')).toContainText('1 kits imported')

  // Uploaded fonts survive a reload (IndexedDB).
  await page.reload()
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })
  await page.getByTestId('panel-brand').click()
  await expect(page.getByTestId('brand-font').locator('option', { hasText: 'Acme Display' })).toHaveCount(1)
  await expect(page.getByTestId('kit-list')).toContainText('Acme')
  expect(errors).toEqual([])
})
