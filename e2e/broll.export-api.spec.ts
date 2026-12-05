import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * B-roll and the profanity censor through the real export pipeline (dev server, like
 * styles-v3.export-api.spec.ts): the OffscreenCanvas worker must render B-roll (image with Ken
 * Burns, animated GIF picture-in-picture, video clip in split screen) pixel-identical to the main
 * thread, and the censor's bleep must land in the exported audio.
 */
test.setTimeout(420_000)

interface Out {
  b64: string
  extension: string
  worker: boolean
}

async function openSample(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })
  return errors
}

async function runExport(page: Page, worker: boolean, extra: Record<string, unknown>, keep = 3): Promise<Out> {
  return page.evaluate(
    async ({ worker, extra, keep }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const load = (u: string): Promise<any> => import(/* @vite-ignore */ u)
      const [store, media, exp] = await Promise.all([load('/src/state/store.ts'), load('/src/state/media.ts'), load('/src/export/index.ts')])
      const p = store.getProject()
      const dur: number = p.media.duration
      const project = { ...p, ...extra, autoCuts: keep < dur ? [{ start: keep, end: dur }] : [] }
      const o = { ...exp.DEFAULT_EXPORT, resolution: 720, fps: 30, quality: 0.9, worker }
      const r = await exp.exportVideo(project, media.getMedia().blob, o, () => undefined)
      const bytes = new Uint8Array(await r.blob.arrayBuffer())
      let bin = ''
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      return { b64: btoa(bin), extension: r.extension, worker: r.worker }
    },
    { worker, extra, keep },
  )
}

function save(out: Out, name: string): string {
  const path = test.info().outputPath(`${name}.${out.extension}`)
  writeFileSync(path, Buffer.from(out.b64, 'base64'))
  return path
}

function grabGray(path: string, t: number): Buffer {
  return execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', path, '-frames:v', '1', '-vf', 'format=gray', '-f', 'rawvideo', '-'], {
    maxBuffer: 64 * 1024 * 1024,
  })
}

function drift(a: string, b: string, times: number[]): number[] {
  return times.map((t) => {
    const x = grabGray(a, t)
    const y = grabGray(b, t)
    expect(x.length).toBe(y.length)
    let d = 0
    for (let i = 0; i < x.length; i++) d += Math.abs(x[i] - y[i])
    return d / x.length
  })
}

function coverage(a: string, plain: string, t: number): number {
  const x = grabGray(a, t)
  const y = grabGray(plain, t)
  let n = 0
  for (let i = 0; i < x.length; i++) if (Math.abs(x[i] - y[i]) > 40) n++
  return n / x.length
}

/** Generate the GIF and video B-roll with ffmpeg; the still is the face fixture. */
function makeMedia(): Record<string, { b64: string; type: string; name: string }> {
  const gif = test.info().outputPath('broll.gif')
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=8', '-t', '1', gif])
  const mp4 = test.info().outputPath('broll.mp4')
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=30', '-t', '3', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-g', '15', mp4])
  return {
    img: { b64: readFileSync(join(process.cwd(), 'e2e/fixtures/face.jpg')).toString('base64'), type: 'image/jpeg', name: 'face.jpg' },
    gif: { b64: readFileSync(gif).toString('base64'), type: 'image/gif', name: 'broll.gif' },
    vid: { b64: readFileSync(mp4).toString('base64'), type: 'video/mp4', name: 'broll.mp4' },
  }
}

async function registerMedia(page: Page, files: Record<string, { b64: string; type: string; name: string }>) {
  await page.evaluate(async (files) => {
    const url = '/src/broll/assets.ts'
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const assets: any = await import(/* @vite-ignore */ url)
    for (const [id, f] of Object.entries(files)) {
      const bin = atob(f.b64)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      assets.setAssetBlob(id, new Blob([bytes], { type: f.type }))
    }
  }, files)
}

const clip = (over: Record<string, unknown>) => ({ assetId: null, mode: 'full', transition: 'cut', kenBurns: false, x: 0.72, y: 0.3, w: 0.42, ...over })

const BROLL = {
  assets: [
    { id: 'img', name: 'face.jpg', kind: 'image', mime: 'image/jpeg', width: 200, height: 224, duration: 0 },
    { id: 'gif', name: 'broll.gif', kind: 'gif', mime: 'image/gif', width: 160, height: 120, duration: 1 },
    { id: 'vid', name: 'broll.mp4', kind: 'video', mime: 'video/mp4', width: 320, height: 240, duration: 3 },
  ],
  clips: [
    // Full screen still with Ken Burns and a fade in/out.
    clip({ id: 'c-img', assetId: 'img', start: 0.2, end: 1.0, transition: 'fade', kenBurns: true }),
    // Animated GIF as picture-in-picture with a zoom transition.
    clip({ id: 'c-gif', assetId: 'gif', start: 1.0, end: 2.0, mode: 'pip', transition: 'zoom', x: 0.3, y: 0.3, w: 0.5 }),
    // Video clip in split screen.
    clip({ id: 'c-vid', assetId: 'vid', start: 2.0, end: 3.0, mode: 'split', transition: 'cut' }),
    // A placeholder: editor-only, never exported.
    clip({ id: 'c-ph', start: 0, end: 3, keyword: 'freedom', mode: 'pip' }),
  ],
}
const TIMES = [0.3, 0.6, 1.05, 1.5, 1.9, 2.3, 2.7]

