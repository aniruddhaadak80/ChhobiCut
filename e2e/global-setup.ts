import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'

/** Generate the tiny test clip with ffmpeg if it is not there yet. */
export default function globalSetup(): void {
  if (existsSync('e2e/fixtures/tiny.mp4')) return
  execFileSync('node', ['scripts/make-sample.mjs'], { stdio: 'inherit' })
}
