import { useId, useMemo, useRef, useState } from 'react'
import { Music2 } from 'lucide-react'
import { toast } from '../../app/toast'
import { useT } from '../../i18n'
import { formatTime } from '../../lib/media'
import { getAssetBlob } from '../../broll/assets'
import { Button, Dialog, Toggle } from '../../components/ui'
import { analyzeBlob } from '../../beat/browser'
import type { BeatAnalysis } from '../../beat/detect'
import { buildMontage, planMontage } from '../../beat/montage'
import { beatSync, musicOffsetOf } from '../../beat/sync'
import { addMedia } from '../ops'
import { editTimeline, setNleUi, useActiveSequence, useNleUi, useTimeline } from '../state'
import { probeMedia } from '../actions'
import type { MediaRef } from '../schema'

/** Beat sync: analyse a song on-device, snap the active sequence to it, or cut a highlight montage. */
export function BeatSyncDialog() {
  const t = useT()
  const open = useNleUi((s) => s.dialog === 'beat')
  return (
    <Dialog open={open} onClose={() => setNleUi({ dialog: null })} title={t('beat.title')}>
      {open && <BeatSyncBody />}
    </Dialog>
  )
}

interface MusicChoice {
  key: string
  label: string
  /** Sequence time of music time 0. */
  offset: number
  media: MediaRef
}

