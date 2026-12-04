// Record the animated README demo (docs/assets/demo.gif) from the real app.
// Usage: npm run build && node scripts/demo-gif.mjs
// Needs Playwright's Chromium (npx playwright install chromium) or CHROMIUM_PATH, plus ffmpeg on PATH.
// The GIF is capped under 5 MB; if it comes out bigger, lower FPS or WIDTH below.
import { chromium } from '@playwright/test'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, statSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PORT = 4189
const OUT = 'docs/assets/demo.gif'
const FPS = Number(process.env.GIF_FPS ?? 8)
const WIDTH = Number(process.env.GIF_WIDTH ?? 800)
const VIEW = { width: 1280, height: 800 }
process.env.NO_PROXY = 'localhost,127.0.0.1'

const BASE = process.env.BASE_PATH ?? '/'
const server = spawn('node', ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'ignore', env: process.env })
const base = `http://localhost:${PORT}${BASE}`
for (let i = 0; i < 60; i++) {
  try {
    if ((await fetch(base)).ok) break
  } catch {
    /* not up yet */
  }
  await new Promise((r) => setTimeout(r, 250))
}

const videoDir = mkdtempSync(join(tmpdir(), 'oc-demo-'))
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
const ctx = await browser.newContext({ viewport: VIEW, colorScheme: 'dark', recordVideo: { dir: videoDir, size: VIEW } })
const page = await ctx.newPage()
await page.addInitScript(() => {
  localStorage.setItem('oc:theme', 'dark')
  localStorage.setItem('oc:tour', 'done')
})
const wait = (ms) => page.waitForTimeout(ms)
const tryClick = async (testId) => page.getByTestId(testId).first().click({ timeout: 4000 }).catch(() => {})
// Clicking a transcript word seeks there, so the preview always shows a caption line.
const seekWord = async (id) => {
  await page.locator(`[data-word="${id}"]`).first().click({ timeout: 4000 }).catch(() => {})
  await page.mouse.move(5, 400)
}

try {
  await page.goto(base)
  await page.addStyleTag({ content: '[role=status]{display:none!important}' })
  await wait(2500) // landing hero with the live caption demo

  await page.getByTestId('open-sample').click()
  await page.locator('[data-word="s1"]').first().waitFor({ timeout: 60_000 })
  await wait(800)
  await page.mouse.move(5, 400)
  await tryClick('play-toggle')
  await wait(3000) // captions animating word by word

  for (const [style, word] of [['style-beast', 's4'], ['style-neon', 's9'], ['style-highlight', 's14']]) {
    await tryClick('panel-style')
    await tryClick(style)
    await seekWord(word)
    await wait(2000)
  }

  await tryClick('panel-cuts')
  await tryClick('apply-autocut')
  await seekWord('s8')
  await wait(1800)

  await tryClick('panel-format')
  await tryClick('aspect-9:16')
  await seekWord('s12')
  await wait(1800)

  await tryClick('play-toggle')
  await tryClick('open-export')
  await tryClick('export-preset-social-30')
  await wait(2200)
} finally {
  await ctx.close() // flushes the .webm
  await browser.close()
  server.kill()
}

const webm = readdirSync(videoDir).find((f) => f.endsWith('.webm'))
if (!webm) throw new Error('No recording produced')
const src = join(videoDir, webm)
const tmpGif = join(videoDir, 'demo.gif')
// Skip the first blank frames, then a two-pass palette for a small, clean GIF.
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '0.6', '-i', src, '-vf',
  `fps=${FPS},scale=${WIDTH}:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`,
  tmpGif])
copyFileSync(tmpGif, OUT)
const mb = statSync(OUT).size / 1e6
console.log(`saved ${OUT} (${mb.toFixed(2)} MB)`)
if (mb > 5) console.warn('Over 5 MB: rerun with a lower GIF_FPS or GIF_WIDTH')
