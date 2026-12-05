/**
 * CMX3600 EDL: the lowest common denominator every NLE (Premiere, Resolve, Avid, FCP via
 * converters, Vegas, Kdenlive) reads. Non-drop-frame timecode, one cut event per kept range,
 * `* FROM CLIP NAME` comments for relinking and `* LOC` comments for markers.
 */
import type { ImportedClip, ImportedTimeline, InteropMarker, InteropTimeline } from './model'
import { framesToSec, framesToTimecode, secToFrames, timecodeToFrames, toFrameRate } from './timecode'

/** EDL titles and comments are line-based; keep them to one printable line. */
function line(s: string, max = 120): string {
  return s
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

export function toEDL(tl: InteropTimeline): string {
  const r = tl.rate
  const tc = (f: number) => framesToTimecode(f, r)
  const track = tl.media.hasVideo && tl.media.hasAudio ? 'AA/V' : tl.media.hasVideo ? 'V' : 'AA'
  const width = Math.max(3, String(tl.clips.length).length)
  const out: string[] = [`TITLE: ${line(tl.name, 70) || 'ChhobiCut edit'}`, 'FCM: NON-DROP FRAME', '']
  for (const c of tl.clips) {
    const ev = String(c.index).padStart(width, '0')
    out.push(`${ev}  ${'AX'.padEnd(8)} ${track.padEnd(5)} C        ${tc(c.srcIn)} ${tc(c.srcOut)} ${tc(c.recIn)} ${tc(c.recOut)}`)
    out.push(`* FROM CLIP NAME: ${line(c.name)}`)
    for (const m of tl.markers) {
      const f = secToFrames(m.time, r)
      const last = c === tl.clips[tl.clips.length - 1]
      if (f >= c.recIn && (f < c.recOut || (last && f === c.recOut))) {
        out.push(`* LOC: ${tc(f)} ${m.chapter ? 'PURPLE' : 'YELLOW'}  ${line(m.name)}`)
      }
    }
    out.push('')
  }
  return out.join('\n')
}

const EVENT =
  /^\s*(\d{1,6})\s+(\S+)\s+(\S+)\s+(C|D|W\d{3}|K[BO]?)(?:\s+(\d{1,4}))?\s+(\d{1,2}[:;.]\d{2}[:;.]\d{2}[:;.]\d{2,3})\s+(\d{1,2}[:;.]\d{2}[:;.]\d{2}[:;.]\d{2,3})\s+(\d{1,2}[:;.]\d{2}[:;.]\d{2}[:;.]\d{2,3})\s+(\d{1,2}[:;.]\d{2}[:;.]\d{2}[:;.]\d{2,3})\s*$/i

export interface ParseEdlOptions {
  /** EDLs carry no frame rate; pass the sequence rate (default 30). */
  fps?: number
}

/**
 * Parse a CMX3600 EDL into source ranges. Audio-only duplicates of a video event are folded,
 * dissolves/wipes keep their incoming clip, and record gaps are reported as warnings.
 */
export function parseEDL(text: string, opts: ParseEdlOptions = {}): ImportedTimeline {
  const fps = opts.fps ?? 30
  const r = toFrameRate(fps)
  const sec = (tc: string) => framesToSec(timecodeToFrames(tc, r), r)
  const warnings: string[] = []
  const clips: (ImportedClip & { track: string; recordOut: number })[] = []
  const markers: InteropMarker[] = []
  let name = ''
  let recordOffset: number | null = null
  const rows = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  for (const raw of rows) {
    const row = raw.trimEnd()
    if (!row.trim()) continue
    const title = /^TITLE:\s*(.*)$/i.exec(row)
    if (title) {
      name = title[1].trim()
      continue
    }
    if (/^FCM:/i.test(row)) continue
    const ev = EVENT.exec(row)
    if (ev) {
      const [, , reel, track, , , sIn, sOut, rIn, rOut] = ev
      try {
        const clip = { name: reel, media: reel === 'AX' || reel === 'BL' ? undefined : reel, sourceIn: sec(sIn), sourceOut: sec(sOut), recordIn: sec(rIn), recordOut: sec(rOut), track: track.toUpperCase() }
        if (reel.toUpperCase() === 'BL') continue // black / gap
        if (clip.sourceOut <= clip.sourceIn) {
          warnings.push(`Event ${ev[1]} has no length and was skipped`)
          continue
        }
        clips.push(clip)
      } catch (e) {
        warnings.push((e as Error).message)
      }
      continue
    }
    const from = /^\*\s*FROM CLIP NAME:\s*(.+)$/i.exec(row)
    if (from && clips.length) {
      const c = clips[clips.length - 1]
      c.name = from[1].trim()
      c.media = from[1].trim()
      continue
    }
    const loc = /^\*\s*LOC:\s*(\S+)\s+(\w+)?\s*(.*)$/i.exec(row)
    if (loc) {
      try {
        const color = (loc[2] ?? '').toUpperCase()
        markers.push({ time: sec(loc[1]), name: loc[3].trim() || color || 'Marker', chapter: color === 'PURPLE' })
      } catch (e) {
        warnings.push((e as Error).message)
      }
      continue
    }
    // Resolve's marker export: "|C:ResolveColorBlue |M:Marker name |D:1" after a 1-frame event.
    const resolve = /\|M:([^|]+)/.exec(row)
    if (resolve && clips.length) {
      const c = clips.pop()!
      markers.push({ time: c.recordIn, name: resolve[1].trim() })
    }
  }
  // One event per record range: prefer the video line, drop audio-only twins.
  const byRecord = new Map<string, (typeof clips)[number]>()
  for (const c of clips) {
    const key = `${c.recordIn.toFixed(4)}`
    const prev = byRecord.get(key)
    const isVideo = /V|B/.test(c.track)
    if (!prev || (isVideo && !/V|B/.test(prev.track))) byRecord.set(key, c)
  }
  const ordered = [...byRecord.values()].sort((a, b) => a.recordIn - b.recordIn)
  if (ordered.length) recordOffset = ordered[0].recordIn
  // Sequences often start at 01:00:00:00: rebase record time to zero.
  const base = recordOffset ?? 0
  let cursor = base
  for (const c of ordered) {
    if (c.recordIn > cursor + 1 / fps) warnings.push(`Gap of ${(c.recordIn - cursor).toFixed(2)}s before event at ${c.recordIn.toFixed(2)}s`)
    cursor = Math.max(cursor, c.recordOut)
  }
  return {
    format: 'edl',
    name,
    fps,
    clips: ordered.map(({ name: n, media, sourceIn, sourceOut, recordIn }) => ({ name: n, media, sourceIn, sourceOut, recordIn: recordIn - base })),
    markers: markers.map((m) => ({ ...m, time: Math.max(0, m.time - base) })),
    warnings,
  }
}
