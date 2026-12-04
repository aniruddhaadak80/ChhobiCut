import { Diamond, Unlink } from 'lucide-react'
import { useId } from 'react'
import { useT, type MessageKey } from '../../i18n'
import { cx } from '../../lib/cx'
import { baseValue, valueAt } from '../keyframes'
import { clipDuration, findClip } from '../model'
import { DIRECTIONS, EASINGS, TRANSITION_TYPES, type Clip, type Easing, type KeyframeProp, type Track } from '../schema'
import { editTimeline, useActiveSequence, useNleEnv, useNleUi } from '../state'

const PROPS: { prop: KeyframeProp; label: MessageKey; min: number; max: number; step: number }[] = [
  { prop: 'x', label: 'nle.inspector.x', min: -0.5, max: 1.5, step: 0.005 },
  { prop: 'y', label: 'nle.inspector.y', min: -0.5, max: 1.5, step: 0.005 },
  { prop: 'scale', label: 'nle.inspector.scale', min: 0, max: 4, step: 0.01 },
  { prop: 'rotation', label: 'nle.inspector.rotation', min: -180, max: 180, step: 1 },
  { prop: 'opacity', label: 'nle.inspector.opacity', min: 0, max: 1, step: 0.01 },
]
const VOLUME = { prop: 'volume' as const, label: 'nle.inspector.volume' as MessageKey, min: 0, max: 2, step: 0.01 }

const field = 'h-8 w-full rounded-lg border border-line bg-raised px-2 text-xs'

/** Motion, volume, keyframes, text and transition of the selected clip. */
export function Inspector() {
  const t = useT()
  const seq = useActiveSequence()
  const env = useNleEnv()
  const selection = useNleUi((s) => s.selection)
  const time = useNleUi((s) => s.time)
  const found = selection.length === 1 ? findClip(seq, selection[0]) : null
  return (
    <aside className="oc-scroll shrink-0 overflow-y-auto border-line bg-surface/70 p-3 max-lg:max-h-72 max-lg:border-t lg:w-72 lg:border-l" aria-label={t('nle.inspector')} data-testid="nle-inspector">
      {found ? <ClipInspector clip={found.clip} track={found.track} local={Math.max(0, Math.min(clipDuration(found.clip, env), time - found.clip.start))} /> : <p className="text-xs text-muted">{t('nle.empty')}</p>}
    </aside>
  )
}

function ClipInspector({ clip, track, local }: { clip: Clip; track: Track; local: number }) {
  const t = useT()
  const visual = track.kind !== 'audio'
  const disabled = !!track.locked
  const props = visual ? PROPS : [VOLUME]
  const src = clip.source
  const kfAt = (p: KeyframeProp) => clip.keyframes?.[p]?.find((k) => Math.abs(k.t - local) < 1 / 60)
  const anyAt = props.map((p) => kfAt(p.prop)).find(Boolean)
  return (
    <fieldset disabled={disabled} className="space-y-3 disabled:opacity-60" data-testid="nle-clip-inspector" data-clip-id={clip.id}>
      <legend className="sr-only">{t('nle.inspector')}</legend>
      {visual && (
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{t('nle.inspector.position')}</p>
      )}
      {props.map((p) => (
        <PropRow key={p.prop} clip={clip} def={p} local={local} hasKf={!!kfAt(p.prop)} />
      ))}
      {anyAt && (
        <Select
          label={t('nle.inspector.easing')}
          value={typeof anyAt.ease === 'string' ? anyAt.ease : 'linear'}
          options={EASINGS.map((e) => [e, t(`nle.easing.${e}` as MessageKey)])}
          testId="nle-easing"
          onChange={(v) => {
            for (const p of props) {
              const k = kfAt(p.prop)
              if (k) editTimeline({ op: 'setKeyframe', clip: clip.id, prop: p.prop, t: k.t, value: k.v, ease: v as Easing }, { key: `ease:${clip.id}` })
            }
          }}
        />
      )}
      {(src.type === 'media' || src.type === 'main') && visual && (
        <Select
          label={t('nle.inspector.fit')}
          value={clip.fit ?? 'contain'}
          options={[
            ['contain', t('nle.inspector.fit.contain')],
            ['cover', t('nle.inspector.fit.cover')],
          ]}
          onChange={(v) => editTimeline({ op: 'setClip', clip: clip.id, fit: v as 'cover' | 'contain' })}
        />
      )}
      {(src.type === 'media' || src.type === 'main') && (
        <Select
          label={t('nle.inspector.speed')}
          value={String(clip.speed ?? 1)}
          options={['0.25', '0.5', '0.75', '1', '1.25', '1.5', '2', '3', '4'].map((v) => [v, `${v}×`])}
          onChange={(v) => editTimeline({ op: 'setClip', clip: clip.id, speed: Number(v) })}
        />
      )}
      {src.type === 'text' && <TextFields clip={clip} />}
      {src.type === 'color' && (
        <ColorField label={t('nle.clip.color')} value={src.color} onChange={(c) => editTimeline({ op: 'setClip', clip: clip.id, color: c }, { key: `color:${clip.id}` })} />
      )}
      <TransitionFields clip={clip} audio={!visual} />
      {clip.link && (
        <button type="button" className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs text-muted hover:bg-raised hover:text-fg" onClick={() => editTimeline({ op: 'unlinkClips', clips: [clip.id] })}>
          <Unlink className="size-3.5" />
          {t('nle.unlink')}
        </button>
      )}
    </fieldset>
  )
}

