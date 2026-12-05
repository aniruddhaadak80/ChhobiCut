import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { skipTour } from './helpers'

/** Motion panel in the production build: style packs, graphics, colour (LUT + scopes), reference match UI. */
test.setTimeout(180_000)

async function openSample(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await skipTour(page)
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })
  return errors
}

async function snapshot(page: Page): Promise<number[]> {
  return page.getByTestId('preview-canvas').evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    const out: number[] = []
    for (let i = 0; i < d.length; i += 4 * 97) out.push(d[i], d[i + 1], d[i + 2])
    return out
  })
}

const diff = (a: number[], b: number[]) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length

const cube = (() => {
  const lines = ['TITLE "Invert"', 'LUT_3D_SIZE 2']
  for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) lines.push(`${1 - r} ${1 - g} ${1 - b}`)
  return lines.join('\n')
})()

test('apply a style pack, edit a graphic, import a LUT and read the scopes', async ({ page }) => {
  const errors = await openSample(page)
  await page.getByTestId('panel-motion').click()
  await expect(page.getByTestId('motion-panel')).toBeVisible()
  const packs = page.locator('[data-testid^="pack-"][role="listitem"]')
  expect(await packs.count()).toBeGreaterThanOrEqual(12)

  // Pause at 1.2 s so the hook graphic is on screen.
  await page.evaluate(() => {
    const v = document.querySelector('video')!
    v.pause()
    v.currentTime = 1.2
  })
  await page.waitForTimeout(400)
  const before = await snapshot(page)

  await page.getByTestId('pack-kolkata-noir').click()
  await expect(page.getByTestId('pack-kolkata-noir')).toHaveAttribute('aria-current', 'true')
  await expect(page.getByTestId('pack-status')).toContainText('Kolkata Film Noir')
  await page.waitForTimeout(500)
  const noir = await snapshot(page)
  expect(diff(before, noir)).toBeGreaterThan(8)
  // The noir grade is monochrome: sampled pixels have r ≈ g ≈ b outside the graphics.
  let grey = 0
  for (let i = 0; i < noir.length; i += 3) if (Math.abs(noir[i] - noir[i + 1]) < 14 && Math.abs(noir[i + 1] - noir[i + 2]) < 14) grey++
  expect(grey / (noir.length / 3)).toBeGreaterThan(0.85)
  await page.screenshot({ path: test.info().outputPath('editor-motion-packs.png') })

  // Undo restores the previous look in one step.
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(400)
  expect(diff(before, await snapshot(page))).toBeLessThan(3)
  await page.keyboard.press('Control+Shift+z')
  await page.waitForTimeout(300)

  // Graphics: add kinetic word pops in Bengali at the playhead and edit the text.
  const seekTo = async (t: number) => {
    await page.evaluate((t) => {
      const v = document.querySelector('video')!
      v.pause()
      v.currentTime = t
    }, t)
    await page.waitForTimeout(500)
  }
  await seekTo(2.6)
  const without = await snapshot(page)
  await seekTo(2.0)
  await page.getByRole('radio', { name: 'Graphics' }).click()
  await page.getByTestId('motion-add-word-pop').click()
  await page.getByTestId('motion-text').fill('আমার *সোনার* বাংলা')
  await expect(page.getByTestId('motion-items')).toContainText('আমার সোনার বাংলা')
  await seekTo(2.6)
  expect(diff(without, await snapshot(page))).toBeGreaterThan(0.5)

  // Colour: import a .cube LUT, scopes draw something.
  await page.getByRole('radio', { name: 'Colour' }).click()
  await page.getByTestId('lut-file').setInputFiles({ name: 'invert.cube', mimeType: 'text/plain', buffer: Buffer.from(cube) })
  await expect(page.getByTestId('lut-name')).toContainText('Invert')
  const scope = page.getByTestId('scope-waveform')
  await expect(scope).toBeVisible()
  await page.getByRole('radio', { name: 'Histogram' }).click()
  await expect(page.getByTestId('scope-histogram')).toBeVisible()
  await page.waitForTimeout(500)
  const lit = await page.getByTestId('scope-histogram').evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    let n = 0
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 80) n++
    return n
  })
  expect(lit).toBeGreaterThan(50)
  await page.screenshot({ path: test.info().outputPath('editor-motion-color.png') })

  // Match tab renders its call to action.
  await page.getByRole('radio', { name: 'Match' }).click()
  await expect(page.getByTestId('match-choose')).toBeVisible()

  const a11y = await new AxeBuilder({ page }).include('[data-testid="motion-panel"]').withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(a11y.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`)).toEqual([])
  expect(errors).toEqual([])
})

test('Motion panel in Bengali on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => localStorage.setItem('oc:locale', 'bn'))
  const errors = await openSample(page)
  await page.getByTestId('sheet-tab-motion').click()
  await expect(page.getByTestId('motion-panel')).toBeVisible()
  await expect(page.getByText('স্টাইল প্যাক').first()).toBeVisible()
  await page.getByTestId('pack-bollywood-masala').click()
  await expect(page.getByTestId('pack-bollywood-masala')).toHaveAttribute('aria-current', 'true')
  expect(errors).toEqual([])
})
