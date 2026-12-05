import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

/** Regression tests for the QA pass: accessibility, i18n, error states, mobile, onboarding, SEO. */

import { skipTour } from './helpers'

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

test.describe('accessibility (axe)', () => {
  for (const scheme of ['dark', 'light'] as const) {
    test(`landing has no serious violations (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await skipTour(page)
      await page.goto('./')
      await expect(page.getByTestId('dropzone')).toBeVisible()
      expect(await seriousViolations(page)).toEqual([])
    })

    test(`editor, panels and dialogs have no serious violations (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await skipTour(page)
      await page.goto('./')
      await openSample(page)
      await page.waitForTimeout(500) // let colour transitions (theme, filter chips) settle before measuring contrast
      expect(await seriousViolations(page)).toEqual([])
      for (const p of ['brand', 'format', 'cuts', 'ai', 'audio'] as const) {
        await page.getByTestId(`panel-${p}`).click()
        expect(await seriousViolations(page), p).toEqual([])
      }
      await page.getByTestId('open-export').click()
      await expect(page.getByTestId('export-start')).toBeVisible()
      await page.waitForTimeout(700) // let the open animation (opacity) finish before measuring contrast
      expect(await seriousViolations(page), 'export dialog').toEqual([])
    })
  }

  test('editor exposes a level-one heading and a labelled Export button on mobile', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await skipTour(page)
    await page.goto('./')
    await openSample(page)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ask not (sample)')
    await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeVisible()
  })
})

test.describe('i18n', () => {
  test.use({ locale: 'bn-IN' })

  test('Bengali browsers get the Bengali UI and <html lang="bn"> on first load', async ({ page }) => {
    await skipTour(page)
    await page.goto('./')
    await expect(page.locator('html')).toHaveAttribute('lang', 'bn')
    await expect(page.getByTestId('dropzone')).toContainText('এখানে ভিডিও ছাড়ুন')
    await openSample(page)
    // Previously English leftovers in the editor.
    await expect(page.getByText('22টি শব্দ')).toBeVisible()
    await page.getByTestId('panel-cuts').click()
    await expect(page.getByText('অটো-কাট', { exact: true })).toBeVisible()
  })

  test('switching to Hindi updates text and lang', async ({ page }) => {
    await skipTour(page)
    await page.goto('./')
    await page.getByLabel('ভাষা').first().selectOption('hi')
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi')
    await expect(page.getByTestId('dropzone')).toContainText('वीडियो यहाँ छोड़ें')
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi')
  })
})

