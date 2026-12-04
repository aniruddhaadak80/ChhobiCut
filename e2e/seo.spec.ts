import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { ROUTES, SITE_URL } from '../src/seo/routes'
import { skipTour } from './helpers'

/**
 * SEO pass: every public page is prerendered static HTML with its own title, description, h1 and
 * structured data; every internal link resolves; no page logs an error; guide pages open the
 * editor. Runs against the production build (npm run build:pages + vite preview).
 */
test.setTimeout(180_000)
test.beforeEach(({ page }) => skipTour(page))

function watchErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`)
  })
  return errors
}

/** Wait until React has replaced the static markup with the live page. */
async function ready(page: Page, kind: 'home' | 'guide') {
  if (kind === 'home') await expect(page.getByTestId('dropzone')).toBeVisible()
  else await expect(page.getByTestId('guide-page')).toBeVisible()
  await page.waitForLoadState('networkidle')
}

test('static HTML of every page already has its own title, description, h1 and JSON-LD', async ({ request, browser, baseURL }) => {
  // A browser with JavaScript off sees exactly what a crawler that does not run scripts sees.
  const noJs = await browser.newContext({ javaScriptEnabled: false, baseURL })
  const noJsPage = await noJs.newPage()
  for (const r of ROUTES) {
    const res = await request.get(`./${r.path}`)
    expect(res.status(), r.id).toBe(200)
    const html = await res.text()
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    expect(html, r.id).toContain(`<html lang="${r.locale}"`)
    expect(html, r.id).toContain(`<title>${esc(r.title)}</title>`)
    expect(html, r.id).toContain(`<meta name="description" content="${esc(r.description)}" />`)
    expect(html, r.id).toContain(`<link rel="canonical" href="${SITE_URL}${r.path}" />`)
    expect(html.match(/<h1[\s>]/g), r.id).toHaveLength(1)
    expect(html, r.id).toContain(`data-route="${r.id}"`)
    // Real text a crawler can read without running JavaScript.
    await noJsPage.goto(`./${r.path}`)
    const text = await noJsPage.locator('body').innerText()
    expect(text.split(/\s+/).filter(Boolean).length, r.id).toBeGreaterThan(250)
  }
  await noJs.close()
})

test('every page renders with a unique title, description and h1 and no console errors', async ({ page }) => {
  const seen = { title: new Set<string>(), description: new Set<string>(), h1: new Set<string>() }
  for (const r of ROUTES) {
    const errors = watchErrors(page)
    await page.goto(`./${r.path}`)
    await ready(page, r.kind)
    await expect(page).toHaveTitle(r.title)
    expect(await page.locator('html').getAttribute('lang'), r.id).toBe(r.locale)
    const description = await page.locator('meta[name="description"]').getAttribute('content')
    await expect(page.locator('h1'), r.id).toHaveCount(1)
    const h1 = (await page.locator('h1').innerText()).replace(/\s+/g, ' ').trim()
    for (const [k, v] of [['title', r.title], ['description', description ?? ''], ['h1', h1]] as const) {
      expect(v, `${r.id} ${k}`).toBeTruthy()
      expect(seen[k].has(v), `${r.id}: duplicate ${k} "${v}"`).toBe(false)
      seen[k].add(v)
    }
    for (const ld of await page.locator('script[type="application/ld+json"]').allTextContents()) expect(() => JSON.parse(ld)).not.toThrow()
    expect(errors, r.id).toEqual([])
    page.removeAllListeners('console')
    page.removeAllListeners('pageerror')
  }
})

test('every internal link on every page resolves (200) and every #anchor exists', async ({ page, request, baseURL }) => {
  const origin = new URL(baseURL!).origin
  const links = new Map<string, string>()
  for (const r of ROUTES) {
    await page.goto(`./${r.path}`)
    await ready(page, r.kind)
    const hrefs = await page.locator('a[href]').evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href))
    for (const href of hrefs) {
      const u = new URL(href)
      if (u.origin !== origin) continue
      // Same-page anchors must point at an element on this page.
      if (u.hash && u.pathname === new URL(page.url()).pathname) {
        const id = decodeURIComponent(u.hash.slice(1))
        expect(await page.locator(`[id="${id}"]`).count(), `${r.id} -> #${id}`).toBe(1)
      }
      u.hash = ''
      if (!links.has(u.href)) links.set(u.href, r.id)
    }
  }
  // Every page is reachable from the others (footer guides, language links, breadcrumbs).
  for (const r of ROUTES) expect([...links.keys()].some((h) => new URL(h).pathname.endsWith(`/${r.path}`)), r.id).toBe(true)
  for (const [href, from] of links) {
    const res = await request.get(href)
    expect(res.status(), `${from} -> ${href}`).toBe(200)
  }
  // Cross-page anchors (guide footer -> landing sections) land on real sections.
  await page.goto('./')
  await ready(page, 'home')
  for (const id of ['features', 'styles', 'compare', 'faq']) await expect(page.locator(`[id="${id}"]`)).toHaveCount(1)
})