function PropRow({ clip, def, local, hasKf }: { clip: Clip; def: (typeof PROPS)[number]; local: number; hasKf: boolean }) {
  const t = useT()
  const id = useId()
  const kfs = clip.keyframes?.[def.prop]
  const value = valueAt(kfs, local, baseValue(clip, def.prop))
  const label = t(def.label)
  const set = (v: number) => {
    if (kfs?.length) editTimeline({ op: 'setKeyframe', clip: clip.id, prop: def.prop, t: local, value: v }, { key: `kf:${clip.id}:${def.prop}` })
    else if (def.prop === 'volume') editTimeline({ op: 'setClip', clip: clip.id, volume: v }, { key: `vol:${clip.id}` })
    else editTimeline({ op: 'setClip', clip: clip.id, transform: { [def.prop]: v } }, { key: `tf:${clip.id}:${def.prop}` })
  }
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="w-16 shrink-0 text-xs text-muted">
        {label}
      </label>
      <input id={id} type="range" min={def.min} max={def.max} step={def.step} value={value} onChange={(e) => set(Number(e.target.value))} className="min-w-0 flex-1 accent-sun" data-testid={`nle-prop-${def.prop}`} />
      <span className="w-10 text-right font-mono text-[10px] tabular-nums text-muted">{def.prop === 'rotation' ? Math.round(value) : value.toFixed(2)}</span>
      <button
        type="button"
        aria-pressed={hasKf}
        aria-label={t(hasKf ? 'nle.inspector.removeKeyframe' : 'nle.inspector.keyframe', { prop: label })}
        title={`${t(hasKf ? 'nle.inspector.removeKeyframe' : 'nle.inspector.keyframe', { prop: label })}${kfs?.length ? ` · ${t('nle.inspector.keyframes', { count: kfs.length })}` : ''}`}
        data-testid={`nle-kf-${def.prop}`}
        className={cx('grid size-7 shrink-0 place-items-center rounded-md hover:bg-raised', hasKf ? 'text-sun' : kfs?.length ? 'text-fg' : 'text-muted')}
        onClick={() =>
          editTimeline(hasKf ? { op: 'removeKeyframe', clip: clip.id, prop: def.prop, t: local } : { op: 'setKeyframe', clip: clip.id, prop: def.prop, t: local, value })
        }
      >
        <Diamond className={cx('size-3.5', hasKf && 'fill-current')} />
      </button>
    </div>
  )
}

function Select({ label, value, options, onChange, testId }: { label: string; value: string; options: (readonly [string, string])[]; onChange: (v: string) => void; testId?: string }) {
  const id = useId()
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="w-16 shrink-0 text-xs text-muted">
        {label}
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={field} data-testid={testId}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </div>
  )
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const id = useId()
  const hex = /^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="w-16 shrink-0 text-xs text-muted">
        {label}
      </label>
      <input id={id} type="color" value={hex} onChange={(e) => onChange(e.target.value)} className="h-8 w-12 cursor-pointer rounded border border-line bg-raised" />
    </div>
  )
}

