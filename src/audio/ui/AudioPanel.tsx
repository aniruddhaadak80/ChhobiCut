import { useRef } from 'react'
import { AudioLines, Gauge, Mic, Music2, Upload, Wand2 } from 'lucide-react'
import { useT, type MessageKey } from '../../i18n'
import { useProject } from '../../state/store'
import { Button, SectionLabel, Segmented, Slider, Toggle } from '../../components/ui'
import { BEDS } from '../beds'
import { enhanceVoice, MUSIC_ACCEPT, setAudio, uploadMusic } from '../actions'
import { audioActive, audioOf, LUFS_TARGETS, type BedId, type LoudnessTarget } from '../settings'
import { setAudioStatus, useAudioStatus } from '../status'

const dB = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`

/** Audio panel: noise removal, loudness normalisation, background music with auto-ducking. */
export function AudioPanel() {
  const t = useT()
  const raw = useProject((p) => p.audio)
  const hasMedia = useProject((p) => !!p.media)
  const hasWords = useProject((p) => p.words.length > 0)
  const a = audioOf({ audio: raw })
  const denoise = useAudioStatus((s) => s.denoise)
  const progress = useAudioStatus((s) => s.progress)
  const measured = useAudioStatus((s) => s.measuredLufs)
  const bypass = useAudioStatus((s) => s.bypass)
  const musicError = useAudioStatus((s) => s.musicError)
  const fileRef = useRef<HTMLInputElement>(null)
  const active = audioActive(a)
  const musicValue = a.music.source.kind === 'bed' ? a.music.source.id : 'file'

  return (
    <div className="space-y-6" data-testid="audio-panel">
      <div className="space-y-3">
        <p className="text-xs text-muted">{t('audio.intro')}</p>
        <Button size="sm" variant="primary" disabled={!hasMedia} data-testid="audio-enhance" onClick={enhanceVoice}>
          <Wand2 className="size-3.5" /> {t('audio.enhance')}
        </Button>
        {active && (
          <div className="space-y-1.5" data-testid="audio-ab">
            <Segmented
              label={t('audio.ab')}
              value={bypass ? 'a' : 'b'}
              onChange={(v) => setAudioStatus({ bypass: v === 'a' })}
              options={[
                { value: 'a', label: t('audio.ab.original') },
                { value: 'b', label: t('audio.ab.processed') },
              ]}
            />
            <p className="text-[11px] text-muted">{t('audio.ab.hint')}</p>
          </div>
        )}
      </div>

      <section className="space-y-2 rounded-xl border border-line p-3" data-testid="audio-denoise">
        <div className="flex items-center gap-2 text-xs font-semibold">
          <Mic className="size-3.5 text-sun" /> {t('audio.denoise.title')}
        </div>
        <Toggle label={t('audio.denoise')} hint={t('audio.denoise.hint')} checked={a.denoise.enabled} onChange={(v) => setAudio({ denoise: { enabled: v } })} />
        {a.denoise.enabled && (
          <>
            <Slider
              label={t('audio.denoise.strength')}
              value={a.denoise.strength}
              min={0.1}
              max={1}
              step={0.05}
              onChange={(v) => setAudio({ denoise: { strength: v } }, 'audio-denoise')}
              format={(v) => `${Math.round(v * 100)}%`}
            />
            <p className="text-[11px] text-muted" aria-live="polite" data-testid="audio-denoise-status" data-state={denoise}>
              {denoise === 'working'
                ? t('audio.denoise.working', { pct: Math.round(progress * 100) })
                : denoise === 'ready'
                  ? t('audio.denoise.ready')
                  : denoise === 'error'
                    ? t('audio.denoise.error')
                    : hasMedia
                      ? ''
                      : t('audio.needMedia')}
            </p>
          </>
        )}
      </section>

      <section className="space-y-2 rounded-xl border border-line p-3" data-testid="audio-loudness">
        <div className="flex items-center gap-2 text-xs font-semibold">
          <Gauge className="size-3.5 text-sun" /> {t('audio.loudness.title')}
        </div>
        <Segmented<LoudnessTarget>
          label={t('audio.loudness')}
          value={a.loudness.target}
          onChange={(v) => setAudio({ loudness: { target: v } })}
          options={[
            { value: 'off', label: t('audio.loudness.off') },
            { value: '-14', label: '−14 LUFS', title: t('audio.loudness.14') },
            { value: '-16', label: '−16 LUFS', title: t('audio.loudness.16') },
          ]}
        />
        <p className="text-[11px] text-muted">{a.loudness.target === '-16' ? t('audio.loudness.16') : a.loudness.target === '-14' ? t('audio.loudness.14') : t('audio.loudness.hint')}</p>
        {a.loudness.target !== 'off' && (
          <>
            <Slider
              label={t('audio.loudness.peak')}
              value={a.loudness.truePeak}
              min={-3}
              max={-0.5}
              step={0.5}
              onChange={(v) => setAudio({ loudness: { truePeak: v } }, 'audio-peak')}
              format={(v) => `${v.toFixed(1)} dBTP`}
            />
            {measured != null && (
              <p className="font-mono text-[11px] text-muted tabular-nums" data-testid="audio-measured">
                {t('audio.loudness.measured', { lufs: measured.toFixed(1), gain: dB(LUFS_TARGETS[a.loudness.target] - measured) })}
              </p>
            )}
          </>
        )}
      </section>

      <section className="space-y-2 rounded-xl border border-line p-3" data-testid="audio-music">
        <div className="flex items-center gap-2 text-xs font-semibold">
          <Music2 className="size-3.5 text-sun" /> {t('audio.music.title')}
        </div>
        <Toggle label={t('audio.music')} hint={t('audio.music.hint')} checked={a.music.enabled} onChange={(v) => setAudio({ music: { enabled: v } })} />
        {a.music.enabled && (
          <>
            <SectionLabel>{t('audio.music.source')}</SectionLabel>
            <div role="radiogroup" aria-label={t('audio.music.source')} className="grid grid-cols-2 gap-1.5">
              {BEDS.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  role="radio"
                  aria-checked={musicValue === b.id}
                  data-testid={`audio-bed-${b.id}`}
                  onClick={() => setAudio({ music: { source: { kind: 'bed', id: b.id as BedId } } })}
                  className={`rounded-lg border px-2.5 py-2 text-left text-xs transition-colors ${musicValue === b.id ? 'border-sun bg-sun/10 text-fg' : 'border-line text-muted hover:text-fg'}`}
                >
                  <span className="block font-semibold">{t(`audio.bed.${b.id}` as MessageKey)}</span>
                  <span className="text-[10px]">{b.bpm} BPM · CC0</span>
                </button>
              ))}
              <button
                type="button"
                role="radio"
                aria-checked={musicValue === 'file'}
                data-testid="audio-music-upload"
                onClick={() => fileRef.current?.click()}
                className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors ${musicValue === 'file' ? 'border-sun bg-sun/10 text-fg' : 'border-dashed border-line text-muted hover:text-fg'}`}
              >
                <Upload className="size-3.5 shrink-0" />
                <span className="min-w-0 truncate">{a.music.source.kind === 'file' ? a.music.source.name : t('audio.music.upload')}</span>
              </button>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept={MUSIC_ACCEPT}
              className="hidden"
              data-testid="audio-music-file"
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) void uploadMusic(f)
              }}
            />
            {musicError && a.music.source.kind === 'file' && <p className="text-[11px] text-cut">{t('audio.music.error')}</p>}
            <Slider label={t('audio.music.volume')} value={a.music.volumeDb} min={-36} max={-3} step={1} onChange={(v) => setAudio({ music: { volumeDb: v } }, 'audio-mvol')} format={(v) => `${v} dB`} />
            <Toggle
              label={t('audio.music.duck')}
              hint={hasWords ? t('audio.music.duck.hint') : t('audio.music.duck.energy')}
              checked={a.music.duck}
              onChange={(v) => setAudio({ music: { duck: v } })}
            />
            {a.music.duck && (
              <Slider label={t('audio.music.duckDepth')} value={a.music.duckDb} min={3} max={24} step={1} onChange={(v) => setAudio({ music: { duckDb: v } }, 'audio-duck')} format={(v) => `−${v} dB`} />
            )}
            <div className="grid grid-cols-2 gap-3">
              <Slider label={t('audio.music.fadeIn')} value={a.music.fadeIn} min={0} max={5} step={0.5} onChange={(v) => setAudio({ music: { fadeIn: v } }, 'audio-fin')} format={(v) => `${v}s`} />
              <Slider label={t('audio.music.fadeOut')} value={a.music.fadeOut} min={0} max={5} step={0.5} onChange={(v) => setAudio({ music: { fadeOut: v } }, 'audio-fout')} format={(v) => `${v}s`} />
            </div>
          </>
        )}
      </section>

      <p className="flex items-start gap-2 text-[11px] text-muted">
        <AudioLines className="mt-0.5 size-3.5 shrink-0" /> {t('audio.privacy')}
      </p>
    </div>
  )
}
