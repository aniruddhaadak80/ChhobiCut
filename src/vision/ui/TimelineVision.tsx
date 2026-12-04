import { useT } from '../../i18n'
import { useProject } from '../../state/store'
import { visionOf } from '../types'

/** Shot-change markers and black ranges drawn over the timeline (pointer-transparent). */
export function ShotMarkers({ pps, height }: { pps: number; height: number }) {
  const v = visionOf({ vision: useProject((p) => p.vision) })
  if (!v.markers || (!v.shots.length && !v.blacks.length)) return null
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0" style={{ height }} aria-hidden data-testid="vision-markers">
      {v.blacks.map((b) => (
        <div key={`b${b.start}`} className="absolute top-3 bg-black/60 dark:bg-white/20" style={{ left: b.start * pps, width: Math.max(2, (b.end - b.start) * pps), height: height - 12 }} />
      ))}
      {v.shots.slice(1).map((s) => (
        <div key={`s${s.start}`} className="absolute top-3 w-px bg-sky-500/80" style={{ left: s.start * pps, height: height - 12 }} data-testid="vision-marker">
          <div className="absolute -left-[3px] top-0 size-[7px] rotate-45 bg-sky-500" />
        </div>
      ))}
    </div>
  )
}

export function DropHint({ show }: { show: boolean }) {
  const t = useT()
  if (!show) return null
  return (
    <div className="pointer-events-none absolute inset-0 grid place-items-center rounded-lg border-2 border-dashed border-sun bg-sun/10 text-xs font-semibold" role="status">
      {t('vision.timeline.drop')}
    </div>
  )
}
