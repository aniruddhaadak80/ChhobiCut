import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { skipTour } from './helpers'

/** Multi-track timeline: tracks, clips, split, move, lock, keyframes, transitions, sequences, undo, project file, lossless cut. */

test.beforeEach(({ page }) => skipTour(page))

async function openTracks(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && !/favicon|ERR_|net::/.test(m.text()) && errors.push(m.text()))
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toContainText('Americans')
  await page.getByTestId('timeline-view-tracks').click()
  await expect(page.getByTestId('nle-tracks')).toBeVisible()
  return errors
}

const clips = (page: Page) => page.getByTestId('nle-clip')

async function seekTracks(page: Page, seconds: number) {
  const ruler = page.getByTestId('nle-ruler')
  const box = (await ruler.boundingBox())!
  // 60 px per second at the default zoom.
  await page.mouse.click(box.x + seconds * 60, box.y + box.height / 2)
}

test('multi-track edit: text layer, split, move, lock, keyframes, transition, 9:16 short, undo', async ({ page }) => {
  const errors = await openTracks(page)
  // Default timeline: the main edit on V1 with its audio on A1; classic preview still in charge.
  await expect(page.getByTestId('nle-track')).toHaveCount(2)
  await expect(clips(page)).toHaveCount(2)
  await expect(page.getByTestId('preview-canvas')).toBeVisible()

  // Add a title at 1 s: a new text track appears and the multi-track compositor takes over.
  await seekTracks(page, 1)
  await page.getByTestId('nle-add-text').click()
  await expect(page.getByTestId('nle-track')).toHaveCount(3)
  await expect(page.getByTestId('nle-preview-canvas')).toBeVisible()
  const title = page.locator('[data-testid="nle-clip"][data-source="text"]')
  await expect(title).toHaveAttribute('data-start', '1.000')

  // Split everything at 4 s: main video and its linked audio split together (text clip ends at 4 s).
  // Clicking an empty spot of a lane clears the selection, so the split applies to every track.
  const textLane = page.locator('[data-testid="nle-track"][data-kind="text"] [role="list"]')
  // Before the title (1 s = 60 px) so the spot is on screen even when the inspector narrows the lanes.
  const lane = (await textLane.boundingBox())!
  await textLane.click({ position: { x: 20, y: lane.height / 2 } })
  await expect(page.getByTestId('nle-inspector')).toContainText('Select a clip')
  await seekTracks(page, 4)
  await page.getByTestId('nle-split').click()
  await expect(page.locator('[data-testid="nle-clip"][data-source="main"]')).toHaveCount(4)

  // Drag the title 1 s to the right (snapping may land it on an edit point nearby).
  const box = (await title.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2, { steps: 4 })
  await page.mouse.move(box.x + box.width / 2 + 62, box.y + box.height / 2, { steps: 4 })
  await page.mouse.up()
  const moved = Number(await title.getAttribute('data-start'))
  expect(moved).toBeGreaterThan(1.5)

  // Lock the text track: dragging does nothing.
  const textTrack = page.locator('[data-testid="nle-track"][data-kind="text"]')
  await textTrack.getByTestId('nle-track-lock').click()
  await expect(textTrack.getByTestId('nle-track-lock')).toHaveAttribute('aria-pressed', 'true')
  const b2 = (await title.boundingBox())!
  await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2)
  await page.mouse.down()
  await page.mouse.move(b2.x + b2.width / 2 + 120, b2.y + b2.height / 2, { steps: 5 })
  await page.mouse.up()
  await expect(title).toHaveAttribute('data-start', moved.toFixed(3))
  await textTrack.getByTestId('nle-track-lock').click()

  // Keyframes: opacity 0 at the clip start, 1 a second later.
  await title.click()
  const inspector = page.getByTestId('nle-clip-inspector')
  await expect(inspector).toBeVisible()
  await seekTracks(page, moved + 0.01)
  await inspector.getByTestId('nle-prop-opacity').press('Home')
  await inspector.getByTestId('nle-kf-opacity').click()
  await expect(inspector.getByTestId('nle-kf-opacity')).toHaveAttribute('aria-pressed', 'true')
  await seekTracks(page, moved + 1)
  await expect(inspector.getByTestId('nle-kf-opacity')).toHaveAttribute('aria-pressed', 'false')
  await inspector.getByTestId('nle-kf-opacity').click()
  await inspector.getByTestId('nle-prop-opacity').press('End')
  await expect(inspector.getByTestId('nle-kf-opacity')).toHaveAttribute('aria-pressed', 'true')
  await expect(inspector.getByTestId('nle-easing')).toBeVisible()
  await inspector.getByTestId('nle-easing').selectOption('ease-out')

  // Transition into the title.
  await inspector.getByTestId('nle-transition').selectOption('zoom')
  await expect(inspector.getByTestId('nle-transition')).toHaveValue('zoom')

  // The preview draws the composed frame (not blank).
  const canvas = page.getByTestId('nle-preview-canvas')
  const lit = await canvas.evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    let sum = 0
    for (let i = 0; i < d.length; i += 4 * 97) sum += d[i] + d[i + 1] + d[i + 2]
    return sum
  })
  expect(lit).toBeGreaterThan(0)
  // NLE_SHOTS=1 refreshes the README / docs screenshot.
  if (process.env.NLE_SHOTS) await page.screenshot({ path: 'docs/assets/screenshots/editor-tracks.png' })

  // A 9:16 short sharing the media: portrait frame, both sequences listed.
  await page.getByTestId('nle-new-short').click()
  await expect(page.getByTestId('nle-sequence').locator('option')).toHaveCount(2)
  await expect.poll(async () => canvas.evaluate((c: HTMLCanvasElement) => c.height > c.width)).toBe(true)
  await expect(clips(page)).toHaveCount(5)

  // Undo removes the short again; redo brings it back.
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByTestId('nle-sequence').locator('option')).toHaveCount(1)
  await page.getByRole('button', { name: 'Redo' }).click()
  await expect(page.getByTestId('nle-sequence').locator('option')).toHaveCount(2)

  // Save the project file: versioned, pretty, diff-friendly JSON that reopens.
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('nle-save-project').click()])
  const text = readFileSync((await download.path())!, 'utf8')
  const file = JSON.parse(text)
  expect(file.format).toBe('chhobicut.project')
  expect(file.version).toBe(2)
  expect(file.project.timeline.sequences.length).toBe(2)
  expect(text.split('\n').length).toBeGreaterThan(50)

  // Delete with ripple from the keyboard.
  await title.focus()
  const before = await clips(page).count()
  await page.keyboard.press('Shift+Delete')
  await expect(clips(page)).toHaveCount(before - 1)

  expect(errors).toEqual([])
})

