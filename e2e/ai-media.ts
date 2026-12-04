import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const run = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' })
const DIR = 'test-results/ai-media'

/** 8 s, 640x360: a face sliding from the left to the right of the frame. */
export function faceClip(): string {
  const out = join(DIR, 'face.mp4')
  if (existsSync(out)) return out
  mkdirSync(DIR, { recursive: true })
  run([
    '-f', 'lavfi', '-i', 'color=c=0x444444:s=640x360:r=30:d=8',
    '-loop', '1', '-framerate', '30', '-i', 'e2e/fixtures/face.jpg',
    '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=8',
    '-filter_complex', "[0][1]overlay=x='20+52*t':y=68:shortest=1,format=yuv420p[v]",
    '-map', '[v]', '-map', '2:a', '-t', '8',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-profile:v', 'baseline', '-c:a', 'aac', out,
  ])
  return out
}

const SENTENCES = [
  'Here is the secret nobody tells you about saving money.',
  'Most people spend 3 hours a day on their phone without noticing.',
  'That adds up to 45 days every single year.',
  'So what if you could get that time back?',
  'The trick is simple and it works for everyone.',
  'You batch every notification into one short window.',
  'Then you turn off everything else for the rest of the day.',
  'I tried this for 30 days and the results were insane.',
  'My focus doubled and my stress dropped fast.',
  'And honestly I should have started years ago.',
  'Why does nobody talk about this?',
  'Because the apps make money when you stay distracted.',
  'Here is how to start today in under 5 minutes.',
  'Open your settings and find the notification summary.',
  'Pick two times a day that fit your schedule.',
  'That is it and you will feel the difference tomorrow.',
  'Try it this week and tell me what changed.',
  'The biggest mistake is giving up after day one.',
  'Stick with it and the habit builds itself.',
  'This one change transformed my entire routine.',
]

const ts = (s: number) => {
  const ms = Math.round(s * 1000)
  const h = Math.floor(ms / 3600000)
  const m = Math.floor((ms % 3600000) / 60000)
  const sec = Math.floor((ms % 60000) / 1000)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`
}

/** ~75 s talking-head stand-in (tiny test pattern + tone) and a sentence-per-cue SRT for it. */
export function longClip(): { video: string; srt: string } {
  const video = join(DIR, 'long.mp4')
  const srt = join(DIR, 'long.srt')
  mkdirSync(DIR, { recursive: true })
  if (!existsSync(video))
    run([
      '-f', 'lavfi', '-i', 'testsrc2=size=192x108:rate=24:duration=76',
      '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=76',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', video,
    ])
  let t = 0.3
  const cues = SENTENCES.map((s, i) => {
    const dur = s.split(' ').length / 2.8
    const cue = `${i + 1}\n${ts(t)} --> ${ts(t + dur)}\n${s}\n`
    t += dur + 0.35
    return cue
  })
  writeFileSync(srt, cues.join('\n'))
  return { video, srt }
}
