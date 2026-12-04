/**
 * Frame rates and SMPTE timecode shared by the NLE interchange writers (FCPXML, xmeml, EDL, OTIO).
 * Pure and DOM-free so the CLI and MCP server use the exact same maths as the web app.
 */

/** A frame rate as editors describe it: an integer timebase, optionally NTSC (×1000/1001). */
export interface FrameRate {
  timebase: number
  ntsc: boolean
}

/** 29.97 → {30, ntsc}, 23.976 → {24, ntsc}, 25 → {25}. Anything odd snaps to the nearest integer rate. */
export function toFrameRate(fps: number): FrameRate {
  if (!Number.isFinite(fps) || fps <= 0) return { timebase: 30, ntsc: false }
  const rounded = Math.round(fps)
  const ntscValue = (rounded * 1000) / 1001
  if (Math.abs(fps - ntscValue) < 0.005 && [24, 30, 48, 60, 120].includes(rounded)) return { timebase: rounded, ntsc: true }
  return { timebase: Math.max(1, Math.min(240, rounded)), ntsc: false }
}

/** Exact frames per second as a float. */
export function rateValue(r: FrameRate): number {
  return r.ntsc ? (r.timebase * 1000) / 1001 : r.timebase
}

/** Seconds → whole frames (nearest). */
export function secToFrames(sec: number, r: FrameRate): number {
  return Math.max(0, Math.round(sec * rateValue(r) + 1e-9))
}

/** Whole frames → seconds. */
export function framesToSec(frames: number, r: FrameRate): number {
  return frames / rateValue(r)
}

const pad = (n: number, w = 2) => String(Math.trunc(n)).padStart(w, '0')

/**
 * Frames → non-drop-frame SMPTE timecode "HH:MM:SS:FF". NTSC rates count frames at the integer
 * timebase (the NDF convention every NLE uses for 23.976 and 29.97 NDF).
 */
export function framesToTimecode(frames: number, r: FrameRate): string {
  const fps = r.timebase
  const f = Math.max(0, Math.round(frames))
  const hh = Math.floor(f / (fps * 3600))
  const mm = Math.floor((f % (fps * 3600)) / (fps * 60))
  const ss = Math.floor((f % (fps * 60)) / fps)
  const ff = f % fps
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff)}`
}

/** "HH:MM:SS:FF" (or with ";" for drop-frame) → frames. Throws on malformed input. */
export function timecodeToFrames(tc: string, r: FrameRate): number {
  const m = /^(\d{1,2})[:;.](\d{2})[:;.](\d{2})[:;.](\d{2,3})$/.exec(tc.trim())
  if (!m) throw new Error(`Bad timecode "${tc}"`)
  const [hh, mm, ss, ff] = m.slice(1).map(Number)
  const fps = r.timebase
  if (mm > 59 || ss > 59 || ff >= fps) throw new Error(`Bad timecode "${tc}" for ${fps} fps`)
  const dropFrame = /;/.test(tc) && r.ntsc && (fps === 30 || fps === 60)
  let frames = ((hh * 60 + mm) * 60 + ss) * fps + ff
  if (dropFrame) {
    // SMPTE drop-frame: skip 2 (or 4 at 60) frame numbers every minute except each tenth minute.
    const drop = fps === 60 ? 4 : 2
    const totalMinutes = hh * 60 + mm
    frames -= drop * (totalMinutes - Math.floor(totalMinutes / 10))
  }
  return frames
}

/** FCPXML rational time for a whole number of frames, e.g. 30 fps 45 frames → "45/30s", 29.97 → "45045/30000s". */
export function fcpTime(frames: number, r: FrameRate): string {
  if (frames === 0) return '0s'
  if (r.ntsc) return `${frames * 1001}/${r.timebase * 1000}s`
  return frames % r.timebase === 0 ? `${frames / r.timebase}s` : `${frames}/${r.timebase}s`
}

/** One frame as an FCPXML `frameDuration`. */
export function fcpFrameDuration(r: FrameRate): string {
  return r.ntsc ? `1001/${r.timebase * 1000}s` : `1/${r.timebase}s`
}

/** Parse an FCPXML rational time ("1001/30000s", "3s", "12.5s") to seconds. */
export function parseFcpTime(v: string | null | undefined): number {
  if (!v) return 0
  const m = /^(-?\d+(?:\.\d+)?)(?:\/(\d+(?:\.\d+)?))?s$/.exec(v.trim())
  if (!m) return 0
  return Number(m[1]) / (m[2] ? Number(m[2]) : 1)
}
