import { Crosshair, Music2, ZoomIn } from 'lucide-react'
import { useT } from '../../i18n'
import { useProject } from '../../state/store'
import { Button, SectionLabel, Slider, Toggle } from '../../components/ui'
import { fxOf } from '../fx'
import { runFaceTracking, setFx } from '../fx-actions'
import type { RunFn } from './types'

/** Auto-zoom, face-tracking reframe and auto sound effects. */
export function FxSection({ busy, run, onNote }: { busy: boolean; run: RunFn; onNote: (s: string) => void }) {
  const t = useT()
  const fxRaw = useProject((p) => p.fx)
  const fx = fxOf({ fx: fxRaw })
  const hasMedia = useProject((p) => !!p.media)
  const hasWords = useProject((p) => p.words.length > 0)
  const tracked = !!fx.track?.points.length
  return (
    <section className="space-y-3" data-testid="ai-fx">
      <SectionLabel>{t('ai.fx.title')}</SectionLabel>
      <p className="text-xs text-muted">{t('ai.fx.intro')}</p>

      <div className="rounded-xl border border-line p-3 space-y-2">
        <div className="flex items-center gap-2 text-xs font-semibold">
          <ZoomIn className="size-3.5 text-sun" /> {t('ai.fx.zoom.title')}
        </div>
        <div data-testid="ai-zoom">
          <Toggle label={t('ai.fx.zoom')} hint={hasWords ? t('ai.fx.zoom.hint') : t('ai.needWords')} checked={fx.zoom.enabled} onChange={(v) => setFx((f) => ({ zoom: { ...f.zoom, enabled: v } }))} />
        </div>
        {fx.zoom.enabled && (
          <Slider
            label={t('ai.fx.zoom.intensity')}
            value={fx.zoom.intensity}
            min={0.1}
            max={1}
            step={0.05}
            onChange={(v) => setFx((f) => ({ zoom: { ...f.zoom, intensity: v } }), 'fx-zoom')}
            format={(v) => `${Math.round(v * 100)}%`}
          />
        )}
      </div>

      <div className="rounded-xl border border-line p-3 space-y-2">
        <div className="flex items-center gap-2 text-xs font-semibold">
          <Crosshair className="size-3.5 text-sun" /> {t('ai.fx.track.title')}
        </div>
        <p className="text-xs text-muted">{t('ai.fx.track.hint')}</p>
        <Button
          size="sm"
          disabled={!hasMedia || busy}
          data-testid="ai-track"
          onClick={async () => {
            const r = await run('track', (_l, signal, onProgress) => runFaceTracking((p) => onProgress({ stage: 'track', progress: p }), signal))
            if (r) onNote(r.coverage > 0 ? t('ai.fx.track.done', { pct: Math.round(r.coverage * 100) }) : t('ai.fx.track.none'))
          }}
        >
          <Crosshair className="size-3.5" /> {tracked ? t('ai.fx.track.again') : t('ai.fx.track.run')}
        </Button>
        {tracked && (
          <div data-testid="ai-track-toggle">
            <Toggle label={t('ai.fx.track.follow')} checked={fx.faceTrack} onChange={(v) => setFx({ faceTrack: v })} hint={t('ai.fx.track.coverage', { pct: Math.round((fx.track?.coverage ?? 0) * 100) })} />
          </div>
        )}
      </div>

      <div className="rounded-xl border border-line p-3 space-y-2">
        <div className="flex items-center gap-2 text-xs font-semibold">
          <Music2 className="size-3.5 text-sun" /> {t('ai.fx.sfx.title')}
        </div>
        <div data-testid="ai-sfx">
          <Toggle label={t('ai.fx.sfx')} hint={t('ai.fx.sfx.hint')} checked={fx.sfx.enabled} onChange={(v) => setFx((f) => ({ sfx: { ...f.sfx, enabled: v } }))} />
        </div>
        {fx.sfx.enabled && (
          <Slider
            label={t('ai.fx.sfx.volume')}
            value={fx.sfx.volume}
            min={0.05}
            max={1}
            step={0.05}
            onChange={(v) => setFx((f) => ({ sfx: { ...f.sfx, volume: v } }), 'fx-sfx')}
            format={(v) => `${Math.round(v * 100)}%`}
          />
        )}
      </div>
    </section>
  )
}
