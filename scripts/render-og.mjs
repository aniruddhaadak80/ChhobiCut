// Render the Open Graph / Twitter cards (1200x630 PNG) for every public page into public/og/.
// Run after changing a page title in src/seo/routes.ts:  npm run og
// Uses Playwright's Chromium (like scripts/render-icons.mjs) and the app's own fonts, so Bengali
// and Devanagari titles are shaped correctly. When ImageMagick is installed the PNGs are reduced
// to a 256-colour palette, which keeps each card small (~30-90 kB).
import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, statSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const { ROUTES } = await import(new URL('src/seo/routes.ts', root).href)

const font = (rel) => `data:font/woff2;base64,${readFileSync(new URL(`node_modules/${rel}`, root)).toString('base64')}`
const FONTS = `
@font-face { font-family: 'Display'; font-weight: 200 800; src: url(${font('@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2')}) format('woff2'); }
@font-face { font-family: 'Bengali'; font-weight: 700; src: url(${font('@fontsource/noto-sans-bengali/files/noto-sans-bengali-bengali-700-normal.woff2')}) format('woff2'); }
@font-face { font-family: 'Devanagari'; font-weight: 700; src: url(${font('@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-700-normal.woff2')}) format('woff2'); }
`
const logo = readFileSync(new URL('public/favicon.svg', root), 'utf8')

const CHIPS = {
  en: ['$0 forever', 'AI on your device', 'Nothing uploaded', 'Open source'],
  bn: ['চিরকাল ফ্রি', 'AI আপনার ডিভাইসে', 'আপলোড নেই', 'ওপেন সোর্স'],
  hi: ['हमेशा मुफ़्त', 'AI आपके डिवाइस पर', 'अपलोड नहीं', 'ओपन सोर्स'],
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function card(route) {
  const family = `'Display', ${route.locale === 'bn' ? "'Bengali'," : route.locale === 'hi' ? "'Devanagari'," : ''} sans-serif`
  const size = route.ogTitle.length > 48 ? 76 : 88
  return `<!doctype html><html lang="${route.locale}"><head><meta charset="utf-8"><style>${FONTS}
  * { box-sizing: border-box; margin: 0; }
  body { width: 1200px; height: 630px; background: #0b0b12; color: #f5f5f4; font-family: ${family}; overflow: hidden; position: relative; }
  .glow1 { position: absolute; left: -180px; top: -220px; width: 620px; height: 620px; border-radius: 50%; background: radial-gradient(circle, rgba(250,204,21,.30), rgba(250,204,21,0) 70%); }
  .glow2 { position: absolute; right: -160px; bottom: -260px; width: 680px; height: 680px; border-radius: 50%; background: radial-gradient(circle, rgba(236,72,153,.30), rgba(236,72,153,0) 70%); }
  .wrap { position: absolute; inset: 64px 72px; display: flex; flex-direction: column; }
  .brand { display: flex; align-items: center; gap: 18px; font-size: 34px; font-weight: 700; letter-spacing: -0.02em; }
  .brand svg { width: 64px; height: 64px; }
  .grad { background: linear-gradient(90deg, #facc15, #f97316, #ec4899); -webkit-background-clip: text; color: transparent; }
  h1 { margin-top: 56px; font-size: ${size}px; line-height: 1.04; font-weight: 800; letter-spacing: -0.035em; max-width: 1000px; }
  .chips { margin-top: auto; display: flex; gap: 14px; flex-wrap: wrap; }
  .chip { font-size: 26px; font-weight: 700; padding: 12px 22px; border-radius: 999px; border: 2px solid rgba(245,245,244,.25); }
  .bn { margin-left: 6px; font-family: 'Bengali', 'Display', sans-serif; font-size: 22px; font-weight: 700; color: rgba(245,245,244,.62); letter-spacing: 0; }
  .chip.sun { background: #facc15; color: #0b0b12; border-color: #facc15; }
  </style></head><body>
  <div class="glow1"></div><div class="glow2"></div>
  <div class="wrap">
    <div class="brand">${logo.replace('<svg ', '<svg aria-hidden="true" ')}<span>Chhobi<span class="grad">Cut</span></span><span class="bn">ছবিকাট · local-first AI video editor</span></div>
    <h1>${esc(route.ogTitle.replace(/^ChhobiCut:\s*/, ''))}</h1>
    <div class="chips">${CHIPS[route.locale].map((c, i) => `<span class="chip${i === 0 ? ' sun' : ''}">${esc(c)}</span>`).join('')}</div>
  </div></body></html>`
}

const outDir = new URL('public/og/', root)
mkdirSync(outDir, { recursive: true })
let magick = true
try {
  execFileSync('magick', ['-version'], { stdio: 'ignore' })
} catch {
  magick = false
}

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } })
for (const route of ROUTES) {
  await page.setContent(card(route), { waitUntil: 'load' })
  await page.evaluate(() => document.fonts.ready)
  const path = new URL(route.ogImage, outDir).pathname
  await page.screenshot({ path, type: 'png' })
  if (magick) execFileSync('magick', [path, '-strip', '-colors', '256', '-define', 'png:compression-level=9', `PNG8:${path}`])
  console.log(`${route.ogImage}  ${(statSync(path).size / 1024).toFixed(0)} kB`)
}
await browser.close()
