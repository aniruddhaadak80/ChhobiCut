import { expect, test } from '@playwright/test'

/**
 * Multi-track export and lossless cut through the real modules on the dev server: a 9:16
 * sequence with a title, a keyframed picture-in-picture of the main edit and a dissolve must
 * export at the sequence's size and length; the lossless cut must copy packets (same codec,
 * keyframe-aligned start) and merge two segments into one file.
 */
test.setTimeout(300_000)

test('exports a multi-track 9:16 sequence at its own size and length', async ({ page }) => {
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })
  const out = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const load = (u: string): Promise<any> => import(/* @vite-ignore */ u)
    const [store, media, exp, nle, state] = await Promise.all([
      load('/src/state/store.ts'),
      load('/src/state/media.ts'),
      load('/src/export/index.ts'),
      load('/src/nle/index.ts'),
      load('/src/nle/state.ts'),
    ])
    const p = store.getProject()
    const env = state.envOf(p)
    const tl = nle.applyOps(
      nle.defaultTimeline(),
      [
        { op: 'addSequence', name: 'Short', aspect: '9:16', from: 'seq_main' },
        { op: 'addTrack', kind: 'text', id: 'trk_t' },
        { op: 'addClip', track: 'trk_t', clip: { id: 'clp_t', source: { type: 'text', text: 'Hello', background: '#000000' }, start: 0, duration: 2 } },
        { op: 'setKeyframe', clip: 'clp_t', prop: 'scale', t: 0, value: 0.5, ease: 'ease-out' },
        { op: 'setKeyframe', clip: 'clp_t', prop: 'scale', t: 1, value: 1 },
      ],
      env,
    )
    // Trim the short's main clip to 3 s and add a dissolve on a second piece.
    const seq = nle.getSequence(tl)
    const mainId = seq.tracks.find((t: { kind: string }) => t.kind === 'video').clips[0].id
    let t2 = nle.trimClip(tl, { clip: mainId, edge: 'end', time: 3 }, env)
    t2 = nle.splitClip(t2, { clip: mainId, time: 1.5 }, env)
    const second = nle.getSequence(t2).tracks.find((t: { kind: string }) => t.kind === 'video').clips[1].id
    t2 = nle.setTransition(t2, { clip: second, transition: { type: 'dissolve', duration: 0.4 } })
    const project = { ...p, timeline: t2 }
    const o = { ...exp.DEFAULT_EXPORT, resolution: 720, fps: 24, quality: 0.6 }
    const r = await exp.exportVideo(project, media.getMedia().blob, o, () => undefined)
    const v = document.createElement('video')
    v.muted = true
    v.src = URL.createObjectURL(r.blob)
    await new Promise((res, rej) => {
      v.onloadedmetadata = res
      v.onerror = rej
    })
    return { w: v.videoWidth, h: v.videoHeight, d: v.duration, ext: r.extension, codecs: r.codecs, seqDur: nle.sequenceDuration(nle.getSequence(t2), env) }
  })
  expect(out.ext).toBe('mp4')
  expect(out.w).toBe(720)
  expect(out.h).toBe(1280)
  expect(out.d).toBeGreaterThan(out.seqDur - 0.15)
  expect(out.d).toBeLessThan(out.seqDur + 0.25)
})

test('lossless: keyframe-aligned trim and merge copy packets without re-encoding', async ({ page }) => {
  await page.goto('./')
  const r = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const load = (u: string): Promise<any> => import(/* @vite-ignore */ u)
    const ll = await load('/src/nle/lossless.ts')
    const blob = await (await fetch('/sample/sample.mp4')).blob()
    const probe = await ll.probeLossless(blob)
    const k = probe.keyframes
    const mid = k.length > 1 ? (k[0] + k[1]) / 2 : 1
    const warn = ll.keyframeWarning(k, { start: mid })
    const single = await ll.concatLossless([{ blob, start: mid, end: Math.min(probe.duration, mid + 3) }])
    const merged = await ll.concatLossless([
      { blob, start: 0, end: 2 },
      { blob, start: k[k.length - 1] ?? 0, end: probe.duration },
    ])
    // Read the outputs back with the same probe (mediabunny under the hood).
    const read = async (b: Blob) => {
      const p = await ll.probeLossless(b)
      return { codec: p.videoCodec, duration: p.duration }
    }
    return { probe, warn, single: await read(single.blob), singlePieces: single.pieces, merged: await read(merged.blob), mergedDur: merged.duration }
  })
  expect(r.probe.keyframes.length).toBeGreaterThan(0)
  expect(r.single.codec).toBe(r.probe.videoCodec)
  // The copy starts at the keyframe before the requested start (the warning said so).
  expect(r.singlePieces[0].actualStart).toBeLessThanOrEqual(r.singlePieces[0].requestedStart)
  if (r.warn) expect(r.singlePieces[0].actualStart).toBeCloseTo(r.warn.actualStart, 3)
  expect(r.single.duration).toBeGreaterThan(2.5)
  expect(r.merged.codec).toBe(r.probe.videoCodec)
  expect(r.merged.duration).toBeCloseTo(r.mergedDur, 0)
})
