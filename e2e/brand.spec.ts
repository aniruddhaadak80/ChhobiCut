import { expect, test } from '@playwright/test'
import { skipTour } from './helpers'

/** ChhobiCut identity: name, logo, icons, manifest, social cards and the localized landing copy. */
test.beforeEach(({ page }) => skipTour(page))

test('home page carries the ChhobiCut name, tagline, logo and promises, with no console errors', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.goto('./')
  await expect(page).toHaveTitle(/ChhobiCut .*AI video editor/)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('The AI video editor')
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', /ChhobiCut/)
  await expect(page.locator('link[rel="icon"][type="image/svg+xml"]')).toHaveCount(1)

  const header = page.locator('header').first()
  await expect(header.getByText('ChhobiCut', { exact: true })).toBeVisible()
  await expect(header.locator('svg[aria-hidden="true"] linearGradient')).toHaveCount(1)

  const pillars = page.getByTestId('pillars')
  await pillars.scrollIntoViewIfNeeded()
  await expect(pillars.getByRole('listitem')).toHaveCount(5)
  await expect(pillars.getByText('Agent-native')).toBeVisible()

  const credit = page.getByRole('link', { name: 'Built on the OpenCaptions engine' })
  await expect(credit).toHaveAttribute('href', 'https://github.com/aniruddhaadak80/OpenCaptions')

  // No leftover wordmark from the engine this was seeded from.
  await expect(page.locator('body')).not.toContainText('OpenCaptions Captions')
  expect(errors).toEqual([])
})

test('icons, manifest and social cards are served', async ({ request }) => {
  for (const path of ['favicon.svg', 'favicon-32.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'og.jpg', 'og/home.png', 'og/home-bn.png', 'robots.txt', 'sitemap.xml']) {
    expect((await request.get(path)).ok(), path).toBe(true)
  }
  const svg = await (await request.get('favicon.svg')).text()
  expect(svg).toContain('<title id="t">ChhobiCut logo</title>')

  const manifest = await (await request.get('manifest.webmanifest')).json()
  expect(manifest.short_name).toBe('ChhobiCut')
  expect(manifest.name).toContain('AI video editor')
  expect(manifest.icons.find((i: { purpose?: string }) => i.purpose === 'maskable')?.src).toBe('icon-maskable-512.png')

  const robots = await (await request.get('robots.txt')).text()
  expect(robots).toContain('Sitemap: https://aniruddhaadak80.github.io/ChhobiCut/sitemap.xml')
  const sitemap = await (await request.get('sitemap.xml')).text()
  expect(sitemap).toContain('<loc>https://aniruddhaadak80.github.io/ChhobiCut/</loc>')
})

test('Bengali and Hindi landing pages show the localized hero and promises', async ({ page }) => {
  await page.goto('./bn/')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('যে AI ভিডিও এডিটর')
  await expect(page.getByTestId('pillars').getByText('ভারতীয় ভাষা আগে')).toBeVisible()
  await page.goto('./hi/')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('वह AI वीडियो एडिटर')
  await expect(page.getByTestId('pillars').getByText('भारतीय भाषाएँ पहले')).toBeVisible()
})

test('light theme and a phone viewport keep the brand readable', async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({ baseURL, colorScheme: 'light', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const page = await ctx.newPage()
  await skipTour(page)
  await page.goto('./')
  await expect(page.locator('html')).not.toHaveClass(/dark/)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  const pillars = page.getByTestId('pillars')
  await pillars.scrollIntoViewIfNeeded()
  await expect(pillars.getByRole('listitem').first()).toBeVisible()
  // Nothing overflows the phone width.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  await ctx.close()
})