function BeatSyncBody() {
  const t = useT()
  const ids = useId()
  const tl = useTimeline()
  const seq = useActiveSequence()
  const choices = useMemo<MusicChoice[]>(() => {
    const out: MusicChoice[] = []
    for (const tr of seq.tracks) {
      if (tr.kind !== 'audio') continue
      for (const c of tr.clips) {
        if (c.source.type !== 'media') continue
        const id = c.source.mediaId
        const m = tl.media.find((x) => x.id === id)
        if (!m || m.kind === 'image') continue
        out.push({ key: c.id, label: t('beat.fromTimeline', { name: m.name, at: formatTime(c.start, true) }), offset: musicOffsetOf(c), media: m })
      }
    }
    return out
  }, [seq, tl.media, t])
  const [pick, setPick] = useState<string>(() => choices[0]?.key ?? '')
  const [file, setFile] = useState<{ blob: Blob; name: string } | null>(null)
  const [analysis, setAnalysis] = useState<BeatAnalysis | null>(null)
  const [busy, setBusy] = useState(false)
  const [markers, setMarkers] = useState(true)
  const [snapCuts, setSnapCuts] = useState(true)
  const [barsOnly, setBarsOnly] = useState(false)
  const [transitions, setTransitions] = useState(true)
  const [dissolves, setDissolves] = useState(false)
  const [pulse, setPulse] = useState(true)
  const [length, setLength] = useState(30)
  const [beatsPerShot, setBeatsPerShot] = useState(4)
  const fileRef = useRef<HTMLInputElement>(null)
  const chosen = choices.find((c) => c.key === pick)
  const videos = tl.media.filter((m) => m.kind === 'video' && m.duration > 0.5)

  const source = (): { blob: Blob; offset: number } | null => {
    if (file) return { blob: file.blob, offset: 0 }
    if (!chosen) return null
    const blob = getAssetBlob(chosen.media.id)
    return blob ? { blob, offset: chosen.offset } : null
  }

  const analyse = async () => {
    const src = source()
    if (!src) return toast(t('beat.noMusic'), { kind: 'error' })
    setBusy(true)
    setAnalysis(null)
    try {
      setAnalysis(await analyzeBlob(src.blob))
    } catch (e) {
      toast(t('beat.failed', { error: (e as Error).message }), { kind: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const apply = () => {
    if (!analysis) return
    const offset = file ? 0 : (chosen?.offset ?? 0)
    let report: ReturnType<typeof beatSync>['report'] | null = null
    const ok = editTimeline((cur, env) => {
      const r = beatSync(cur, analysis, { offset, markers, snapCuts, grid: barsOnly ? 'downbeats' : 'beats', transitions: transitions ? (dissolves ? { add: 'dissolve' } : 'retime') : false, pulse }, env)
      report = r.report
      return r.timeline
    })
    const r = report as ReturnType<typeof beatSync>['report'] | null
    if (ok && r) toast(t('beat.applied', { cuts: r.cutsSnapped, moved: r.clipsMoved, transitions: r.transitions, pulses: r.pulses, markers: r.markers }))
  }

  const montage = async () => {
    if (!analysis) return
    if (!videos.length) return toast(t('beat.montageNoClips'), { kind: 'error' })
    setBusy(true)
    try {
      const sources = []
      for (const m of videos) {
        const blob = getAssetBlob(m.id)
        const energy = blob && m.hasAudio !== false ? (await analyzeBlob(blob).catch(() => null))?.energy : undefined
        sources.push({ id: m.id, duration: m.duration, energy: energy ?? { hop: 0.1, values: [] } })
      }
      // The music must be in the bin for the montage's A1 clip.
      let musicRef = file ? null : (chosen?.media ?? null)
      if (file && !musicRef) {
        musicRef = await probeMedia(new File([file.blob], file.name, { type: file.blob.type }))
        const { setAssetBlob } = await import('../../broll/assets')
        setAssetBlob(musicRef.id, file.blob)
      }
      if (!musicRef) return
      const ref = musicRef
      const plan = planMontage(analysis, sources, { targetDuration: length, beatsPerShot })
      const ok = editTimeline((cur) => {
        const withMusic = cur.media.some((m) => m.id === ref.id) ? cur : addMedia(cur, ref)
        return buildMontage(withMusic, plan, { name: t('beat.montage'), aspect: seq.aspect, musicMediaId: ref.id }).timeline
      })
      if (ok) {
        toast(t('beat.montageDone', { shots: plan.shots.length, seconds: Math.round(plan.duration) }))
        setNleUi({ dialog: null })
      }
    } catch (e) {
      toast(t('beat.failed', { error: (e as Error).message }), { kind: 'error' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4 text-sm" data-testid="beat-sync">
      <p className="text-muted">{t('beat.intro')}</p>
      <div className="flex flex-col gap-2">
        <label htmlFor={`${ids}-music`} className="font-medium">
          {t('beat.music')}
        </label>
        <select
          id={`${ids}-music`}
          className="h-10 rounded-lg border border-line bg-raised px-3 text-fg"
          value={file ? '__file' : pick}
          onChange={(e) => {
            if (e.target.value === '__file') fileRef.current?.click()
            else {
              setFile(null)
              setPick(e.target.value)
              setAnalysis(null)
            }
          }}
          data-testid="beat-music"
        >
          {!choices.length && !file && <option value="">{t('beat.noMusic')}</option>}
          {choices.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
          {file && <option value="__file">{file.name}</option>}
          <option value="__file">{t('beat.pickFile')}</option>
        </select>
        <input
          ref={fileRef}
          type="file"
          accept="audio/*,video/*"
          className="sr-only"
          aria-label={t('beat.pickFile')}
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) {
              setFile({ blob: f, name: f.name })
              setAnalysis(null)
            }
            e.target.value = ''
          }}
        />
        <Button variant="primary" onClick={analyse} disabled={busy || (!chosen && !file)} data-testid="beat-analyze">
          <Music2 className="size-4" aria-hidden />
          {busy && !analysis ? t('beat.analyzing') : t('beat.analyze')}
        </Button>
        <p role="status" aria-live="polite" className="min-h-5 text-muted" data-testid="beat-result">
          {analysis
            ? analysis.bpm
              ? t('beat.result', { bpm: analysis.bpm, bars: analysis.downbeats.length, confidence: Math.round(analysis.confidence * 100) })
              : t('beat.noBeat')
            : ''}
        </p>
      </div>
      {analysis && analysis.beats.length > 1 && (
        <>
          <fieldset className="flex flex-col gap-2 rounded-xl border border-line p-3">
            <Toggle label={t('beat.markers')} checked={markers} onChange={setMarkers} />
            <Toggle label={t('beat.snapCuts')} checked={snapCuts} onChange={setSnapCuts} />
            <Toggle label={t('beat.barsOnly')} checked={barsOnly} onChange={setBarsOnly} />
            <Toggle label={t('beat.transitions')} checked={transitions} onChange={setTransitions} />
            {transitions && <Toggle label={t('beat.addDissolves')} checked={dissolves} onChange={setDissolves} />}
            <Toggle label={t('beat.pulse')} checked={pulse} onChange={setPulse} />
            <Button variant="primary" onClick={apply} disabled={busy} data-testid="beat-apply">
              {t('beat.apply')}
            </Button>
          </fieldset>
          <fieldset className="flex flex-col gap-2 rounded-xl border border-line p-3">
            <legend className="px-1 font-medium">{t('beat.montage')}</legend>
            <p className="text-muted">{t('beat.montageHint')}</p>
            <div className="flex flex-wrap gap-3">
              <label className="flex items-center gap-2">
                {t('beat.montageLength')}
                <input type="number" min={5} max={600} value={length} onChange={(e) => setLength(Math.max(5, Math.min(600, Number(e.target.value) || 30)))} className="h-9 w-20 rounded-lg border border-line bg-raised px-2 text-fg" />
              </label>
              <label className="flex items-center gap-2">
                {t('beat.beatsPerShot')}
                <select value={beatsPerShot} onChange={(e) => setBeatsPerShot(Number(e.target.value))} className="h-9 rounded-lg border border-line bg-raised px-2 text-fg">
                  {[1, 2, 4, 8].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <Button onClick={montage} disabled={busy || !videos.length} data-testid="beat-montage">
              {t('beat.makeMontage')}
            </Button>
            {!videos.length && <p className="text-muted">{t('beat.montageNoClips')}</p>}
          </fieldset>
        </>
      )}
    </div>
  )
}