test('sitemap lists every page with lastmod; robots.txt points to it', async ({ request }) => {
  const sitemap = await (await request.get('sitemap.xml')).text()
  for (const r of ROUTES) {
    expect(sitemap).toContain(`<loc>${SITE_URL}${r.path}</loc>`)
  }
  expect(sitemap.match(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/g)).toHaveLength(ROUTES.length)
  expect(await (await request.get('robots.txt')).text()).toContain(`Sitemap: ${SITE_URL}sitemap.xml`)
})

test('Open Graph images are small 1200x630 PNGs', async ({ request }) => {
  for (const r of ROUTES) {
    const res = await request.get(`og/${r.ogImage}`)
    expect(res.status(), r.ogImage).toBe(200)
    const png = await res.body()
    expect(png.subarray(1, 4).toString('latin1'), r.ogImage).toBe('PNG')
    expect(png.readUInt32BE(16), `${r.ogImage} width`).toBe(1200)
    expect(png.readUInt32BE(20), `${r.ogImage} height`).toBe(630)
    expect(png.length, `${r.ogImage} size`).toBeLessThan(200 * 1024)
  }
})

test('guide pages open a video straight into the editor', async ({ page }) => {
  const errors = watchErrors(page)
  await page.goto('./free-submagic-alternative/')
  await ready(page, 'guide')
  await page.getByTestId('guide-sample').click()
  await expect(page.getByTestId('transcript')).toContainText('Americans')
  expect(errors).toEqual([])
})

test('translated pages link to each other and show their interface in that language', async ({ page }) => {
  await page.goto('./bn/auto-captions-bengali/')
  await ready(page, 'guide')
  await expect(page.locator('h1')).toContainText('বাংলায়')
  await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveAttribute('href', `${SITE_URL}auto-captions-bengali/`)
  await expect(page.getByRole('button', { name: 'একটি ভিডিও বাছুন' }).first()).toBeVisible()
  await page.getByTestId('guide-translation').click()
  await expect(page).toHaveURL(/\/auto-captions-bengali\/$/)
  await expect(page.locator('h1')).toHaveText('Auto captions in Bengali, free and private')

  await page.goto('./hi/')
  await ready(page, 'home')
  expect(await page.locator('html').getAttribute('lang')).toBe('hi')
  await expect(page.locator('link[rel="alternate"][hreflang="x-default"]')).toHaveAttribute('href', SITE_URL)
})

test.describe('guide pages: accessibility and mobile', () => {
  for (const scheme of ['dark', 'light'] as const) {
    test(`no serious axe violations (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme })
      for (const id of ['submagic', 'hindi-hi']) {
        const r = ROUTES.find((x) => x.id === id)!
        await page.goto(`./${r.path}`)
        await ready(page, 'guide')
        const res = await new AxeBuilder({ page }).analyze()
        const serious = res.violations
          .filter((v) => v.impact === 'serious' || v.impact === 'critical')
          .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`)
        expect(serious, id).toEqual([])
      }
    })
  }

  test('no horizontal overflow on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    for (const r of ROUTES.filter((x) => x.kind === 'guide')) {
      await page.goto(`./${r.path}`)
      await ready(page, 'guide')
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(overflow, r.id).toBeLessThanOrEqual(0)
    }
  })
})