test.describe('error states', () => {
  test.beforeEach(async ({ page }) => skipTour(page))

  test('non-video files and audio-only files are rejected with a clear message', async ({ page }) => {
    await page.goto('./')
    await page.getByTestId('file-input').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') })
    await expect(page.getByTestId('landing-error')).toContainText('not supported')
    await page.getByTestId('file-input').setInputFiles({ name: 'song.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('ID3') })
    await expect(page.getByTestId('landing-error')).toContainText('not supported')
  })

  test('an undecodable video explains the codec problem', async ({ page }) => {
    await page.goto('./')
    await page.getByTestId('file-input').setInputFiles({ name: 'broken.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(4096, 7) })
    await expect(page.getByTestId('landing-error')).toContainText('cannot decode', { timeout: 15_000 })
    await expect(page.getByTestId('dropzone')).toBeVisible()
  })

  test('model download failure is actionable, and the no-WebGPU path is explained', async ({ page, context }) => {
    await page.addInitScript(() => {
      try {
        Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined, configurable: true })
        delete (Navigator.prototype as unknown as { gpu?: unknown }).gpu
      } catch {
        /* ignore */
      }
    })
    // The model is fetched from the Whisper worker: route at context level so worker requests are
    // blocked too (page.route alone let CI runners download the real model).
    await context.route(/huggingface\.co|\.hf\.co|cdn\.jsdelivr\.net/, (r) => r.abort())
    await page.goto('./')
    await page.getByTestId('file-input').setInputFiles('e2e/fixtures/tiny.mp4')
    await page.getByTestId('transcribe-cta').click()
    await expect(page.getByTestId('no-webgpu')).toBeVisible()
    await page.getByTestId('transcribe-start').click()
    await expect(page.getByTestId('transcribe-error')).toContainText('Could not download the speech model', { timeout: 90_000 })
  })
})

test.describe('editor UX', () => {
  test('the sample opens on a spoken line, not an empty frame', async ({ page }) => {
    await skipTour(page)
    await page.goto('./')
    await openSample(page)
    await expect(page.getByTestId('play-toggle')).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.querySelector('video')?.currentTime ?? 0)).toBeGreaterThan(1.5)
  })

  test('first-run tour shows once, steps through, and stays dismissed', async ({ page }) => {
    await page.goto('./')
    await openSample(page)
    const tour = page.getByTestId('onboarding')
    await expect(tour).toBeVisible()
    await expect(tour).toContainText('Step 1 of 3')
    await page.getByTestId('onboarding-next').click()
    await expect(tour).toContainText('Step 2 of 3')
    await page.getByTestId('onboarding-next').click()
    await expect(tour).toContainText('Step 3 of 3')
    await page.getByTestId('onboarding-next').click()
    await expect(tour).toBeHidden()
    await page.getByRole('button', { name: 'Home' }).click()
    await openSample(page)
    await page.waitForTimeout(1200)
    await expect(tour).toBeHidden()
  })

  test('word edit, cut and undo work from the keyboard', async ({ page }) => {
    await skipTour(page)
    await page.goto('./')
    await openSample(page)
    const transcript = page.getByTestId('transcript')
    await transcript.getByRole('button', { name: 'my', exact: true }).click()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('textbox', { name: 'Edit word' })).toBeFocused()
    await page.keyboard.type('our')
    await page.keyboard.press('Enter')
    await expect(transcript.getByRole('button', { name: 'our', exact: true })).toBeVisible()
    await page.keyboard.press('x')
    await expect(transcript.getByRole('button', { name: 'our', exact: true })).toHaveClass(/line-through/)
    await page.keyboard.press('ControlOrMeta+z')
    await page.keyboard.press('ControlOrMeta+z')
    await expect(transcript.getByRole('button', { name: 'my', exact: true })).toBeVisible()
    await expect(transcript.getByRole('button', { name: 'my', exact: true })).not.toHaveClass(/line-through/)
  })

  test('brand kit save gives feedback', async ({ page }) => {
    await skipTour(page)
    await page.goto('./')
    await openSample(page)
    await page.getByTestId('panel-brand').click()
    await page.getByTestId('save-brand').click()
    await expect(page.getByTestId('save-brand')).toContainText('Saved as default')
  })
})

test.describe('mobile 390px', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('landing and editor never scroll sideways and the price strip is not clipped', async ({ page }) => {
    await skipTour(page)
    await page.goto('./')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    const clipped = await page
      .getByTestId('price-strip')
      .locator(':scope > div > div')
      .evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent))
    expect(clipped).toEqual([])
    await openSample(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  })
})

test.describe('landing conversion and SEO', () => {
  test('comparison table, trust row and keyboard drop zone', async ({ page }) => {
    await skipTour(page)
    await page.goto('./')
    await expect(page.getByTestId('compare-table')).toContainText('Submagic')
    await expect(page.getByTestId('compare-table')).toContainText('OpusClip')
    await expect(page.getByText('0 bytes uploaded')).toBeVisible()
    await page.getByTestId('dropzone').focus()
    const chooser = page.waitForEvent('filechooser')
    await page.keyboard.press('Enter')
    await chooser
  })

  test('meta tags, JSON-LD, robots.txt and sitemap are served', async ({ page, request }) => {
    await page.goto('./')
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /github\.io\/ChhobiCut\/$/)
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /og\/home\.png$/)
    const ld = await page.locator('script[type="application/ld+json"]').textContent()
    const graph = JSON.parse(ld ?? '{}')['@graph'] as { '@type': string | string[]; offers?: { price: string } }[]
    const app = graph.find((n) => [n['@type']].flat().includes('SoftwareApplication'))
    expect(app?.offers?.price).toBe('0')
    const robots = await request.get('robots.txt')
    expect(robots.ok()).toBe(true)
    expect(await robots.text()).toContain('Sitemap:')
    const sitemap = await request.get('sitemap.xml')
    expect(await sitemap.text()).toContain('<urlset')
    expect((await request.get('og.jpg')).ok()).toBe(true)
  })
})
