import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { faceClip, longClip } from './ai-media'
import { skipTour } from './helpers'

test.setTimeout(300_000)
test.beforeEach(({ page }) => skipTour(page))

function watch(page: Page) {
  const errors: string[] = []
  const external: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (!['localhost', '127.0.0.1'].includes(u.hostname) && !u.protocol.startsWith('blob') && !u.protocol.startsWith('data')) external.push(r.url())
  })
  return { errors, external }
}

async function toggle(page: Page, testId: string) {
  await page.getByTestId(testId).locator('label').click()
}

test('auto-zoom and auto SFX toggles show their controls', async ({ page }) => {
  const { errors } = watch(page)
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles('e2e/fixtures/tiny.mp4')
  await page.getByTestId('import-captions').setInputFiles('e2e/fixtures/tiny.srt')
  await expect(page.getByTestId('transcript')).toContainText('ChhobiCut')
  await page.getByTestId('panel-ai').click()
  await page.getByTestId('ai-emphasis').click()

  await toggle(page, 'ai-zoom')
  await expect(page.getByRole('slider', { name: 'Zoom intensity' })).toBeVisible()
  await toggle(page, 'ai-sfx')
  await expect(page.getByRole('slider', { name: 'Effects volume' })).toBeVisible()
  // Preview keeps rendering with motion on.
  await page.waitForTimeout(500)
  await expect(page.getByTestId('preview-canvas')).toBeVisible()

  await expect(page.getByTestId('ai-zoom').locator('input')).toBeChecked()
  await expect(page.getByTestId('ai-sfx').locator('input')).toBeChecked()
  // Turning zoom off again hides its slider (single undo step each).
  await toggle(page, 'ai-zoom')
  await expect(page.getByRole('slider', { name: 'Zoom intensity' })).toHaveCount(0)
  expect(errors).toEqual([])
})

test('face-tracking reframe: self-hosted MediaPipe follows a moving face into 9:16', async ({ page }) => {
  const { errors, external } = watch(page)
  const clip = faceClip()
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles(clip)
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await page.getByTestId('panel-ai').click()
  await page.getByTestId('ai-track').click()
  await expect(page.getByTestId('ai-note')).toContainText('following the face', { timeout: 120_000 })
  const pct = Number((await page.getByTestId('ai-note').innerText()).match(/(\d+)%/)?.[1])
  expect(pct).toBeGreaterThanOrEqual(60)
  await expect(page.getByTestId('ai-track-toggle').locator('input')).toBeChecked()
  await expect(page.getByText('1080×1920')).toBeVisible()
  expect(external).toEqual([])
  expect(errors).toEqual([])
})

test('clips: translated reasons, virality breakdown, and batch export of the top 2 as separate MP4s', async ({ page }) => {
  const { errors } = watch(page)
  const { video, srt } = longClip()
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles(video)
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await page.getByTestId('import-captions').setInputFiles(srt)
  await expect(page.getByTestId('transcript')).toContainText('secret')
  await page.getByTestId('panel-ai').click()
  await page.getByTestId('ai-find-clips').click()
  await expect(page.getByTestId('ai-clip').first()).toBeVisible()
  expect(await page.getByTestId('ai-clip').count()).toBeGreaterThanOrEqual(2)

  // Virality card: every signal with a bar; energy is measured from the audio.
  await page.getByTestId('ai-clip-why').first().click()
  const card = page.getByTestId('ai-virality').first()
  await expect(card).toBeVisible()
  for (const k of ['hook', 'completeness', 'keywords', 'pace', 'duration']) await expect(card.getByTestId(`ai-virality-${k}`)).toBeVisible()
  await expect(card).toContainText('/100')

  // Batch: top 2, each downloads as its own MP4.
  await page.getByTestId('ai-batch-count').selectOption('2')
  await page.getByTestId('ai-batch-resolution').selectOption('720')
  const downloads: string[] = []
  page.on('download', async (d) => {
    const path = test.info().outputPath(d.suggestedFilename())
    await d.saveAs(path)
    downloads.push(path)
  })
  await page.getByTestId('ai-batch-export').click()
  await expect(page.getByTestId('ai-note')).toContainText('Exported 2 clips', { timeout: 280_000 })
  await expect.poll(() => downloads.length).toBe(2)
  downloads.sort()
  expect(downloads[0]).toMatch(/clip-01-\d+\.mp4$/)
  expect(downloads[1]).toMatch(/clip-02-\d+\.mp4$/)
  for (const f of downloads) {
    const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', f], { encoding: 'utf8' }))
    const v = info.streams.find((s: { codec_type: string }) => s.codec_type === 'video')
    expect(Number(info.format.duration)).toBeGreaterThan(14)
    expect(Number(info.format.duration)).toBeLessThan(62)
    expect([v.width, v.height]).toEqual([720, 1280])
  }

  // The same reasons in Bengali (language switch re-renders in place).
  const en = await page.getByTestId('ai-clip-reason').first().innerText()
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('bn')
  await expect(page.getByTestId('ai-clip-reason').first()).not.toHaveText(en)
  const bn = await page.getByTestId('ai-clip-reason').first().innerText()
  await expect(page.getByTestId('ai-virality').first()).toContainText('হুক')
  expect(bn).not.toBe(en)
  expect(bn).toMatch(/[\u0980-\u09FF]/)
  expect(errors).toEqual([])
})
