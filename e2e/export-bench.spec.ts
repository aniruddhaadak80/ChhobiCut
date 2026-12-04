import { expect, test } from '@playwright/test'

/**
 * Export benchmark on the bundled 11 s sample (960x540 → 1080x1920 9:16, captions on).
 * Opt-in: `BENCH=1 npx playwright test export-bench`. Prints one JSON line per run.
 */
test.skip(!process.env.BENCH, 'set BENCH=1 to run the export benchmark')
test.setTimeout(600_000)

const RUNS = Number(process.env.BENCH_RUNS ?? 2)
const CASES: { res: '720p' | '1080p'; fps: '30' | '60' }[] = [
  { res: '1080p', fps: '30' },
  { res: '720p', fps: '30' },
]

for (const c of CASES) {
  test(`bench export ${c.res}@${c.fps}`, async ({ page }) => {
    await page.goto('./')
    await page.getByTestId('open-sample').click()
    await expect(page.getByTestId('preview-canvas')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('transcript')).toBeVisible()
    await page.waitForTimeout(1500)
    const times: number[] = []
    let label = ''
    await page.getByTestId('open-export').click()
    for (let r = 0; r < RUNS; r++) {
      await page.getByRole('radio', { name: c.res }).click()
      await page.getByRole('radio', { name: c.fps, exact: true }).click()
      const t0 = Date.now()
      await page.getByTestId('export-start').click()
      const done = page.getByTestId('export-done')
      await expect(done).toBeVisible({ timeout: 500_000 })
      const wall = Date.now() - t0
      label = (await done.textContent()) ?? ''
      const m = label.match(/([\d.]+)s/)
      times.push(m ? Number(m[1]) * 1000 : wall)
      await page.getByRole('button', { name: 'Export again' }).click()
      await page.waitForTimeout(500)
    }
    console.log(JSON.stringify({ bench: `${c.res}@${c.fps}`, ms: times, best: Math.min(...times), label: label.trim() }))
  })
}
