import { chromium } from '@playwright/test'
const base = process.argv[2]
const out = process.argv[3]
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
await page.addInitScript(() => { localStorage.setItem('oc:tour', 'done'); localStorage.setItem('oc:theme', 'dark') })
await page.route(/^http:\/\/(localhost|127\.0\.0\.1):(11434|1234)\//, async (route) => {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' }
  const req = route.request()
  if (!req.url().includes(':11434')) return route.abort('connectionrefused')
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
  if (req.url().endsWith('/api/tags')) return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ models: [{ name: 'qwen2.5:1.5b' }, { name: 'qwen2.5:0.5b' }] }) })
  const body = req.postDataJSON()
  const sys = body.messages[0].content
  let content
  if (sys.includes('Director')) content = JSON.stringify({ reply: 'Tightening the pacing and making it a vertical short.', tasks: [{ role: 'editor', instruction: 'remove the pauses and filler words' }, { role: 'colorist', instruction: 'vertical 9:16 with punch-in zooms' }, { role: 'captioner', instruction: 'neon captions' }] })
  else if (sys.includes('You are the editor')) content = JSON.stringify({ calls: [{ tool: 'cut_silences', args: { min_gap_sec: 0.4 }, reason: 'Pauses over 0.4 s slow the hook down' }, { tool: 'remove_fillers', args: {}, reason: 'Fillers break the rhythm' }] })
  else if (sys.includes('You are the colorist')) content = JSON.stringify({ calls: [{ tool: 'reframe', args: { aspect: '9:16' }, reason: 'Shorts and Reels are vertical' }, { tool: 'auto_zoom', args: { intensity: 0.6 }, reason: 'Punch in on the key line' }] })
  else content = JSON.stringify({ calls: [{ tool: 'set_caption_style', args: { style: 'neon' }, reason: 'You asked for neon' }] })
  return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ choices: [{ message: { content } }] }) })
})
await page.goto(base)
await page.getByTestId('open-sample').click()
await page.getByTestId('transcript').waitFor()
await page.getByTestId('agent-open').click()
await page.getByTestId('agent-input').fill('cut the pauses, make it a punchy vertical short with neon captions')
await page.keyboard.press('Enter')
await page.getByTestId('agent-proposal').nth(4).waitFor()
await page.getByTestId('agent-proposal').first().getByTestId('agent-keep').click()
await page.waitForTimeout(500)
await page.screenshot({ path: out })
await browser.close()
console.log('shot', out)
