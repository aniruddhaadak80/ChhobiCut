import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { skipTour } from './helpers'

test.setTimeout(300_000)
test.beforeEach(({ page }) => skipTour(page))

const DIR = 'test-results/vision-media'
const run = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' })

/**
 * 24 s, 640x360, four shots: blue sky (0–6 s), a face sliding over grey (6–12 s), one second of
 * black (12–13 s), then an orange shot with a moving white box (13–24 s). Plus a tone and an SRT.
 */
function shotsClip(): { video: string; srt: string } {
  const video = join(DIR, 'shots.mp4')
  const srt = join(DIR, 'shots.srt')
  mkdirSync(DIR, { recursive: true })
  if (!existsSync(video))
    run([
      '-f', 'lavfi', '-i', 'color=c=0x2a5bd7:s=640x360:r=30:d=6',
      '-f', 'lavfi', '-i', 'color=c=0x555555:s=640x360:r=30:d=6',
      '-loop', '1', '-framerate', '30', '-t', '6', '-i', 'e2e/fixtures/face.jpg',
      '-f', 'lavfi', '-i', 'color=c=black:s=640x360:r=30:d=1',
      '-f', 'lavfi', '-i', 'color=c=0xe0782a:s=640x360:r=30:d=11',
      '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=24',
      '-filter_complex',
      "[1][2]overlay=x='40+60*t':y=68:shortest=1[face];" +
        "[4]drawbox=x='mod(t*80,560)':y=140:w=80:h=80:color=white:t=fill[box];" +
        '[0][face][3][box]concat=n=4:v=1:a=0,format=yuv420p[v]',
      '-map', '[v]', '-map', '5:a', '-t', '24',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-profile:v', 'baseline', '-g', '15', '-c:a', 'aac', video,
    ])
  if (!existsSync(srt))
    writeFileSync(
      srt,
      [
        '1\n00:00:01,000 --> 00:00:04,000\nLook at this blue sky right here.\n',
        '2\n00:00:07,000 --> 00:00:11,000\nHere is the secret nobody tells you about faces.\n',
        '3\n00:00:14,000 --> 00:00:22,000\nThe orange box keeps moving across the frame every second.\n',
      ].join('\n'),
    )
  return { video, srt }
}

function watch(page: Page) {
  const errors: string[] = []
  const external: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (!['localhost', '127.0.0.1'].includes(u.hostname) && !u.protocol.startsWith('blob') && !u.protocol.startsWith('data')) external.push(r.url())
  })
  return { errors, external }
}

async function openVision(page: Page) {
  const { video, srt } = shotsClip()
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles(video)
  await page.getByTestId('import-captions').setInputFiles(srt)
  await expect(page.getByTestId('transcript')).toContainText('blue sky')
  await page.getByTestId('panel-vision').click()
  await expect(page.getByTestId('vision-panel')).toBeVisible()
}

