// Capture marketing/docs screenshots into docs/assets/screenshots/.
// Usage: npm run build && node scripts/screenshots.mjs
// For a GitHub Pages build: npm run build:pages && BASE_PATH=/ChhobiCut/ node scripts/screenshots.mjs
import { chromium } from '@playwright/test'
import { spawn } from 'node:child_process'
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PORT = Number(process.env.SCREENSHOT_PORT ?? 4188)
const OUT = 'docs/assets/screenshots'
mkdirSync(OUT, { recursive: true })
process.env.NO_PROXY = 'localhost,127.0.0.1'

// BASE_PATH must match the base the dist/ was built with (vite.config.ts reads it for preview too).
const BASE = process.env.BASE_PATH ?? '/'
const server = spawn('node', ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock'], { stdio: 'ignore', env: process.env })
const base = `http://localhost:${PORT}${BASE}`
for (let i = 0; i < 40; i++) {
  try {
    if ((await fetch(base)).ok) break
  } catch {
    /* not up yet */
  }
  await new Promise((r) => setTimeout(r, 250))
}

const only = process.argv[2]
const browser = await chromium.launch()
const shot = async (name, fn, opts = {}) => {
  if (only && !name.includes(only)) return
  const ctx = await browser.newContext({
    viewport: opts.viewport ?? { width: 1440, height: 900 },
    deviceScaleFactor: opts.scale ?? 2,
    colorScheme: opts.light ? 'light' : 'dark',
    isMobile: !!opts.mobile,
    hasTouch: !!opts.mobile,
    // Still frames: animated caption canvases show a full caption line instead of whatever
    // moment the loop happens to be on (often the blank tail between loops).
    reducedMotion: 'reduce',
  })
  const page = await ctx.newPage()
  await page.addInitScript((light) => {
    localStorage.setItem('oc:theme', light ? 'light' : 'dark')
    // The first-run tour would cover the editor.
    localStorage.setItem('oc:tour', 'done')
  }, !!opts.light)
  await page.goto(base)
  await page.addStyleTag({ content: '[role=status]{display:none!important}' })
  await page.waitForTimeout(1200)
  await revealCanvases(page)
  await fn(page)
  await page.screenshot({ path: `${OUT}/${name}.png`, ...(opts.fullPage ? { fullPage: true } : {}) })
  console.log('saved', `${OUT}/${name}.png`)
  await ctx.close()
}

/**
 * Canvases only draw once they scroll into view (IntersectionObserver), so bring every one of
 * them into view (vertically and inside horizontal lanes), then scroll everything back.
 */
const revealCanvases = async (page) => {
  const n = await page.locator('canvas').count()
  for (let i = 0; i < n; i++) {
    await page
      .locator('canvas')
      .nth(i)
      .evaluate((c) => c.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }))
      .catch(() => {})
    await page.waitForTimeout(60)
  }
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('*')) if (el.scrollLeft || el.scrollTop) el.scrollTo({ left: 0, top: 0, behavior: 'instant' })
    window.scrollTo({ left: 0, top: 0, behavior: 'instant' })
  })
  await page.waitForTimeout(300)
}

const openSample = async (page, word = 's6') => {
  await page.getByTestId('open-sample').click()
  await page.locator(`[data-word="${word}"]`).first().waitFor()
  await page.waitForTimeout(800)
  await revealCanvases(page)
  await page.locator(`[data-word="${word}"]`).first().click()
  await page.mouse.move(5, 300)
  await page.waitForTimeout(700)
}

