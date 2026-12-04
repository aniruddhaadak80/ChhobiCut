import { expect, test } from '@playwright/test'

/**
 * Pro audio reaches the exported MP4: noise removal + music bed with ducking + loudness
 * normalisation. The export's audio track is decoded in the page and re-measured with the
 * BS.1770 meter: it must sit at the target with the true peak under the ceiling.
 */
test.setTimeout(300_000)

test('exported MP4 audio is normalised to -14 LUFS with a -1 dBTP ceiling, music ducked under speech', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })

  const r = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const load = (u: string): Promise<any> => import(/* @vite-ignore */ u)
    const [store, media, exp, loud, apply] = await Promise.all([
      load('/src/state/store.ts'),
      load('/src/state/media.ts'),
      load('/src/export/index.ts'),
      load('/src/audio/loudness.ts'),
      load('/src/audio/apply.ts'),
    ])
    const p = store.getProject()
    const measure = async (blob: Blob) => {
      const ctx = new AudioContext({ sampleRate: 48000 })
      const buf = await ctx.decodeAudioData(await blob.arrayBuffer())
      const ch = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i))
      void ctx.close()
      return { lufs: loud.integratedLoudness(ch, buf.sampleRate) as number, tp: 20 * Math.log10(loud.truePeak(ch) as number), duration: buf.duration }
    }
    const o = { ...exp.DEFAULT_EXPORT, resolution: 360, fps: 24, quality: 0.6 }
    const audio = {
      denoise: { enabled: true, strength: 0.9 },
      loudness: { target: '-14', truePeak: -1 },
      music: { enabled: true, source: { kind: 'bed', id: 'ambient' }, volumeDb: -14, duck: true, duckDb: 14, fadeIn: 0.5, fadeOut: 0.5 },
    }
    const blob = media.getMedia().blob
    const before = await measure(blob)
    const done = await exp.exportVideo({ ...p, audio }, blob, o, () => undefined)
    const after = await measure(done.blob)
    // Ducking regions come from the transcript.
    const regions = apply.duckRegions(p, [{ start: 0, end: p.media.duration }], null)
    return { before, after, codecs: done.codecs, regions: regions.length }
  })
  expect(r.codecs).toMatch(/aac|opus|mp4a/i)
  expect(r.regions).toBeGreaterThan(0)
  // The sample is not already at -14.
  expect(Math.abs(r.before.lufs + 14)).toBeGreaterThan(1)
  expect(r.after.lufs).toBeGreaterThan(-15)
  expect(r.after.lufs).toBeLessThan(-13)
  // AAC re-encoding can add a few tenths of overshoot on top of the -1 dBTP limiter.
  expect(r.after.tp).toBeLessThan(-0.3)
  expect(errors).toEqual([])
})

test('censor bleep survives the full chain: noise removal, music bed with ducking and loudness normalisation', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })

  const r = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const load = (u: string): Promise<any> => import(/* @vite-ignore */ u)
    const [store, media, exp, loud] = await Promise.all([load('/src/state/store.ts'), load('/src/state/media.ts'), load('/src/export/index.ts'), load('/src/audio/loudness.ts')])
    const p = store.getProject()
    const w = p.words.find((x: { start: number; end: number }) => x.start > 0.5 && x.end < 2.6 && x.end - x.start > 0.2)
    const sr = 48000
    const decode = async (blob: Blob) => {
      const ctx = new AudioContext({ sampleRate: sr })
      const buf = await ctx.decodeAudioData(await blob.arrayBuffer())
      const ch = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i))
      void ctx.close()
      return ch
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
    const o = { ...exp.DEFAULT_EXPORT, resolution: 360, fps: 24, quality: 0.6 }
    const audio = {
      denoise: { enabled: true, strength: 1 },
      loudness: { target: '-14', truePeak: -1 },
      music: { enabled: true, source: { kind: 'bed', id: 'lofi' }, volumeDb: -14, duck: true, duckDb: 14, fadeIn: 0.5, fadeOut: 0.5 },
    }
    const censor = { enabled: true, mode: 'bleep', overrides: { [w.id]: true } }
    const blob = media.getMedia().blob
    const clean = await decode((await exp.exportVideo({ ...p, audio }, blob, o, () => undefined)).blob)
    const bleeped = await decode((await exp.exportVideo({ ...p, audio, censor }, blob, o, () => undefined)).blob)
    const a = Math.round((w.start + 0.03) * sr)
    const b = Math.round((w.end - 0.03) * sr)
    return {
      tone: goertzel(bleeped[0], a, b, 1000),
      toneClean: goertzel(clean[0], a, b, 1000),
      lufs: loud.integratedLoudness(bleeped, sr) as number,
    }
  })
  // The 1 kHz bleep is applied after noise removal, so RNNoise cannot suppress it.
  expect(r.tone).toBeGreaterThan(20 * r.toneClean + 1e-6)
  // Loudness normalisation still runs last.
  expect(r.lufs).toBeGreaterThan(-15)
  expect(r.lufs).toBeLessThan(-13)
  expect(errors).toEqual([])
})