test('vision: shots, black frames, highlights, critic and subject reframe, fully offline', async ({ page }) => {
  const { errors, external } = watch(page)
  await openVision(page)
  // Model-free path: no search index, so nothing is downloaded.
  const searchToggle = page.getByTestId('vision-search-toggle').locator('input')
  if (await searchToggle.isChecked()) await page.getByTestId('vision-search-toggle').locator('label').click()
  await expect(searchToggle).not.toBeChecked()

  await page.getByTestId('vision-analyze').click()
  await expect(page.getByTestId('vision-note')).toContainText('Analyzed 1', { timeout: 120_000 })
  const summary = await page.getByTestId('vision-shots-summary').innerText()
  const shots = Number(summary.match(/(\d+) shots/)?.[1])
  const blacks = Number(summary.match(/(\d+) black/)?.[1])
  expect(shots).toBeGreaterThanOrEqual(3)
  expect(shots).toBeLessThanOrEqual(6)
  expect(blacks).toBe(1)
  await expect(page.getByTestId('vision-marker').first()).toBeAttached()

  // Remove the black second: one cut appears in the edit.
  await page.getByTestId('vision-remove-black').click()
  await expect(page.getByTestId('vision-note')).toContainText('Removed 1')

  // Highlights from motion, novelty, words and audio.
  await page.getByTestId('vision-highlights').click()
  await expect(page.getByTestId('vision-hl').first()).toBeVisible()

  // Critic over the composed frames around the cut.
  await page.getByTestId('vision-critic').click()
  await expect(page.getByTestId('vision-note')).toContainText(/item\(s\) to review|No issues found/, { timeout: 120_000 })

  // Subject-aware reframe (face in shot 2, moving box in shot 4) and caption avoidance.
  await page.getByTestId('vision-reframe').click()
  await expect(page.getByTestId('vision-note')).toContainText('Following the subject', { timeout: 120_000 })
  const pct = Number((await page.getByTestId('vision-note').innerText()).match(/(\d+)%/)?.[1])
  expect(pct).toBeGreaterThanOrEqual(40)
  await page.getByTestId('vision-avoid').click()
  await expect(page.getByTestId('vision-note')).toContainText(/Captions (moved|already)/, { timeout: 60_000 })

  // VISION_SHOTS=1 refreshes the README / docs screenshot.
  if (process.env.VISION_SHOTS) await page.screenshot({ path: 'docs/assets/screenshots/vision-panel.png' })
  const axe = await new AxeBuilder({ page }).include('[data-testid="vision-panel"]').analyze()
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([])
  expect(external).toEqual([])
  expect(errors).toEqual([])
})

test('vision: panel works on a phone in light mode', async ({ page }) => {
  const { errors } = watch(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => localStorage.setItem('oc:theme', 'light'))
  const { video } = shotsClip()
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles(video)
  await page.getByTestId('sheet-tab-vision').click()
  await expect(page.getByTestId('vision-panel')).toBeVisible()
  await expect(page.getByTestId('vision-analyze')).toBeEnabled()
  const axe = await new AxeBuilder({ page }).include('[data-testid="vision-panel"]').analyze()
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([])
  expect(errors).toEqual([])
})

// Downloads CLIP (~150 MB) from Hugging Face: opt in with VISION_E2E_MODELS=1.
test('vision: semantic search finds the face and drops it on the timeline', async ({ page }) => {
  test.skip(!process.env.VISION_E2E_MODELS, 'set VISION_E2E_MODELS=1 to download CLIP')
  test.setTimeout(900_000)
  const { errors } = watch(page)
  await openVision(page)
  const searchToggle = page.getByTestId('vision-search-toggle').locator('input')
  if (!(await searchToggle.isChecked())) await page.getByTestId('vision-search-toggle').locator('label').click()
  await page.getByTestId('vision-analyze').click()
  await expect(page.getByTestId('vision-note')).toContainText('Analyzed 1', { timeout: 800_000 })
  await expect(page.getByTestId('vision-status')).toContainText(/[1-9]\d* frames indexed/)

  await page.getByTestId('vision-query').fill("a photo of a person's face")
  await page.getByTestId('vision-search').click()
  const first = page.getByTestId('vision-hit').first()
  await expect(first).toBeVisible({ timeout: 120_000 })
  const label = (await first.locator('button').last().getAttribute('aria-label')) ?? ''
  const [m, s] = (label.match(/at (\d+):(\d+)/) ?? []).slice(1).map(Number)
  const t = m * 60 + s
  expect(t).toBeGreaterThanOrEqual(5)
  expect(t).toBeLessThanOrEqual(12)

  // Drag the result onto the timeline: a B-roll clip appears on the lane.
  await first.dragTo(page.getByTestId('timeline'), { targetPosition: { x: 200, y: 40 } })
  await expect(page.getByTestId('broll-lane-clip')).toHaveCount(1)
  // And the keyboard path: add at the playhead.
  await page.getByTestId('vision-hit-add').first().click()
  await expect(page.getByTestId('broll-lane-clip')).toHaveCount(2)
  expect(errors.filter((e) => !/onnxruntime|WebGPU|powerPreference/i.test(e))).toEqual([])
})
