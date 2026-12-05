import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { skipTour } from './helpers'

test.setTimeout(180_000)
test.beforeEach(({ page }) => skipTour(page))

async function openEditor(page: Page) {
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles('e2e/fixtures/tiny.mp4')
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await page.getByTestId('import-captions').setInputFiles('e2e/fixtures/tiny.srt')
  await expect(page.getByTestId('transcript')).toContainText('ChhobiCut')
}

async function download(page: Page, testId: string): Promise<{ name: string; text: string }> {
  const dl = page.waitForEvent('download')
  await page.getByTestId(testId).click()
  const file = await dl
  const path = await file.path()
  return { name: file.suggestedFilename(), text: readFileSync(path!, 'utf8') }
}

test('export dialog: NLE timelines, chapters and OTIO re-import download and apply', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await openEditor(page)
  await page.getByTestId('open-export').click()
  await expect(page.getByTestId('interop-section')).toBeVisible()

  const fcp = await download(page, 'export-fcpxml')
  expect(fcp.name).toMatch(/\.fcpxml$/)
  expect(fcp.text).toContain('<fcpxml version="1.10">')
  expect(fcp.text).toContain('<asset-clip')

  const xml = await download(page, 'export-xmeml')
  expect(xml.name).toMatch(/\.xml$/)
  expect(xml.text).toContain('<xmeml version="4">')

  const edl = await download(page, 'export-edl')
  expect(edl.name).toMatch(/\.edl$/)
  expect(edl.text).toMatch(/^TITLE: /)
  expect(edl.text).toContain('FCM: NON-DROP FRAME')

  await page.getByTestId('interop-fps').selectOption('25')
  const otio = await download(page, 'export-otio')
  expect(otio.name).toMatch(/\.otio$/)
  const doc = JSON.parse(otio.text)
  expect(doc.OTIO_SCHEMA).toBe('Timeline.1')
  expect(doc.global_start_time.rate).toBe(25)
  expect(doc.metadata.chhobicut.provenance.claim_generator).toMatch(/^ChhobiCut\//)

  const yt = await download(page, 'export-chapters-youtube')
  expect(yt.text).toMatch(/^0:00 /)

  // Re-import a trimmed OTIO: keep only the first second of the first clip.
  const clip = doc.tracks.children[0].children[0]
  clip.source_range.duration.value = 25
  doc.tracks.children[0].children = [clip]
  doc.tracks.children = [doc.tracks.children[0]]
  await page.getByTestId('interop-import-input').setInputFiles({
    name: 'trimmed.otio',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(doc)),
  })
  await expect(page.getByText(/Imported 1 clips/)).toBeVisible()
  expect(errors).toEqual([])
})

test('MP4 export carries Content Credentials and the manifest downloads', async ({ page }) => {
  await openEditor(page)
  await page.getByTestId('open-export').click()
  await expect(page.getByTestId('export-trust')).toContainText('Content Credentials')
  await page.getByText('Visible “AI-edited” badge').click()
  await page.getByRole('radio', { name: '720p' }).click()
  await page.getByTestId('export-start').click()
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 150_000 })

  const dl = page.waitForEvent('download')
  await page.getByTestId('download-mp4').click()
  const video = readFileSync((await (await dl).path())!)
  const manifest = await download(page, 'download-manifest')
  expect(manifest.name).toMatch(/\.mp4\.c2pa\.json$/)
  const m = JSON.parse(manifest.text)
  expect(m.schema).toBe('chhobicut.provenance/1')
  expect(m.assertions[1].data.visibleBadge).toBe(true)
  expect(m.hash.scope).toBe('file-before-provenance-box')
  // The same manifest is embedded at the end of the MP4 in our uuid box.
  const tail = video.subarray(video.length - Buffer.byteLength(JSON.stringify(m)) - 24)
  expect(tail.subarray(4, 8).toString('latin1')).toBe('uuid')
  expect(JSON.parse(tail.subarray(24).toString('utf8')).instance_id).toBe(m.instance_id)
})

test('consent registry opens from the palette and the voice button is labelled', async ({ page }) => {
  await openEditor(page)
  const voice = page.getByTestId('voice-button')
  await expect(voice).toBeVisible()
  await expect(voice).toHaveAttribute('aria-keyshortcuts', 'V')
  await page.keyboard.press('Control+k')
  await page.keyboard.type('consent')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('consent-registry')).toBeVisible()
  await expect(page.getByTestId('consent-registry')).toContainText('No consents recorded yet.')
  // Dialog is a native <dialog> (implicit role, no role attribute), so match the open element.
  const axe = await new AxeBuilder({ page }).include('dialog[open]').analyze()
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([])
})
