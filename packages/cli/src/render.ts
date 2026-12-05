/**
 * Burn animated captions into a video in Node: ffmpeg decodes frames, the web app's own
 * canvas renderer (src/render + src/export/render-plan) draws each frame on @napi-rs/canvas,
 * and ffmpeg encodes the result. Same pixels as the browser export, no upload.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { once } from 'node:events'
import { DEFAULT_BRAND, type BrandKit, type SafeZoneId, type WordMeta } from '../../../src/captions/types'
import type { TimeRange, Transcript, Word } from '../../../src/engine/types'
import { composeFrame, frameCount, sourceTimeForFrame, type RenderPlan } from '../../../src/export/render-plan'
import { DEFAULT_REFRAME, outputSize, type AspectId, type Reframe } from '../../../src/render/frame'
import { buildEditedPages } from '../../../src/textedit/pages'
import { liveWords, planCuts, type CutOptions, type CutPlan } from './cuts'
import { hasEmojiFont, registerFonts } from './fonts'
import { ffmpegBin, MediaError, probe, rangesExpr } from './media'
import { resolveStyle } from './styles'

export const ASPECT_IDS: readonly AspectId[] = ['original', '9:16', '1:1', '4:5', '16:9']

export interface CaptionVideoOptions {
  input: string
  output: string
  transcript: Transcript
  /** Style id (see listStyles). Default hormozi. */
  style?: string
  /** Output aspect (crops to fill, or `fit: 'blur'`). Default original. */
  aspect?: AspectId
  fit?: Reframe['fit']
  /** Length of the shorter output side in px (default: source, capped at 1080). */
  resolution?: number
  fps?: number
  /** Cut silences / fillers / bad takes while captioning (all off by default). */
  cuts?: CutOptions | null
  /** Brand overrides layered on the style. */
  brand?: Partial<Pick<BrandKit, 'fontFamily' | 'textColor' | 'activeColor' | 'emphasisColor' | 'positionY' | 'positionX' | 'scale' | 'safeZone'>>
  /** Draw emoji above keywords (default: only when a colour emoji font is installed). */
  emoji?: boolean
  crf?: number
  /**
   * An edit made elsewhere (a ChhobiCut project from the agent tools): kept source ranges,
   * caption-visible words in source time, per-word meta and framing. Overrides `cuts`.
   */
  edit?: { kept: TimeRange[]; words: Word[]; meta?: Record<string, WordMeta>; reframe?: Partial<Reframe> }
  /** Burn a visible AI-disclosure badge with this text (e.g. "AI-edited"). */
  badge?: string
  onProgress?: (p: { frame: number; frames: number }) => void
}

export interface CaptionVideoResult {
  output: string
  width: number
  height: number
  fps: number
  frames: number
  durationSec: number
  style: string
  cuts: CutPlan['stats'] | null
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)

/** Reads fixed-size raw frames from a stream. */
class FrameReader {
  private chunks: Buffer[] = []
  private size = 0
  private ended = false
  private waiter: (() => void) | null = null
  constructor(
    private stream: NodeJS.ReadableStream,
    private frameBytes: number,
  ) {
    stream.on('data', (d: Buffer) => {
      this.chunks.push(d)
      this.size += d.length
      if (this.size >= this.frameBytes * 3) stream.pause()
      this.wake()
    })
    stream.on('end', () => {
      this.ended = true
      this.wake()
    })
  }
  private wake() {
    const w = this.waiter
    this.waiter = null
    w?.()
  }
  async next(): Promise<Buffer | null> {
    while (this.size < this.frameBytes) {
      if (this.ended) return null
      this.stream.resume()
      await new Promise<void>((r) => (this.waiter = r))
    }
    const all = this.chunks.length === 1 ? this.chunks[0] : Buffer.concat(this.chunks)
    const frame = all.subarray(0, this.frameBytes)
    const rest = all.subarray(this.frameBytes)
    this.chunks = rest.length ? [rest] : []
    this.size = rest.length
    if (this.size < this.frameBytes * 3) this.stream.resume()
    return frame
  }
}

function spawnFf(args: string[]): { p: ChildProcessWithoutNullStreams; stderr: () => string } {
  const p = spawn(ffmpegBin(), args, { stdio: ['pipe', 'pipe', 'pipe'] })
  let err = ''
  p.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-4000)))
  return { p, stderr: () => err }
}

async function exited(p: ChildProcessWithoutNullStreams, stderr: () => string, what: string): Promise<void> {
  const [code] = (p.exitCode != null ? [p.exitCode] : await once(p, 'close')) as [number | null]
  if (code !== 0) throw new MediaError(`ffmpeg ${what} failed (${code}): ${stderr().trim().slice(-800)}`)
}