test('lossless trim: keyframe warning, snap, export without re-encoding, chapters', async ({ page }) => {
  const errors = await openTracks(page)
  await page.getByTestId('nle-open-lossless').click()
  const dialog = page.getByTestId('lossless-dialog')
  await expect(dialog).toBeVisible()
  await expect(page.getByTestId('lossless-info')).toBeVisible({ timeout: 30_000 })
  const keyframes = Number(await page.getByTestId('lossless-info').getAttribute('data-keyframes'))
  expect(keyframes).toBeGreaterThan(0)
  const seg = page.getByTestId('lossless-segment')
  await expect(seg).toHaveCount(1)
  await expect(seg.getByTestId('lossless-ok')).toBeVisible()

  // A start between keyframes warns, and snapping fixes it.
  await seg.getByTestId('lossless-start').fill('1.37')
  await seg.getByTestId('lossless-end').fill('6')
  await expect(seg.getByTestId('lossless-warning')).toBeVisible()
  if (process.env.NLE_SHOTS) await page.screenshot({ path: 'docs/assets/screenshots/lossless-cut.png' })
  await seg.getByTestId('lossless-snap').click()
  await expect(seg.getByTestId('lossless-warning')).toHaveCount(0)
  const start = Number(await seg.getByTestId('lossless-start').inputValue())

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('lossless-export').click()])
  expect(download.suggestedFilename()).toMatch(/-lossless\.(mp4|mov|mkv|webm)$/)
  const bytes = readFileSync((await download.path())!)
  const original = (await (await page.request.get('sample/sample.mp4')).body()).length
  expect(bytes.length).toBeGreaterThan(1000)
  expect(bytes.length).toBeLessThan(original)

  // The trimmed file plays for about (end - start) seconds.
  const duration = await page.evaluate(async (b64) => {
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    const v = document.createElement('video')
    v.muted = true
    v.src = URL.createObjectURL(new Blob([bin], { type: 'video/mp4' }))
    await new Promise((r, j) => {
      v.onloadedmetadata = r
      v.onerror = j
    })
    return v.duration
  }, bytes.toString('base64'))
  expect(duration).toBeGreaterThan(6 - start - 0.6)
  expect(duration).toBeLessThan(6 - start + 0.6)

  // Chapters as WebVTT.
  const [vtt] = await Promise.all([page.waitForEvent('download'), page.getByTestId('lossless-chapters-vtt').click()])
  expect(readFileSync((await vtt.path())!, 'utf8')).toMatch(/^WEBVTT\n\n1\n00:00:00\.000 --> /)
  expect(errors).toEqual([])
})
