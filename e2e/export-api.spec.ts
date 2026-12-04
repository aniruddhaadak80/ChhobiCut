import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

/**
 * Export pipeline tests that drive src/export directly in the Vite dev server (the export dialog
 * only exposes MP4). Every output is checked with ffprobe / ffmpeg.
 */
test.setTimeout(300_000)

interface Out {
  b64: string
  mime: string
  extension: string
  codecs: string
  worker: boolean
  decoder: string
  encoder: string
  ms: number
}

async function openSample(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })
  return errors
}

/** Export the open project with the given options, keeping only `keep` seconds of it. */
async function runExport(page: Page, opts: Record<string, unknown>, keep = 3, preset?: string, extra: Record<string, unknown> = {}): Promise<Out> {
  return page.evaluate(
    async ({ opts, keep, preset, extra }) => {
      // Module URLs of the dev server (typed loosely: this file is not part of the app build).
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const load = (u: string): Promise<any> => import(/* @vite-ignore */ u)
      const [store, media, exp] = await Promise.all([load('/src/state/store.ts'), load('/src/state/media.ts'), load('/src/export/index.ts')])
      const p = store.getProject()
      const dur: number = p.media.duration
      const project = { ...p, ...extra, autoCuts: keep < dur ? [{ start: keep, end: dur }] : [] }
      let o = { ...exp.DEFAULT_EXPORT, ...opts }
      if (preset) o = exp.applyPreset(o, preset)
      const t0 = performance.now()
      const r = await exp.exportVideo(project, media.getMedia().blob, o, () => undefined)
      const bytes = new Uint8Array(await r.blob.arrayBuffer())
      let bin = ''
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      return { b64: btoa(bin), mime: r.mime, extension: r.extension, codecs: r.codecs, worker: r.worker, decoder: r.decoder, encoder: r.encoder, ms: performance.now() - t0 }
    },
    { opts, keep, preset, extra },
  )
}

function save(out: Out, name: string): string {
  const path = test.info().outputPath(`${name}.${out.extension}`)
  writeFileSync(path, Buffer.from(out.b64, 'base64'))
  return path
}

function probe(path: string): { streams: Record<string, string>[]; format: Record<string, string> } {
  const json = execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path], { encoding: 'utf8' })
  return JSON.parse(json)
}

/** Grey-scale bytes of one decoded frame at `t` (with an optional extra filter). */
function grabGray(path: string, t: number, filter = 'format=gray', decoder: string[] = []): Buffer {
  return execFileSync('ffmpeg', ['-v', 'error', ...decoder, '-ss', String(t), '-i', path, '-frames:v', '1', '-vf', filter, '-f', 'rawvideo', '-'], {
    maxBuffer: 64 * 1024 * 1024,
  })
}

test('TikTok/Reels/Shorts 60 fps preset: 1080x1920 MP4 with audio, rendered in the worker', async ({ page }) => {
  const errors = await openSample(page)
  const out = await runExport(page, {}, 2, 'social-60')
  const path = save(out, 'social-60')
  expect(out.worker).toBe(true)
  expect(out.decoder).toBe('webcodecs')
  expect(out.mime).toBe('video/mp4')
  const info = probe(path)
  const v = info.streams.find((s) => s.codec_type === 'video')!
  const a = info.streams.find((s) => s.codec_type === 'audio')
  expect([v.width, v.height]).toEqual([1080, 1920])
  expect(v.r_frame_rate).toBe('60/1')
  expect(['h264', 'vp9', 'av1']).toContain(v.codec_name)
  expect(['aac', 'opus']).toContain(a?.codec_name)
  expect(Number(info.format.duration)).toBeGreaterThan(1.8)
  expect(Number(info.format.duration)).toBeLessThan(2.3)
  expect(errors).toEqual([])
})