test('B-roll (image + Ken Burns, GIF PiP, video split) renders identically in the worker and on the main thread', async ({ page }) => {
  const errors = await openSample(page)
  await registerMedia(page, makeMedia())
  const plain = save(await runExport(page, true, {}), 'plain')
  const w = await runExport(page, true, { broll: BROLL })
  const m = await runExport(page, false, { broll: BROLL })
  expect(w.worker).toBe(true)
  expect(m.worker).toBe(false)
  const pw = save(w, 'broll-worker')
  const pm = save(m, 'broll-main')
  // Mean grey-level difference out of 255. The split-screen video clip is decoded separately in the
  // worker and on the main thread, and software decoders on CI runners can land on a neighbouring
  // source frame, so allow ~1% instead of the 0.6% that holds for stills and captions.
  for (const d of drift(pw, pm, TIMES)) expect(d).toBeLessThan(2.5)
  // Each clip really drew: full screen covers most of the frame, PiP a window, split half the frame.
  expect(coverage(pw, plain, 0.6)).toBeGreaterThan(0.3)
  const pip = coverage(pw, plain, 1.5)
  expect(pip).toBeGreaterThan(0.03)
  expect(pip).toBeLessThan(0.5)
  expect(coverage(pw, plain, 2.5)).toBeGreaterThan(0.2)
  // Ken Burns moves the still between two frames of the same clip; the GIF animates.
  const a = grabGray(pw, 0.45)
  const b = grabGray(pw, 0.8)
  let moved = 0
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 25) moved++
  expect(moved / a.length).toBeGreaterThan(0.01)
  // Outside every clip (after 3 s nothing is kept, so check before the first clip) the frame is untouched.
  expect(coverage(pw, plain, 0.1)).toBeLessThan(0.002)
  expect(errors).toEqual([])
})

test('profanity censor: bleep lands in the exported audio and captions are starred', async ({ page }) => {
  const errors = await openSample(page)
  const word = await page.evaluate(async () => {
    const url = '/src/state/store.ts'
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const store: any = await import(/* @vite-ignore */ url)
    const w = store.getProject().words.find((x: { start: number; end: number }) => x.start > 0.5 && x.end < 2.6 && x.end - x.start > 0.2)
    return { id: w.id as string, start: w.start as number, end: w.end as number }
  })
  const censor = { enabled: true, mode: 'both', overrides: { [word.id]: true } }
  const clean = save(await runExport(page, true, { styleId: 'hormozi' }), 'clean')
  const bleeped = save(await runExport(page, true, { styleId: 'hormozi', censor }), 'bleeped')
  const muted = save(await runExport(page, true, { styleId: 'hormozi', censor: { ...censor, mode: 'mute' } }), 'muted')
  const sr = 48000
  const pcm = (path: string) => {
    const buf = execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-vn', '-ac', '1', '-ar', String(sr), '-f', 'f32le', '-'], { maxBuffer: 64 * 1024 * 1024 })
    return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4)
  }
  const goertzel = (x: Float32Array, a: number, b: number, hz: number) => {
    const k = (2 * Math.PI * hz) / sr
    let s1 = 0
    let s2 = 0
    for (let i = a; i < b; i++) {
      const s = x[i] + 2 * Math.cos(k) * s1 - s2
      s2 = s1
      s1 = s
    }
    return (s1 * s1 + s2 * s2 - 2 * Math.cos(k) * s1 * s2) / (b - a) ** 2
  }
  const rms = (x: Float32Array, a: number, b: number) => Math.sqrt(x.subarray(a, b).reduce((s, v) => s + v * v, 0) / (b - a))
  const a = Math.round((word.start + 0.03) * sr)
  const b = Math.round((word.end - 0.03) * sr)
  const c = pcm(clean)
  const x = pcm(bleeped)
  const mu = pcm(muted)
  // A 1 kHz tone where the word was, far stronger than in the clean export.
  expect(goertzel(x, a, b, 1000)).toBeGreaterThan(20 * goertzel(c, a, b, 1000) + 1e-6)
  // Mute: near silence over the word, while the clean export has speech there.
  expect(rms(mu, a, b)).toBeLessThan(rms(c, a, b) * 0.15)
  // Elsewhere the audio is unchanged.
  const o = Math.round(0.1 * sr)
  expect(Math.abs(rms(x, o, o + 4800) - rms(c, o, o + 4800))).toBeLessThan(0.02)
  // The starred caption changes the picture while the word is on screen.
  expect(coverage(bleeped, clean, (word.start + word.end) / 2)).toBeGreaterThan(0.0005)
  expect(errors).toEqual([])
})
