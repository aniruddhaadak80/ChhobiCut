// Generates test/demo media with ffmpeg (must be on PATH).
//   node scripts/make-sample.mjs            -> e2e/fixtures/tiny.mp4 (3 s, 320x180, tone)
//   node scripts/make-sample.mjs speech.wav -> public/sample/sample.mp4 (animated gradient + given audio)
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'

const run = (args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' })
const audio = process.argv[2]

if (!audio) {
  mkdirSync('e2e/fixtures', { recursive: true })
  run([
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=3',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-profile:v', 'baseline', '-c:a', 'aac', '-shortest', 'e2e/fixtures/tiny.mp4',
  ])
  console.log('wrote e2e/fixtures/tiny.mp4')
} else {
  mkdirSync('public/sample', { recursive: true })
  run([
    '-f', 'lavfi', '-i', 'gradients=s=960x540:r=30:c0=0x312e81:c1=0xbe185d:c2=0xea580c:c3=0x0f172a:n=4:speed=0.02:type=linear',
    '-i', audio,
    '-vf', 'format=yuv420p',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '26', '-profile:v', 'high', '-movflags', '+faststart',
    '-c:a', 'aac', '-b:a', '96k', '-ac', '1', '-shortest', 'public/sample/sample.mp4',
  ])
  console.log('wrote public/sample/sample.mp4')
}
