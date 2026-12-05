import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { skipTour } from './helpers'

/**
 * Full user journey on the production build, on desktop and phone, dark and light:
 * import a video, transcribe it (Whisper worker mocked), edit on the multi-track
 * timeline, apply a motion style pack, then export. Between the four runs every export
 * format is covered on both viewports and both themes. Also: crash restore from IndexedDB.
 */
test.setTimeout(300_000)

type VideoFormat = 'mp4' | 'gif' | 'webm'
const RUNS: { name: string; mobile: boolean; theme: 'dark' | 'light'; video: VideoFormat[] }[] = [
  { name: 'desktop dark', mobile: false, theme: 'dark', video: ['mp4', 'webm'] },
  { name: 'desktop light', mobile: false, theme: 'light', video: ['gif'] },
  { name: 'mobile dark', mobile: true, theme: 'dark', video: ['gif'] },
  { name: 'mobile light', mobile: true, theme: 'light', video: ['mp4', 'webm'] },
]

const MOCK_WORDS = ['Hello', 'from', 'ChhobiCut', 'mocked', 'Whisper', 'today']

/** Replace the Whisper worker with an in-page fake that speaks the same protocol (src/engine/protocol.ts). */
async function mockWhisper(page: Page) {
  await page.addInitScript((words: string[]) => {
    const Real = window.Worker
    class FakeWhisper {
      onmessage: ((e: MessageEvent) => void) | null = null
      onerror: ((e: ErrorEvent) => void) | null = null
      postMessage(msg: { id: number; type: string; model?: string; device?: string; offsetSec?: number; audio?: Float32Array }) {
        const reply = (data: unknown) => setTimeout(() => this.onmessage?.({ data } as MessageEvent), 30)
        if (msg.type === 'load') {
          reply({ id: msg.id, type: 'progress', progress: { stage: 'download', progress: 0.5 } })
          reply({ id: msg.id, type: 'ok', result: { model: msg.model, device: 'wasm' } })
        } else if (msg.type === 'detect') reply({ id: msg.id, type: 'ok', result: { language: 'en', probability: 0.99 } })
        else if (msg.type === 'transcribe') {
          const off = msg.offsetSec ?? 0
          const out = off > 0 ? [] : words.map((text, i) => ({ id: `m${i}`, text, start: 0.2 + i * 0.4, end: 0.5 + i * 0.4, confidence: 0.95 }))
          reply({ id: msg.id, type: 'ok', result: out })
        }
      }
      terminate() {}
      addEventListener() {}
      removeEventListener() {}
    }
    window.Worker = function (url: string | URL, opts?: WorkerOptions) {
      if (opts?.name === 'chhobicut-whisper') return new FakeWhisper() as unknown as Worker
      return new Real(url, opts)
    } as unknown as typeof Worker
  }, MOCK_WORDS)
}

function watchErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && !/favicon|ERR_|net::|Failed to load resource/.test(m.text()) && errors.push(m.text()))
  return errors
}

async function openPanel(page: Page, mobile: boolean, id: string) {
  await page.getByTestId(mobile ? `sheet-tab-${id}` : `panel-${id}`).click()
}

async function exportVideo(page: Page, format: VideoFormat) {
  const label = { mp4: 'MP4', gif: 'GIF', webm: 'Overlay' }[format]
  await page.getByRole('radio', { name: label, exact: true }).click()
  if (format === 'gif') await page.getByRole('slider', { name: 'Quality' }).fill('0')
  else await page.getByRole('radio', { name: '720p' }).click()
  await page.getByTestId('export-start').click()
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 180_000 })
  const dl = page.waitForEvent('download')
  await page.getByTestId('download-mp4').click()
  const file = await dl
  const path = test.info().outputPath(`out.${format}`)
  await file.saveAs(path)
  const bytes = readFileSync(path)
  if (format === 'mp4') expect(bytes.subarray(4, 8).toString('ascii')).toBe('ftyp')
  if (format === 'gif') expect(bytes.subarray(0, 6).toString('ascii')).toBe('GIF89a')
  if (format === 'webm') expect(bytes.subarray(0, 4).toString('hex')).toBe('1a45dfa3')
  expect(file.suggestedFilename()).toMatch(new RegExp(`\\.${format}$`))
}