function TextFields({ clip }: { clip: Clip }) {
  const t = useT()
  const id = useId()
  const src = clip.source
  if (src.type !== 'text') return null
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="text-xs text-muted">
        {t('nle.inspector.text')}
      </label>
      <textarea
        id={id}
        value={src.text}
        rows={2}
        maxLength={2000}
        data-testid="nle-text"
        onChange={(e) => editTimeline({ op: 'setClip', clip: clip.id, text: { text: e.target.value } }, { key: `text:${clip.id}` })}
        className="w-full resize-y rounded-lg border border-line bg-raised p-2 text-sm"
      />
      <div className="flex items-center gap-2">
        <label htmlFor={`${id}-size`} className="w-16 shrink-0 text-xs text-muted">
          {t('nle.inspector.textSize')}
        </label>
        <input
          id={`${id}-size`}
          type="range"
          min={0.02}
          max={0.25}
          step={0.005}
          value={src.size ?? 0.07}
          onChange={(e) => editTimeline({ op: 'setClip', clip: clip.id, text: { size: Number(e.target.value) } }, { key: `tsize:${clip.id}` })}
          className="min-w-0 flex-1 accent-sun"
        />
      </div>
      <ColorField label={t('nle.inspector.textColor')} value={src.color ?? '#ffffff'} onChange={(c) => editTimeline({ op: 'setClip', clip: clip.id, text: { color: c } }, { key: `tcolor:${clip.id}` })} />
      <ColorField label={t('nle.inspector.background')} value={src.background ?? '#000000'} onChange={(c) => editTimeline({ op: 'setClip', clip: clip.id, text: { background: c } }, { key: `tbg:${clip.id}` })} />
    </div>
  )
}

function TransitionFields({ clip, audio }: { clip: Clip; audio: boolean }) {
  const t = useT()
  const tr = clip.transitionIn
  const types = audio ? (['dissolve', 'dip'] as const) : TRANSITION_TYPES
  return (
    <div className="space-y-2 border-t border-line pt-3">
      <Select
        label={t('nle.inspector.transition')}
        value={tr?.type ?? ''}
        testId="nle-transition"
        options={[['', t('nle.transition.none')], ...types.map((x) => [x, t(`nle.transition.${x}` as MessageKey)] as const)]}
        onChange={(v) =>
          editTimeline({
            op: 'setTransition',
            clip: clip.id,
            transition: v ? { type: v as (typeof TRANSITION_TYPES)[number], duration: tr?.duration ?? 0.5, ...(v === 'push' || v === 'wipe' ? { direction: tr?.direction ?? 'left' } : {}) } : null,
          })
        }
      />
      {tr && (
        <>
          <Select
            label={t('nle.inspector.transitionDuration')}
            value={String(tr.duration)}
            options={['0.25', '0.5', '0.75', '1', '1.5', '2'].map((v) => [v, `${v}s`])}
            onChange={(v) => editTimeline({ op: 'setTransition', clip: clip.id, transition: { ...tr, duration: Number(v) } })}
          />
          {(tr.type === 'push' || tr.type === 'wipe') && (
            <Select
              label={t('nle.inspector.direction')}
              value={tr.direction ?? 'left'}
              options={DIRECTIONS.map((d) => [d, t(`nle.direction.${d}` as MessageKey)])}
              onChange={(v) => editTimeline({ op: 'setTransition', clip: clip.id, transition: { ...tr, direction: v as (typeof DIRECTIONS)[number] } })}
            />
          )}
          <Select
            label={t('nle.inspector.easing')}
            value={typeof tr.ease === 'string' ? tr.ease : 'linear'}
            options={EASINGS.filter((e) => e !== 'hold').map((e) => [e, t(`nle.easing.${e}` as MessageKey)])}
            onChange={(v) => editTimeline({ op: 'setTransition', clip: clip.id, transition: { ...tr, ease: v as Easing } })}
          />
        </>
      )}
    </div>
  )
}