test('worker and main-thread renders match (no visual drift)', async ({ page }) => {
  await openSample(page)
  const base = { resolution: 720, fps: 30, quality: 0.9 }
  const w = await runExport(page, { ...base, worker: true }, 3)
  const m = await runExport(page, { ...base, worker: false }, 3)
  expect(w.worker).toBe(true)
  expect(m.worker).toBe(false)
  const pw = save(w, 'worker')
  const pm = save(m, 'main')
  // Mid-caption frames from both files: identical renderer, so pixel differences are encoder noise only.
  for (const t of [0.7, 1.6, 2.5]) {
    const a = grabGray(pw, t)
    const b = grabGray(pm, t)
    expect(a.length).toBe(b.length)
    let diff = 0
    for (let i = 0; i < a.length; i++) diff += Math.abs(a[i] - b[i])
    expect(diff / a.length).toBeLessThan(1.5)
  }
})

test('GIF export: small looping GIF at 15 fps', async ({ page }) => {
  await openSample(page)
  const out = await runExport(page, {}, 2, 'gif')
  const path = save(out, 'clip')
  expect(out.mime).toBe('image/gif')
  expect(readFileSync(path).subarray(0, 6).toString('ascii')).toBe('GIF89a')
  const v = probe(path).streams[0]
  expect(v.codec_name).toBe('gif')
  expect([v.width, v.height]).toEqual([480, 854])
  const frames = Number(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', path], { encoding: 'utf8' }).trim())
  expect(frames).toBeGreaterThanOrEqual(28)
  expect(frames).toBeLessThanOrEqual(31)
})

test('transparent caption overlay: VP9 WebM with real alpha', async ({ page }) => {
  await openSample(page)
  const out = await runExport(page, { resolution: 720 }, 3, 'overlay')
  test.skip(out.encoder !== 'webcodecs', 'no VP9-alpha WebCodecs encoder in this browser')
  const path = save(out, 'overlay')
  expect(out.mime).toBe('video/webm')
  const v = probe(path).streams.find((s) => s.codec_type === 'video')!
  expect(v.codec_name).toBe('vp9')
  expect(probe(path).streams.some((s) => s.codec_type === 'audio')).toBe(false)
  // libvpx decodes the alpha side data. At 1.95 s the active word has settled (no entrance
  // animation), so caption pixels must be fully opaque and the rest fully transparent.
  const alpha = grabGray(path, 1.95, 'alphaextract,format=gray', ['-c:v', 'libvpx-vp9'])
  let clear = 0
  let solid = 0
  for (const x of alpha) {
    if (x < 16) clear++
    else if (x > 240) solid++
  }
  expect(clear / alpha.length).toBeGreaterThan(0.8)
  expect(solid / alpha.length).toBeGreaterThan(0.003)
})

test('bilingual subtitle line (two wrapped lines) renders in the worker export, identical to the main thread', async ({ page }) => {
  const errors = await openSample(page)
  const subtitles = [
    { start: 0, end: 3, text: 'এটি একটি দীর্ঘ অনুবাদিত লাইন যা দুটি লাইনে ভাঙতে হবে কারণ এটি অনেক লম্বা এবং চওড়া' },
  ]
  const base = { resolution: 720, fps: 30, quality: 0.9 }
  const plain = await runExport(page, { ...base, worker: true }, 3, undefined, { subtitles: [] })
  const w = await runExport(page, { ...base, worker: true }, 3, undefined, { subtitles })
  const m = await runExport(page, { ...base, worker: false }, 3, undefined, { subtitles })
  expect(w.worker).toBe(true)
  expect(m.worker).toBe(false)
  const pp = save(plain, 'no-subline')
  const pw = save(w, 'subline-worker')
  const pm = save(m, 'subline-main')
  for (const t of [0.7, 1.6, 2.5]) {
    const a = grabGray(pw, t)
    const b = grabGray(pm, t)
    const c = grabGray(pp, t)
    let same = 0
    let changed = 0
    const rows = new Set<number>()
    const W = 720
    for (let i = 0; i < a.length; i++) {
      same += Math.abs(a[i] - b[i])
      if (Math.abs(a[i] - c[i]) > 60) {
        changed++
        rows.add(Math.floor(i / W))
      }
    }
    // Worker and main thread draw the same subline.
    expect(same / a.length).toBeLessThan(1.5)
    // The subline is really there, and tall enough for two wrapped lines.
    expect(changed / a.length).toBeGreaterThan(0.004)
    expect(rows.size).toBeGreaterThan(40)
  }
  expect(errors).toEqual([])
})
