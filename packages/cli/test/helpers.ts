import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { WhisperRunner } from '../../../src/engine/pipeline'
import type { Word } from '../../../src/engine/types'

export const FIXTURE_TRANSCRIPT = fileURLToPath(new URL('./fixtures/badtake.transcript.json', import.meta.url))

/** A 4 s 160x90 test clip with a tone, made with ffmpeg in a fresh temp dir. */
export function makeClip(): { dir: string; video: string } {
  const dir = mkdtempSync(join(tmpdir(), 'oc-cli-'))
  const video = join(dir, 'clip.mp4')
  execFileSync('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10:duration=4',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=16000:duration=4',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', video,
  ])
  return { dir, video }
}

export function probeJson(file: string): { streams: { codec_type: string; width?: number; height?: number }[]; format: { duration: string } } {
  return JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]).toString())
}

/** Whisper stand-in: "um so this is a test" spread over the window. */
export function fakeRunner(): WhisperRunner & { calls: number } {
  const r = {
    calls: 0,
    detectLanguage: async () => ({ language: 'en', probability: 0.99 }),
    transcribeWindow: async (_audio: Float32Array, o: { language: string; offsetSec: number }): Promise<Word[]> => {
      r.calls++
      return ['Um', 'so', 'this', 'is', 'a', 'test.'].map((text, i) => ({ id: `x${i}`, text, start: o.offsetSec + 0.3 + i * 0.5, end: o.offsetSec + 0.7 + i * 0.5 }))
    },
  }
  return r
}
