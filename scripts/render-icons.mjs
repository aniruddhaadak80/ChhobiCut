// Rasterise public/favicon.svg into the PWA / Apple PNG icons using Playwright's Chromium.
// The maskable icon puts the mark inside the 80% safe zone on a full-bleed background, so Android
// can crop it to any shape without cutting the letter.  Run: npm run icons
import { chromium } from '@playwright/test'
import { readFileSync } from 'node:fs'

const svg = readFileSync(new URL('../public/favicon.svg', import.meta.url), 'utf8')
const sized = (px) => svg.replace('<svg ', `<svg style="width:${px}px;height:${px}px;display:block" `)
const browser = await chromium.launch()
const page = await browser.newPage()

for (const [size, name] of [[512, 'icon-512.png'], [192, 'icon-192.png'], [180, 'apple-touch-icon.png'], [32, 'favicon-32.png']]) {
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(`<html><body style="margin:0;background:transparent">${sized(size)}</body></html>`)
  await page.screenshot({ path: new URL(`../public/${name}`, import.meta.url).pathname, omitBackground: true })
}

const m = 512
await page.setViewportSize({ width: m, height: m })
await page.setContent(
  `<html><body style="margin:0;width:${m}px;height:${m}px;display:grid;place-items:center;background:#0B0B12">${sized(Math.round(m * 0.78))}</body></html>`,
)
await page.screenshot({ path: new URL('../public/icon-maskable-512.png', import.meta.url).pathname })

await browser.close()
console.log('icons written')
