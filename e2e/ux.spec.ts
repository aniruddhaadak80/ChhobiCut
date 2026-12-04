import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { skipTour } from './helpers'

/** UX v3: landing, command palette, project dashboard, themes, toasts, mobile bottom sheets. */

async function seriousViolations(page: Page) {
  const r = await new AxeBuilder({ page }).analyze()
  return r.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`)
}

async function openSample(page: Page) {
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toContainText('Americans')
}

test.beforeEach(({ page }) => skipTour(page))

test.describe('landing', () => {
  test('hero demo, feature grid, dated 4-way comparison, FAQ and footer', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto('./')
    await expect(page.getByTestId('hero-demo').locator('canvas')).toBeVisible()
    // The visitor can switch the live demo's style.
    await page.getByTestId('hero-style-neon').click()
    await expect(page.getByTestId('hero-style-neon')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('feature-grid').locator('li')).toHaveCount(9)
    const table = page.getByTestId('compare-table')
    for (const name of ['Submagic', 'OpusClip', 'Captions.ai', 'Descript', 'ChhobiCut']) await expect(table).toContainText(name)
    await expect(table).toContainText('from $12/mo')
    await expect(table).toContainText('from $29.99/mo')
    await expect(page.getByText(/Prices from public pricing pages, checked 2026-12-04/)).toBeVisible()
    const faq = page.getByTestId('faq')
    await faq.getByText('Is my video uploaded anywhere?').click()
    await expect(faq.getByText(/read, transcribed, edited and exported inside your browser tab/)).toBeVisible()
    await expect(page.getByRole('contentinfo')).toContainText('No tracking')
    expect(errors).toEqual([])
  })

  test('dragging a file anywhere shows the full-window drop target', async ({ page }) => {
    await page.goto('./')
    await page.evaluate(() => {
      const dt = new DataTransfer()
      dt.items.add(new File(['x'], 'a.mp4', { type: 'video/mp4' }))
      document.body.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true }))
    })
    await expect(page.getByTestId('drop-overlay')).toBeVisible()
    await page.evaluate(() => {
      const dt = new DataTransfer()
      dt.items.add(new File(['x'], 'a.mp4', { type: 'video/mp4' }))
      document.body.dispatchEvent(new DragEvent('dragleave', { dataTransfer: dt, bubbles: true }))
    })
    await expect(page.getByTestId('drop-overlay')).toBeHidden()
  })

  test('reduced motion still shows a captioned still frame without errors', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('./')
    await expect(page.getByTestId('hero-demo').locator('canvas')).toBeVisible()
    await page.waitForTimeout(1500)
    expect(errors).toEqual([])
  })
})

test.describe('themes', () => {
  test('dark → light → system, persisted, and system follows the OS', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto('./')
    const html = page.locator('html')
    const toggle = page.getByTestId('theme-toggle')
    await expect(html).toHaveClass(/dark/)
    await toggle.click() // system → dark
    await expect(toggle).toHaveAttribute('data-theme-pref', 'dark')
    await toggle.click() // → light
    await expect(toggle).toHaveAttribute('data-theme-pref', 'light')
    await expect(html).not.toHaveClass(/dark/)
    await page.reload()
    await expect(html).not.toHaveClass(/dark/)
    await page.getByTestId('theme-toggle').click() // → system (OS is dark)
    await expect(page.getByTestId('theme-toggle')).toHaveAttribute('data-theme-pref', 'system')
    await expect(html).toHaveClass(/dark/)
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(html).not.toHaveClass(/dark/)
  })
})

test.describe('command palette', () => {
  test('Ctrl+K on the landing page switches theme and language by search', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto('./')
    await page.keyboard.press('ControlOrMeta+k')
    const palette = page.getByTestId('command-palette')
    await expect(palette).toBeVisible()
    await expect(page.getByTestId('palette-input')).toBeFocused()
    await page.keyboard.type('light')
    await page.keyboard.press('Enter')
    await expect(palette).toBeHidden()
    await expect(page.locator('html')).not.toHaveClass(/dark/)

    await page.getByTestId('palette-trigger').click()
    await page.keyboard.type('বাংলা')
    await page.keyboard.press('Enter')
    await expect(page.locator('html')).toHaveAttribute('lang', 'bn')
  })

  test('in the editor it runs actions, shows shortcut hints and arrow keys move the selection', async ({ page }) => {
    await page.goto('./')
    await openSample(page)
    await page.keyboard.press('ControlOrMeta+k')
    await expect(page.getByTestId('cmd-export')).toContainText('E')
    await page.keyboard.type('cuts')
    await expect(page.getByTestId('cmd-panel-cuts')).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('panel-cuts')).toHaveAttribute('aria-selected', 'true')

    await page.keyboard.press('ControlOrMeta+k')
    await page.keyboard.press('ArrowDown')
    await expect(page.locator('[role="option"][aria-selected="true"]')).toHaveCount(1)
    await page.getByTestId('palette-input').fill('export')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('export-start')).toBeVisible()
    await page.keyboard.press('Escape')

    await page.keyboard.press('ControlOrMeta+k')
    await page.getByTestId('palette-input').fill('zzzqqq')
    await expect(page.getByTestId('command-palette')).toContainText('Nothing matches')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('command-palette')).toBeHidden()
  })

  test('lists the 0.3.0 panels and actions: Text edit, Find & replace, Clean up, Overlays, Brand kits', async ({ page }) => {
    await page.goto('./')
    await openSample(page)
    const run = async (q: string, id: string) => {
      await page.keyboard.press('ControlOrMeta+k')
      await page.getByTestId('palette-input').fill(q)
      await expect(page.getByTestId(`cmd-${id}`)).toHaveAttribute('aria-selected', 'true')
      await page.keyboard.press('Enter')
      await expect(page.getByTestId('command-palette')).toBeHidden()
    }
    await run('overlays', 'overlays')
    await expect(page.getByTestId('overlays-panel')).toBeVisible()
    await run('brand kits', 'brand-kits')
    await expect(page.getByTestId('brand-kits')).toBeVisible()
    await run('find & replace', 'find-replace')
    await expect(page.getByTestId('textedit')).toBeVisible()
    await expect(page.getByTestId('te-search')).toBeFocused()
    await page.getByTestId('te-search').press('Escape')
    await run('clean up', 'cleanup')
    await expect(page.getByTestId('toast').first()).toContainText('Cleaned up')
    await run('edit by text', 'text-edit')
    await expect(page.getByTestId('textedit')).toBeVisible()
  })
})

test.describe('project dashboard', () => {
  test('thumbnails, rename, duplicate, search and delete with undo', async ({ page }) => {
    await page.goto('./')
    await openSample(page)
    await page.getByRole('button', { name: 'Home' }).click()
    const dash = page.getByTestId('dashboard')
    await expect(dash.getByTestId('project-card')).toHaveCount(1)
    // Leaving the editor right away still saves the latest state (no stale card).
    await expect(dash.getByTestId('project-open')).toHaveText('Ask not (sample)')
    await expect(dash).toContainText('22 words')
    await expect(dash.locator('img')).toBeVisible({ timeout: 15_000 })

    await dash.getByTestId('project-rename').click()
    const input = dash.getByTestId('project-rename-input')
    await expect(input).toBeFocused()
    await input.fill('JFK short')
    await input.press('Enter')
    await expect(dash.getByTestId('project-open')).toHaveText('JFK short')
    await expect(page.getByTestId('toast').filter({ hasText: 'Renamed' })).toBeVisible()

    await dash.getByTestId('project-duplicate').click()
    await expect(dash.getByTestId('project-card')).toHaveCount(2)
    await expect(dash).toContainText('JFK short (copy)')

    await page.getByTestId('dash-search').fill('copy')
    await expect(dash.getByTestId('project-card')).toHaveCount(1)
    await page.getByTestId('dash-search').fill('nothing-like-this')
    await expect(page.getByTestId('dash-empty')).toBeVisible()
    await page.getByTestId('dash-search').fill('')

    await dash.getByRole('button', { name: 'Delete: JFK short (copy)' }).click()
    await expect(dash.getByTestId('project-card')).toHaveCount(1)
    const toastEl = page.getByTestId('toast').filter({ hasText: 'Deleted' })
    await toastEl.getByRole('button', { name: 'Undo' }).click()
    await expect(dash.getByTestId('project-card')).toHaveCount(2)

    // A duplicate opens on its own media.
    await dash.getByTestId('project-open').filter({ hasText: '(copy)' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('JFK short (copy)')
    await expect(page.getByTestId('transcript')).toContainText('Americans')
  })

  test('landing with projects and an open palette has no serious axe violations', async ({ page }) => {
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await page.goto('./')
      if (scheme === 'light') {
        await openSample(page)
        await page.getByRole('button', { name: 'Home' }).click()
      }
      await expect(page.getByTestId('project-card').first()).toBeVisible()
      await page.waitForTimeout(700)
      expect(await seriousViolations(page), `landing ${scheme}`).toEqual([])
      await page.keyboard.press('ControlOrMeta+k')
      await page.waitForTimeout(400)
      expect(await seriousViolations(page), `palette ${scheme}`).toEqual([])
      await page.keyboard.press('Escape')
    }
  })
})

test.describe('mobile editor', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('bottom tab bar opens panels in a sheet that expands, closes and keeps the preview visible', async ({ page }) => {
    await page.goto('./')
    await openSample(page)
    await page.getByTestId('sheet-tab-style').click()
    const sheet = page.getByTestId('bottom-sheet')
    await expect(sheet).toBeVisible()
    await expect(sheet.getByRole('heading', { name: 'Style' })).toBeVisible()
    await expect(page.getByTestId('preview-canvas')).toBeInViewport()
    await sheet.getByTestId('style-highlight').click()
    await sheet.getByRole('button', { name: 'Expand' }).click()
    await expect(sheet).toHaveAttribute('data-snap', 'full')
    await page.getByTestId('sheet-tab-format').click()
    await expect(sheet.getByRole('heading', { name: 'Format' })).toBeVisible()
    expect(await seriousViolations(page), 'sheet').toEqual([])
    await page.getByTestId('sheet-close').click()
    await expect(sheet).toBeHidden()
    await page.getByTestId('sheet-tab-cuts').click()
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  })

  test('text edit view in the transcript, Styles | Overlays in the Style sheet, palette opens sheets', async ({ page }) => {
    await page.goto('./')
    await openSample(page)
    await page.getByRole('button', { name: 'Text edit' }).first().click()
    await expect(page.getByTestId('textedit')).toBeVisible()
    await page.getByTestId('sheet-tab-style').click()
    const sheet = page.getByTestId('bottom-sheet')
    await sheet.getByRole('radio', { name: 'Overlays' }).click()
    await expect(sheet.getByTestId('overlays-panel')).toBeVisible()
    await page.getByTestId('sheet-close').click()
    await expect(sheet).toBeHidden()
    await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true })))
    await page.getByTestId('palette-input').fill('brand kits')
    await page.keyboard.press('Enter')
    await expect(sheet).toBeVisible()
    await expect(sheet.getByTestId('brand-kits')).toBeAttached()
  })

  test('tapping the timeline seeks', async ({ page }) => {
    await page.goto('./')
    await openSample(page)
    const tl = page.getByTestId('timeline')
    const box = (await tl.boundingBox())!
    await page.touchscreen.tap(box.x + box.width * 0.75, box.y + box.height / 2)
    await expect.poll(() => page.evaluate(() => document.querySelector('video')?.currentTime ?? 0)).toBeGreaterThan(6)
  })
})