for (const run of RUNS) {
  test.describe(run.name, () => {
    test.use({
      colorScheme: run.theme,
      ...(run.mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } }),
    })

    test(`import → transcribe (mocked) → timeline edit → motion → export ${['srt', 'vtt', 'ass', 'json', ...run.video].join('/')}`, async ({ page }) => {
      await skipTour(page)
      await page.addInitScript((th) => localStorage.setItem('oc:theme', th), run.theme)
      await mockWhisper(page)
      const errors = watchErrors(page)
      await page.goto('./')
      await expect(page.locator('html')).toHaveClass(new RegExp(run.theme === 'dark' ? '\\bdark\\b' : '^(?!.*\\bdark\\b)'))

      // Import.
      await page.getByTestId('file-input').setInputFiles('e2e/fixtures/tiny.mp4')
      await expect(page.getByTestId('preview-canvas')).toBeVisible()
      if (run.mobile) await page.getByTestId('sheet-tab-transcript').click().catch(() => undefined)

      // Transcribe with the mocked model.
      await page.getByTestId('transcribe-cta').click()
      await page.getByTestId('transcribe-start').click()
      await expect(page.getByTestId('transcript')).toContainText('ChhobiCut', { timeout: 60_000 })
      await expect(page.getByTestId('transcript')).toContainText('Whisper')

      // Multi-track timeline: add a title and split.
      await page.getByTestId('timeline-view-tracks').click()
      await expect(page.getByTestId('nle-tracks')).toBeVisible()
      const before = await page.getByTestId('nle-track').count()
      // The ruler is 60 px per second at the default zoom; clicking it moves the playhead.
      const ruler = (await page.getByTestId('nle-ruler').boundingBox())!
      const seek = (seconds: number) => page.mouse.click(ruler.x + seconds * 60, ruler.y + ruler.height / 2)
      // A new title lands at the playhead, so put it 1.5 s in: the lane before it stays empty.
      await seek(1.5)
      await page.getByTestId('nle-add-text').click()
      await expect(page.getByTestId('nle-track')).toHaveCount(before + 1)
      const title = page.locator('[data-testid="nle-clip"][data-source="text"]')
      await expect(title).toHaveCount(1)
      expect(Number(await title.getAttribute('data-start'))).toBeGreaterThan(1)
      const mains = await page.locator('[data-testid="nle-clip"][data-source="main"]').count()
      // Deselect the new title by clicking an empty spot of its lane before it (this also moves the
      // playhead), so the split applies to every track, then split the main edit at 1.5 s.
      await page.locator('[data-testid="nle-track"][data-kind="text"] [role="list"]').click({ position: { x: 20, y: 5 } })
      await seek(1.5)
      await page.getByTestId('nle-split').click()
      await expect.poll(() => page.locator('[data-testid="nle-clip"][data-source="main"]').count()).toBeGreaterThan(mains)
      await page.getByTestId('timeline-view-captions').click()

      // Motion / style pack.
      await openPanel(page, run.mobile, 'motion')
      await expect(page.getByTestId('motion-panel')).toBeVisible()
      await page.getByTestId('pack-kolkata-noir').click()
      await expect(page.getByTestId('pack-kolkata-noir')).toHaveAttribute('aria-current', 'true')

      // Exports: every subtitle format, then this run's video formats.
      await page.getByTestId('open-export').click()
      for (const f of ['srt', 'vtt', 'ass', 'json'] as const) {
        const dl = page.waitForEvent('download')
        await page.getByTestId(`export-${f}`).click()
        const file = await dl
        expect(file.suggestedFilename()).toMatch(new RegExp(`\\.${f}$`))
        const path = test.info().outputPath(`subs.${f}`)
        await file.saveAs(path)
        const text = readFileSync(path, 'utf8')
        // ASS bakes the style pack's text case into the events (ASS has no text-transform), and
        // Kolkata Noir is all caps, so match that format case-insensitively.
        if (f === 'ass') expect(text).toMatch(/ChhobiCut/i)
        else expect(text).toContain('ChhobiCut')
        if (f === 'vtt') expect(text.startsWith('WEBVTT')).toBe(true)
        if (f === 'ass') expect(text).toContain('[Script Info]')
        if (f === 'json') expect(() => JSON.parse(text)).not.toThrow()
      }
      for (const [i, f] of run.video.entries()) {
        // Back from the result to the settings for the next format.
        if (i > 0) await page.getByTestId('export-again').click()
        await exportVideo(page, f)
      }
      if (run.mobile) expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
      expect(errors).toEqual([])
    })
  })
}

test('crash restore: a killed tab offers the autosaved project back', async ({ page, context }) => {
  await skipTour(page)
  const errors = watchErrors(page)
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles('e2e/fixtures/tiny.mp4')
  await page.getByTestId('import-captions').setInputFiles('e2e/fixtures/tiny.srt')
  await expect(page.getByTestId('transcript')).toContainText('ChhobiCut')
  // Let the debounced autosave land (the tab is then treated as killed: no pagehide, like an OOM kill).
  await page.waitForTimeout(1500)
  expect(await page.evaluate(() => localStorage.getItem('cc:session'))).toContain('"id"')
  // Freeze the tab instead of crashing it: a frozen page runs no JavaScript, so like a killed
  // renderer it never fires pagehide and never clears the session marker. CDP Page.crash is not
  // used because on CI's headless Chromium it took the whole browser context down, and a fresh
  // context seeded with storageState() cannot carry the media Blob stored in IndexedDB.
  const cdp = await context.newCDPSession(page)
  await cdp.send('Page.setWebLifecycleState', { state: 'frozen' })

  // The "next start" is a new tab in the same profile.
  const next = await context.newPage()
  await next.goto('./')
  const banner = next.getByTestId('restore-banner')
  await expect(banner).toBeVisible({ timeout: 15_000 })
  await expect(banner).toContainText('tiny')
  await next.getByTestId('restore-open').click()
  await expect(next.getByTestId('preview-canvas')).toBeVisible()
  await expect(next.getByTestId('transcript')).toContainText('ChhobiCut')
  await expect(next.getByTestId('restore-banner')).toHaveCount(0)

  // Closing the project on purpose is a clean exit: no banner next time.
  await next.reload()
  await expect(next.getByTestId('dropzone')).toBeVisible()
  await expect(next.getByTestId('restore-banner')).toHaveCount(0)
  expect(errors.filter((e) => !/crash/i.test(e))).toEqual([])
})