await shot('landing-dark', async (p) => p.waitForTimeout(2200))
await shot('landing-light', async (p) => p.waitForTimeout(2200), { light: true })
await shot('editor-dark', async (p) => openSample(p, 's8'))
await shot('editor-highlight-light', async (p) => {
  await openSample(p, 's16')
  await p.getByTestId('style-highlight').click()
  await p.getByTestId('panel-brand').click()
  await p.waitForTimeout(500)
}, { light: true })
await shot('editor-cuts', async (p) => {
  await openSample(p, 's5')
  await p.getByTestId('panel-cuts').click()
  await p.getByTestId('apply-autocut').click()
  await p.getByTestId('style-beast').click().catch(() => {})
  await p.waitForTimeout(600)
})
await shot('editor-reframe', async (p) => {
  await openSample(p, 's12')
  await p.getByTestId('panel-style').click()
  await p.getByTestId('style-neon').click()
  await p.getByTestId('panel-format').click()
  await p.getByTestId('aspect-1:1').click()
  await p.waitForTimeout(500)
})
await shot('export-dialog', async (p) => {
  await openSample(p, 's8')
  await p.getByTestId('open-export').click()
  await p.getByTestId('export-preset-social-30').click()
  await p.getByRole('radio', { name: '720p' }).click()
  await p.getByTestId('export-start').click()
  await p.getByTestId('export-done').waitFor({ timeout: 120_000 })
  // Keep the rendered MP4 and turn it into a lightweight caption GIF for the README.
  const dl = p.waitForEvent('download')
  await p.getByTestId('download-mp4').click()
  const mp4 = join(tmpdir(), 'chhobicut-sample-export.mp4')
  await (await dl).saveAs(mp4)
  try {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', mp4, '-vf',
      'fps=12,scale=270:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=64:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle',
      `${OUT}/caption-demo.gif`])
    console.log('saved', `${OUT}/caption-demo.gif`)
  } catch {
    console.warn('ffmpeg not found: skipped caption-demo.gif')
  }
  // Back to the settings, the part of the dialog worth showing.
  await p.getByRole('button', { name: 'Export again' }).click()
  await p.getByTestId('export-preset-social-30').click()
  await p.waitForTimeout(800)
})
await shot('editor-ai', async (p) => {
  await openSample(p, 's8')
  await p.getByTestId('panel-ai').click()
  await p.getByTestId('ai-emoji').click()
  await p.getByTestId('ai-emphasis').click()
  // Translation is left out: it needs a one-time model download, which a docs run should not depend on.
  await p.locator('[data-word="s8"]').first().click()
  await p.mouse.move(5, 300)
  await p.waitForTimeout(800)
})
await shot('editor-textedit', async (p) => {
  await openSample(p, 's8')
  await p.getByRole('button', { name: 'Text edit' }).first().click()
  await p.getByTestId('textedit').waitFor()
  await p.getByTestId('te-search').fill('country')
  await p.mouse.move(5, 300)
  await p.waitForTimeout(800)
})
await shot('editor-overlays', async (p) => {
  await openSample(p, 's8')
  await p.getByTestId('panel-style').click()
  await p.getByRole('radio', { name: 'Overlays' }).click()
  await p.getByTestId('sticker-add-🔥').click()
  await p.getByRole('switch', { name: 'Show progress bar' }).check({ force: true }).catch(() => {})
  await p.getByRole('switch', { name: 'Show title' }).check({ force: true }).catch(() => {})
  await p.getByTestId('title-text').fill('3 habits that changed my life').catch(() => {})
  await p.mouse.move(5, 300)
  await p.waitForTimeout(900)
})
await shot('command-palette', async (p) => {
  await openSample(p, 's8')
  await p.keyboard.press('Control+k')
  await p.getByTestId('palette-input').fill('o')
  await p.waitForTimeout(600)
})
await shot('dashboard', async (p) => {
  // Opening the sample saves it as a project; going back shows the dashboard.
  await openSample(p, 's8')
  await p.keyboard.press('Control+k')
  await p.getByTestId('palette-input').fill('back to projects')
  await p.keyboard.press('Enter')
  await p.getByTestId('dashboard').waitFor()
  await p.getByTestId('dashboard').scrollIntoViewIfNeeded()
  await p.waitForTimeout(1200)
})
await shot('mobile-landing', async (p) => p.waitForTimeout(2000), { viewport: { width: 390, height: 844 }, scale: 3, mobile: true })
await shot('mobile-editor', async (p) => openSample(p, 's9'), { viewport: { width: 390, height: 844 }, scale: 3, mobile: true })
await shot('styles-gallery', async (p) => {
  const lane = p.getByRole('region', { name: /vibe/i })
  await lane.scrollIntoViewIfNeeded()
  await p.waitForTimeout(1500)
  await lane.screenshot({ path: `${OUT}/styles-gallery.png` })
})

await browser.close()
server.kill()
