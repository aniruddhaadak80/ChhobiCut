import { expect, test, type Page } from '@playwright/test'
import { faceClip } from './ai-media'
import { skipTour } from './helpers'

/**
 * The production build ships a Content-Security-Policy <meta>. Walk the main flows (landing
 * previews, import, MP4 export through the export worker, MediaPipe face tracking on the main
 * thread) and fail on any CSP violation the page reports.
 */
test.setTimeout(300_000)

function watchCsp(page: Page) {
  const violations: string[] = []
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (/Content[- ]Security[- ]Policy/i.test(m.text())) violations.push(m.text())
  })
  return { violations, errors }
}

async function reported(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? [])
}

test.beforeEach(async ({ page }) => {
  await skipTour(page)
  await page.addInitScript(() => {
    const w = window as unknown as { __csp: string[] }
    w.__csp = []
    document.addEventListener('securitypolicyviolation', (e) => {
      w.__csp.push(`${e.violatedDirective} ${e.blockedURI}`)
    })
  })
})

test('built app ships a strict CSP and runs with no violations', async ({ page }) => {
  const { violations, errors } = watchCsp(page)
  await page.goto('./')
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')
  expect(csp).toContain("default-src 'self'")
  expect(csp).toContain("'wasm-unsafe-eval'")
  expect(csp).not.toContain("'unsafe-eval'")
  expect(csp).toContain("object-src 'none'")
  expect(csp).toContain("require-trusted-types-for 'script'")
  expect(csp).toContain('trusted-types default')
  await expect(page.getByTestId('dropzone')).toBeVisible()

  await page.getByTestId('file-input').setInputFiles('e2e/fixtures/tiny.mp4')
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await page.getByTestId('import-captions').setInputFiles('e2e/fixtures/tiny.srt')
  await expect(page.getByTestId('transcript')).toContainText('ChhobiCut')

  await page.getByTestId('open-export').click()
  await page.getByRole('radio', { name: '720p' }).click()
  await page.getByTestId('export-start').click()
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 120_000 })

  expect(await reported(page)).toEqual([])
  expect(violations).toEqual([])
  expect(errors).toEqual([])
})

test('MediaPipe face tracking (main-thread WebAssembly) works under the CSP', async ({ page }) => {
  const { violations, errors } = watchCsp(page)
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles(faceClip())
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await page.getByTestId('panel-ai').click()
  await page.getByTestId('ai-track').click()
  await expect(page.getByTestId('ai-note')).toContainText('following the face', { timeout: 120_000 })
  expect(await reported(page)).toEqual([])
  expect(violations).toEqual([])
  expect(errors).toEqual([])
})

test('Trusted Types refuse HTML, script text and foreign script URLs at every DOM sink', async ({ page }) => {
  await page.goto('./')
  await expect(page.getByTestId('dropzone')).toBeVisible()
  const result = await page.evaluate(() => {
    const blocked = (fn: () => unknown) => {
      try {
        fn()
        return false
      } catch (e) {
        return e instanceof TypeError
      }
    }
    const div = document.createElement('div')
    const payload = '<img src=x onerror="window.__pwned=1">'
    const script = document.createElement('script')
    const tt = (window as unknown as { trustedTypes?: { defaultPolicy?: unknown } }).trustedTypes
    return {
      defaultPolicy: !!tt?.defaultPolicy,
      innerHTML: blocked(() => (div.innerHTML = payload)),
      outerHTML: blocked(() => (document.createElement('p').appendChild(div).outerHTML = payload)),
      insertAdjacentHTML: blocked(() => div.insertAdjacentHTML('beforeend', payload)),
      srcdoc: blocked(() => document.createElement('iframe').setAttribute('srcdoc', payload)),
      scriptText: blocked(() => (script.textContent = 'window.__pwned=1')),
      foreignScript: blocked(() => (script.src = 'https://evil.example/x.js')),
      foreignWorker: blocked(() => new Worker('https://evil.example/w.js')),
      dataWorker: blocked(() => new Worker('data:text/javascript,postMessage(1)')),
      sameOriginWorker: !blocked(() => new Worker(URL.createObjectURL(new Blob([''], { type: 'text/javascript' }))).terminate()),
      pwned: (window as unknown as { __pwned?: number }).__pwned ?? 0,
    }
  })
  expect(result).toEqual({
    defaultPolicy: true,
    innerHTML: true,
    outerHTML: true,
    insertAdjacentHTML: true,
    srcdoc: true,
    scriptText: true,
    foreignScript: true,
    foreignWorker: true,
    dataWorker: true,
    sameOriginWorker: true,
    pwned: 0,
  })
})
