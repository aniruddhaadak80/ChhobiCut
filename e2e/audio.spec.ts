import { expect, test, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { skipTour } from './helpers'

/** Pro audio: on-device noise removal, loudness normalisation, music bed with ducking, A/B preview. */
test.setTimeout(240_000)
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

async function openSample(page: Page) {
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })
}

const toggle = (page: Page, section: string) => page.getByTestId(section).locator('label').first().click()

/** A 2 s 16-bit mono WAV "song" for the upload path. */
function wavFile(): string {
  const sr = 22050
  const n = sr * 2
  const b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0)
  b.writeUInt32LE(36 + n * 2, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(sr, 24)
  b.writeUInt32LE(sr * 2, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 330 * i) / sr)), 44 + i * 2)
  const p = join(mkdtempSync(join(tmpdir(), 'oc-audio-')), 'my song.wav')
  writeFileSync(p, b)
  return p
}

test('noise removal runs on-device (self-hosted RNNoise), loudness meter and A/B preview', async ({ page }) => {
  const { errors, external } = watch(page)
  await openSample(page)
  await page.getByTestId('panel-audio').click()
  await expect(page.getByTestId('audio-panel')).toBeVisible()

  await toggle(page, 'audio-denoise')
  await expect(page.getByRole('slider', { name: 'Strength' })).toBeVisible()
  await expect(page.getByTestId('audio-denoise-status')).toHaveAttribute('data-state', 'ready', { timeout: 90_000 })
  await expect(page.getByTestId('audio-denoise-status')).toContainText('Noise removed')

  // Loudness: -14 LUFS shows the measured level of the voice and the gain it needs.
  await page.getByTestId('audio-loudness').getByRole('radio', { name: '−14 LUFS' }).click()
  await expect(page.getByTestId('audio-measured')).toContainText(/LUFS → [+−-]?\d/, { timeout: 30_000 })

  // A/B: processed (B) takes the voice into WebAudio, original (A) hands it back to the video.
  await expect(page.getByTestId('audio-ab')).toBeVisible()
  await page.getByTestId('play-toggle').click()
  await page.waitForTimeout(800)
  expect(await page.evaluate(() => document.querySelector('video')?.volume)).toBe(0)
  await page.getByTestId('audio-ab').getByRole('radio', { name: 'A · Original' }).click()
  await page.waitForTimeout(300)
  expect(await page.evaluate(() => document.querySelector('video')?.volume)).toBe(1)
  await page.getByTestId('audio-ab').getByRole('radio', { name: 'B · Processed' }).click()
  await page.waitForTimeout(300)
  expect(await page.evaluate(() => document.querySelector('video')?.volume)).toBe(0)
  await page.evaluate(() => document.querySelector('video')?.pause())

  // The wasm came from our own origin.
  expect(external).toEqual([])
  expect(errors).toEqual([])
})

test('music bed: built-in tracks, upload, ducking and fades', async ({ page }) => {
  const { errors } = watch(page)
  await openSample(page)
  await page.getByTestId('panel-audio').click()
  await toggle(page, 'audio-music')
  await expect(page.getByTestId('audio-bed-lofi')).toHaveAttribute('aria-checked', 'true')
  await page.getByTestId('audio-bed-upbeat').click()
  await expect(page.getByTestId('audio-bed-upbeat')).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByRole('slider', { name: 'Music volume' })).toBeVisible()
  await expect(page.getByRole('slider', { name: 'Duck depth' })).toBeVisible()
  await expect(page.getByText('Uses the transcript')).toBeVisible()
  await expect(page.getByRole('slider', { name: 'Fade in' })).toBeVisible()

  await page.getByTestId('audio-music-file').setInputFiles(wavFile())
  await expect(page.getByTestId('audio-music-upload')).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByTestId('audio-music-upload')).toContainText('my song.wav')

  // Ducking off hides its depth; undo brings it back (single undo step).
  await page.getByTestId('audio-music').getByText('Auto-duck under speech').click()
  await expect(page.getByRole('slider', { name: 'Duck depth' })).toHaveCount(0)
  // (Editor shortcuts ignore focused inputs, so leave the switch first.)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('Control+z')
  await expect(page.getByRole('slider', { name: 'Duck depth' })).toBeVisible()
  expect(errors).toEqual([])
})

test('command palette: one-click voice enhance and Audio panel shortcut', async ({ page }) => {
  const { errors } = watch(page)
  await openSample(page)
  await page.keyboard.press('Control+k')
  await page.getByTestId('palette-input').fill('enhance voice')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('audio-panel')).toBeVisible()
  await expect(page.getByTestId('audio-denoise').locator('input[type="checkbox"]')).toBeChecked()
  await expect(page.getByTestId('audio-loudness').getByRole('radio', { name: '−14 LUFS' })).toHaveAttribute('aria-checked', 'true')
  // Number key 6 opens the Audio panel.
  await page.getByTestId('panel-style').click()
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('6')
  await expect(page.getByTestId('audio-panel')).toBeVisible()
  expect(errors).toEqual([])
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('Audio opens in the bottom sheet', async ({ page }) => {
    const { errors } = watch(page)
    await openSample(page)
    await page.getByTestId('sheet-tab-audio').click()
    await expect(page.getByTestId('bottom-sheet')).toBeVisible()
    await expect(page.getByTestId('bottom-sheet').getByTestId('audio-panel')).toBeVisible()
    await page.getByTestId('bottom-sheet').getByTestId('audio-enhance').click()
    await expect(page.getByTestId('audio-denoise').locator('input[type="checkbox"]')).toBeChecked()
    await page.screenshot({ path: 'test-results/audio-mobile.png' })
    expect(errors).toEqual([])
  })
})