export async function captionVideo(opts: CaptionVideoOptions): Promise<CaptionVideoResult> {
  const canvasMod = await import('@napi-rs/canvas')
  const { createCanvas, GlobalFonts } = canvasMod
  const info = await probe(opts.input)
  if (!info.hasVideo) throw new MediaError(`${opts.input} has no video stream`)
  const style = { ...resolveStyle(opts.style) }
  style.emoji = style.emoji && (opts.emoji ?? hasEmojiFont(GlobalFonts))
  const brand: BrandKit = { ...DEFAULT_BRAND, safeZone: 'none' as SafeZoneId, ...opts.brand }
  registerFonts(GlobalFonts, [brand.fontFamily ?? style.font.family])

  const aspect = opts.aspect ?? 'original'
  const short = opts.resolution ?? Math.min(1080, Math.min(info.width, info.height) || 1080)
  const { width, height } = outputSize(aspect, info.width, info.height, short)
  const fps = opts.fps ?? info.fps
  const duration = opts.transcript.durationSec || info.duration

  const cutPlan = opts.cuts && !opts.edit ? planCuts({ ...opts.transcript, durationSec: duration }, opts.cuts) : null
  const kept: TimeRange[] = opts.edit?.kept ?? cutPlan?.kept ?? [{ start: 0, end: duration }]
  if (!kept.length) throw new MediaError('Nothing left to render after cutting')
  const words = opts.edit?.words ?? (cutPlan ? liveWords(cutPlan) : opts.transcript.words)
  const plan: RenderPlan = {
    width,
    height,
    fps,
    kept,
    pages: buildEditedPages(words, style, opts.transcript.language),
    style,
    brand,
    meta: opts.edit?.meta ?? {},
    reframe: { ...DEFAULT_REFRAME, ...opts.edit?.reframe, aspect, fit: opts.fit ?? opts.edit?.reframe?.fit ?? 'fill' },
    language: opts.transcript.language,
    captions: true,
    badge: opts.badge ? { text: opts.badge } : undefined,
  }
  const frames = frameCount(plan)

  // Decode at (at most) the size the frame is drawn at.
  const cover = Math.max(width / info.width, height / info.height)
  const s = Math.min(1, cover)
  const decW = even(info.width * s)
  const decH = even(info.height * s)
  const dec = spawnFf(['-v', 'error', '-nostdin', '-i', opts.input, '-an', '-vf', `fps=${fps},scale=${decW}:${decH}:flags=bicubic`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'])

  const encArgs = ['-v', 'error', '-nostdin', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', String(fps), '-i', '-']
  if (info.hasAudio) {
    encArgs.push('-i', opts.input)
    if (cutPlan || opts.edit) encArgs.push('-filter_complex', `[1:a]aselect='${rangesExpr(kept)}',asetpts=N/SR/TB[a]`, '-map', '0:v', '-map', '[a]')
    else encArgs.push('-map', '0:v', '-map', '1:a:0')
    encArgs.push('-c:a', 'aac', '-b:a', '160k')
  }
  encArgs.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(opts.crf ?? 20), '-pix_fmt', 'yuv420p', '-movflags', '+faststart')
  encArgs.push('-t', (frames / fps).toFixed(3), opts.output)
  const enc = spawnFf(encArgs)
  const encDone = exited(enc.p, enc.stderr, 'encode')
  encDone.catch(() => {})
  enc.p.stdin.on('error', () => {}) // surfaced through encDone
  dec.p.stdout.on('error', () => {})

  const src = createCanvas(decW, decH)
  const srcCtx = src.getContext('2d')
  const img = srcCtx.createImageData(decW, decH)
  const out = createCanvas(width, height)
  const ctx = out.getContext('2d')
  const reader = new FrameReader(dec.p.stdout, decW * decH * 4)

  let decoded = -1 // index of the source frame currently in `src`
  let haveFrame = false
  try {
    for (let i = 0; i < frames; i++) {
      const t = sourceTimeForFrame(plan, i)
      const want = Math.round(t * fps)
      while (decoded < want) {
        const buf = await reader.next()
        if (!buf) break
        decoded++
        if (decoded >= want) {
          img.data.set(buf)
          srcCtx.putImageData(img, 0, 0)
          haveFrame = true
        }
      }
      composeFrame(ctx as unknown as CanvasRenderingContext2D, plan, haveFrame ? (src as unknown as CanvasImageSource) : null, decW, decH, t)
      const pixels = ctx.getImageData(0, 0, width, height).data
      if (enc.p.exitCode != null) break
      if (!enc.p.stdin.write(Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength)))
        await Promise.race([once(enc.p.stdin, 'drain'), encDone])
      opts.onProgress?.({ frame: i + 1, frames })
    }
  } catch (e) {
    dec.p.kill()
    enc.p.kill()
    throw e
  }
  enc.p.stdin.end()
  dec.p.stdout.resume()
  dec.p.kill()
  await encDone
  return {
    output: opts.output,
    width,
    height,
    fps,
    frames,
    durationSec: Math.round((frames / fps) * 1000) / 1000,
    style: style.id,
    cuts: cutPlan?.stats ?? null,
  }
}
