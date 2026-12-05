import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from 'react'
import { FileUp, RotateCcw, ScanSearch, X } from 'lucide-react'
import { useT, type MessageKey } from '../../i18n'
import { toast } from '../../app/toast'
import { useProject } from '../../state/store'
import { Button, SectionLabel, Segmented, Slider, Toggle } from '../../components/ui'
import { cx } from '../../lib/cx'
import { detectProjectLog, importLut, patchGrade, patchLook } from '../actions'
import { makeCurve } from '../grade'
import { onScopeFrame } from '../scope-source'
import { ScopeRenderer, VECTOR_TARGETS, chroma, drawScope2D, type ScopeKind } from '../scopes'
import { DEFAULT_GRADE, IDENTITY_CURVE, LOG_PROFILES, motionOf, NEUTRAL_WHEEL, TRANSITION_KINDS, type CurvePoints, type Curves, type Grade, type LogProfile, type TransitionKind, type Wheel } from '../types'

const selectCls = 'w-full rounded-xl border border-line bg-raised px-3 py-2 text-sm text-fg focus-visible:outline-2 focus-visible:outline-sun'
const pctFmt = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}`

export function ColorTab() {
  const t = useT()
  const motion = useProject((p) => p.motion)
  const m = motionOf({ motion })
  const g = m.grade
  const look = m.look
  const set = (patch: Partial<Grade>, key?: string) => patchGrade(patch, key)
  const lutRef = useRef<HTMLInputElement>(null)
  const [detecting, setDetecting] = useState(false)
  const logId = useId()
  const trId = useId()

  return (
    <div className="space-y-6">
      <Scopes />

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <SectionLabel>{t('motion.color.title')}</SectionLabel>
          <Button size="sm" variant="ghost" onClick={() => set({ ...DEFAULT_GRADE, lut: g.lut, lutStrength: g.lutStrength })} data-testid="grade-reset">
            <RotateCcw className="size-3.5" />
            {t('motion.color.reset')}
          </Button>
        </div>
        <Toggle label={t('motion.color.enabled')} checked={g.enabled} onChange={(v) => set({ enabled: v })} />
        <div className="space-y-1">
          <label htmlFor={logId} className="text-[13px] text-muted">
            {t('motion.color.log')}
          </label>
          <div className="flex gap-2">
            <select id={logId} className={selectCls} value={g.log} onChange={(e) => set({ log: e.target.value as LogProfile })} data-testid="grade-log">
              {LOG_PROFILES.map((l) => (
                <option key={l} value={l}>
                  {t(`motion.log.${l}` as MessageKey)}
                </option>
              ))}
            </select>
          </div>
          <Button
            size="sm"
            className="mt-1 w-full"
            disabled={detecting}
            data-testid="grade-detect-log"
            onClick={async () => {
              setDetecting(true)
              try {
                const r = await detectProjectLog()
                if (r.isLog) {
                  set({ log: r.profile })
                  toast(t('motion.color.logFound', { profile: t(`motion.log.${r.profile}` as MessageKey), pct: Math.round(r.confidence * 100) }), { kind: 'success' })
                } else toast(t('motion.color.logNotFound'))
              } catch (e) {
                toast((e as Error).message, { kind: 'error' })
              } finally {
                setDetecting(false)
              }
            }}
          >
            <ScanSearch className="size-3.5" />
            {detecting ? t('motion.color.logDetecting') : t('motion.color.logDetect')}
          </Button>
        </div>
        <Slider label={t('motion.color.exposure')} value={g.exposure} min={-2} max={2} step={0.05} onChange={(v) => set({ exposure: v }, 'g-exp')} format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(2)} EV`} />
        <Slider label={t('motion.color.contrast')} value={g.contrast} min={-1} max={1} onChange={(v) => set({ contrast: v }, 'g-con')} format={pctFmt} />
        <Slider label={t('motion.color.saturation')} value={g.saturation} min={0} max={2} onChange={(v) => set({ saturation: v }, 'g-sat')} format={(v) => `${Math.round(v * 100)}%`} />
        <Slider label={t('motion.color.temperature')} value={g.temperature} min={-1} max={1} onChange={(v) => set({ temperature: v }, 'g-tmp')} format={pctFmt} />
        <Slider label={t('motion.color.tint')} value={g.tint} min={-1} max={1} onChange={(v) => set({ tint: v }, 'g-tnt')} format={pctFmt} />
      </section>

      <section className="space-y-3">
        <SectionLabel>{t('motion.color.wheels')}</SectionLabel>
        <p className="text-[11px] text-muted">{t('motion.color.wheelHint')}</p>
        <div className="grid grid-cols-3 gap-2">
          {(['lift', 'gamma', 'gain'] as const).map((k) => (
            <ColorWheel key={k} label={t(`motion.color.${k}`)} value={g[k]} onChange={(w) => set({ [k]: w }, `g-${k}`)} levelLabel={t('motion.color.level', { name: t(`motion.color.${k}`) })} />
          ))}
        </div>
      </section>

      <CurvesEditor curves={g.curves} onChange={(c) => set({ curves: c }, 'g-curve')} />

      <section className="space-y-3">
        <SectionLabel>{t('motion.color.lut')}</SectionLabel>
        <input
          ref={lutRef}
          type="file"
          accept=".cube"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          data-testid="lut-file"
          onChange={async (e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (!f) return
            try {
              await importLut(f)
            } catch (err) {
              toast(t('motion.color.lutError', { message: (err as Error).message }), { kind: 'error' })
            }
          }}
        />
        {g.lut ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 text-sm" data-testid="lut-name">
            <span className="truncate">
              {g.lut.name} <span className="font-mono text-[11px] text-muted">{g.lut.size}³</span>
            </span>
            <button type="button" aria-label={t('motion.color.lutRemove')} className="rounded-lg p-1 text-muted hover:text-cut" onClick={() => set({ lut: null })}>
              <X className="size-4" />
            </button>
          </div>
        ) : (
          <p className="text-[11px] text-muted">{t('motion.color.lutNone')}</p>
        )}
        <Button size="sm" className="w-full" onClick={() => lutRef.current?.click()} data-testid="lut-import">
          <FileUp className="size-3.5" />
          {t('motion.color.lutImport')}
        </Button>
        {g.lut && <Slider label={t('motion.color.lutStrength')} value={g.lutStrength} min={0} max={1} onChange={(v) => set({ lutStrength: v }, 'g-lut')} format={(v) => `${Math.round(v * 100)}%`} />}
      </section>

      <section className="space-y-3">
        <SectionLabel>{t('motion.look.title')}</SectionLabel>
        <div className="space-y-1">
          <label htmlFor={trId} className="text-[13px] text-muted">
            {t('motion.look.transition')}
          </label>
          <select id={trId} className={selectCls} value={look.transition.kind} data-testid="look-transition" onChange={(e) => patchLook({ transition: { ...look.transition, kind: e.target.value as TransitionKind } })}>
            {TRANSITION_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`motion.transition.${k}` as MessageKey)}
              </option>
            ))}
          </select>
        </div>
        {look.transition.kind !== 'none' && (
          <Slider label={t('motion.look.transitionDuration')} value={look.transition.duration} min={0.1} max={1.2} onChange={(v) => patchLook({ transition: { ...look.transition, duration: v } }, 'l-tr')} format={(v) => `${v.toFixed(2)} s`} />
        )}
        <Slider label={t('motion.look.vignette')} value={look.vignette} min={0} max={1} onChange={(v) => patchLook({ vignette: v }, 'l-vig')} format={(v) => `${Math.round(v * 100)}%`} />
        <Slider label={t('motion.look.grain')} value={look.grain} min={0} max={1} onChange={(v) => patchLook({ grain: v }, 'l-gr')} format={(v) => `${Math.round(v * 100)}%`} />
        <Slider label={t('motion.look.letterbox')} value={look.letterbox} min={0} max={0.2} step={0.005} onChange={(v) => patchLook({ letterbox: v }, 'l-lb')} format={(v) => `${Math.round(v * 100)}%`} />
        <Slider label={t('motion.look.scanlines')} value={look.scanlines} min={0} max={1} onChange={(v) => patchLook({ scanlines: v }, 'l-sl')} format={(v) => `${Math.round(v * 100)}%`} />
      </section>
    </div>
  )
}

// ── colour wheel ──

function ColorWheel({ label, value, onChange, levelLabel }: { label: string; value: Wheel; onChange: (w: Wheel) => void; levelLabel: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef(false)
  const at = (e: RPointerEvent<HTMLDivElement>) => {
    const r = ref.current!.getBoundingClientRect()
    let x = ((e.clientX - r.left) / r.width) * 2 - 1
    let y = -(((e.clientY - r.top) / r.height) * 2 - 1)
    const d = Math.hypot(x, y)
    if (d > 1) {
      x /= d
      y /= d
    }
    onChange({ ...value, x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 })
  }
  const onKey = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 0.1 : 0.02
    let { x, y } = value
    if (e.key === 'ArrowLeft') x -= step
    else if (e.key === 'ArrowRight') x += step
    else if (e.key === 'ArrowUp') y += step
    else if (e.key === 'ArrowDown') y -= step
    else if (e.key === 'Home') {
      e.preventDefault()
      onChange(NEUTRAL_WHEEL)
      return
    } else return
    e.preventDefault()
    const d = Math.hypot(x, y)
    if (d > 1) {
      x /= d
      y /= d
    }
    onChange({ ...value, x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 })
  }
  return (
    <div className="space-y-1.5 text-center">
      <div
        ref={ref}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuetext={`x ${value.x.toFixed(2)}, y ${value.y.toFixed(2)}`}
        aria-valuenow={Math.round(Math.hypot(value.x, value.y) * 100)}
        aria-valuemin={0}
        aria-valuemax={100}
        onKeyDown={onKey}
        onDoubleClick={() => onChange(NEUTRAL_WHEEL)}
        onPointerDown={(e) => {
          drag.current = true
          e.currentTarget.setPointerCapture(e.pointerId)
          at(e)
        }}
        onPointerMove={(e) => drag.current && at(e)}
        onPointerUp={() => (drag.current = false)}
        className="relative mx-auto aspect-square w-full max-w-24 cursor-crosshair touch-none rounded-full ring-1 ring-line focus-visible:outline-2 focus-visible:outline-sun"
        style={{ background: 'radial-gradient(circle, rgba(128,128,128,1) 0%, rgba(128,128,128,0) 70%), conic-gradient(from 90deg, #f33, #f3f, #33f, #3ff, #3f3, #ff3, #f33)' }}
      >
        <span
          aria-hidden
          className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-black/50 shadow"
          style={{ left: `${50 + value.x * 50}%`, top: `${50 - value.y * 50}%` }}
        />
      </div>
      <div className="text-[11px] text-muted">{label}</div>
      <input
        type="range"
        min={-0.5}
        max={0.5}
        step={0.01}
        aria-label={levelLabel}
        value={value.l}
        onChange={(e) => onChange({ ...value, l: Number(e.target.value) })}
        className="h-1.5 w-full cursor-pointer"
      />
    </div>
  )
}

// ── curves ──

type Channel = keyof Curves
const CHANNEL_COLOR: Record<Channel, string> = { master: '#e5e5e5', r: '#ff5a5a', g: '#4ade80', b: '#60a5fa' }

function CurvesEditor({ curves, onChange }: { curves: Curves; onChange: (c: Curves) => void }) {
  const t = useT()
  const [ch, setCh] = useState<Channel>('master')
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<number | null>(null)
  const pts = curves[ch]
  const S = 160
  const toPt = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = svg.current!.getBoundingClientRect()
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, 1 - (e.clientY - r.top) / r.height))]
  }
  const setPts = (p: CurvePoints) => onChange({ ...curves, [ch]: [...p].sort((a, b) => a[0] - b[0]) })
  const f = makeCurve(pts)
  let path = ''
  for (let i = 0; i <= 64; i++) path += `${i ? 'L' : 'M'}${((i / 64) * S).toFixed(1)},${((1 - f(i / 64)) * S).toFixed(1)}`
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between">
        <SectionLabel>{t('motion.color.curves')}</SectionLabel>
        <Button size="sm" variant="ghost" onClick={() => onChange({ ...curves, [ch]: IDENTITY_CURVE })}>
          <RotateCcw className="size-3.5" />
          {t('motion.color.curveReset')}
        </Button>
      </div>
      <Segmented<Channel>
        label={t('motion.color.curveChannel')}
        value={ch}
        onChange={setCh}
        options={[
          { value: 'master', label: t('motion.color.curveMaster') },
          { value: 'r', label: 'R' },
          { value: 'g', label: 'G' },
          { value: 'b', label: 'B' },
        ]}
      />
      <svg
        ref={svg}
        viewBox={`0 0 ${S} ${S}`}
        role="img"
        aria-label={t('motion.color.curves')}
        className="aspect-square w-full touch-none rounded-xl bg-[#0a0a0d] ring-1 ring-line"
        data-testid="curve-editor"
        onPointerDown={(e) => {
          const p = toPt(e)
          const near = pts.findIndex(([x, y]) => Math.hypot(x - p[0], y - p[1]) < 0.06)
          if (near >= 0) drag.current = near
          else if (pts.length < 12) {
            const next = [...pts, p].sort((a, b) => a[0] - b[0]) as CurvePoints
            drag.current = next.findIndex((q) => q === p)
            onChange({ ...curves, [ch]: next })
          }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (drag.current == null) return
          const p = toPt(e)
          const next = pts.map((q, i) => (i === drag.current ? p : q)) as CurvePoints
          onChange({ ...curves, [ch]: next })
        }}
        onPointerUp={() => {
          if (drag.current != null) setPts(pts)
          drag.current = null
        }}
        onDoubleClick={(e) => {
          const p = toPt(e)
          const near = pts.findIndex(([x, y]) => Math.hypot(x - p[0], y - p[1]) < 0.06)
          if (near >= 0 && pts.length > 2) setPts(pts.filter((_, i) => i !== near))
        }}
      >
        {[0.25, 0.5, 0.75].map((v) => (
          <g key={v} stroke="rgba(255,255,255,0.08)">
            <line x1={v * S} y1={0} x2={v * S} y2={S} />
            <line x1={0} y1={v * S} x2={S} y2={v * S} />
          </g>
        ))}
        <line x1={0} y1={S} x2={S} y2={0} stroke="rgba(255,255,255,0.15)" strokeDasharray="3 3" />
        <path d={path} fill="none" stroke={CHANNEL_COLOR[ch]} strokeWidth={1.6} />
        {pts.map(([x, y], i) => (
          <circle key={i} cx={x * S} cy={(1 - y) * S} r={3.5} fill="#0a0a0d" stroke={CHANNEL_COLOR[ch]} strokeWidth={1.5} />
        ))}
      </svg>
      <p className="text-[11px] text-muted">{t('motion.color.curveHint')}</p>
    </section>
  )
}

// ── scopes ──

function Scopes() {
  const t = useT()
  const [kind, setKind] = useState<ScopeKind>('waveform')
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = canvas.current
    if (!c) return
    // A canvas keeps the context type it was first given, so histogram (2D) gets a fresh canvas via key.
    const renderer = kind === 'histogram' ? null : new ScopeRenderer(c)
    if (renderer) c.dataset.gpu = String(renderer.gpu)
    const ctx2d = !renderer?.gpu ? c.getContext('2d') : null
    return onScopeFrame((f) => {
      if (renderer?.gpu) renderer.draw(kind, f.data, f.width, f.height)
      else if (ctx2d) drawScope2D(ctx2d, kind, f.data, f.width, c.width, c.height)
    })
  }, [kind])
  const name = t(`motion.scope.${kind}`)
  return (
    <section className="space-y-2">
      <SectionLabel>{t('motion.scopes.title')}</SectionLabel>
      <Segmented<ScopeKind>
        label={t('motion.scopes.kind')}
        value={kind}
        onChange={setKind}
        options={(['waveform', 'vectorscope', 'histogram'] as const).map((v) => ({ value: v, label: t(`motion.scope.${v}`) }))}
      />
      <div className={cx('relative overflow-hidden rounded-xl bg-[#0a0a0d] ring-1 ring-line', kind === 'vectorscope' ? 'mx-auto aspect-square w-2/3' : 'aspect-[2/1] w-full')}>
        <canvas
          key={kind}
          ref={canvas}
          width={kind === 'vectorscope' ? 256 : 384}
          height={kind === 'vectorscope' ? 256 : 192}
          role="img"
          aria-label={t('motion.scopes.label', { name })}
          data-testid={`scope-${kind}`}
          className="block size-full"
        />
        <ScopeGraticule kind={kind} />
      </div>
    </section>
  )
}

function ScopeGraticule({ kind }: { kind: ScopeKind }) {
  if (kind === 'vectorscope') {
    return (
      <svg viewBox="-1 -1 2 2" className="pointer-events-none absolute inset-0 size-full" aria-hidden>
        <circle r={0.9} fill="none" stroke="rgba(255,255,255,0.15)" strokeWidth={0.01} />
        <line x1={-0.9} y1={0} x2={0.9} y2={0} stroke="rgba(255,255,255,0.1)" strokeWidth={0.008} />
        <line x1={0} y1={-0.9} x2={0} y2={0.9} stroke="rgba(255,255,255,0.1)" strokeWidth={0.008} />
        {/* Skin-tone line (≈123° on a Rec.709 vectorscope). */}
        <line x1={0} y1={0} x2={-0.48} y2={-0.75} stroke="rgba(255,200,150,0.35)" strokeWidth={0.01} />
        {VECTOR_TARGETS.map((v) => {
          const [x, y] = chroma(...v.rgb)
          return (
            <g key={v.label}>
              <rect x={x * 1.8 - 0.04} y={-y * 1.8 - 0.04} width={0.08} height={0.08} fill="none" stroke="rgba(255,255,255,0.45)" strokeWidth={0.01} />
              <text x={x * 1.8 + 0.06} y={-y * 1.8 + 0.03} fontSize={0.08} fill="rgba(255,255,255,0.6)">
                {v.label}
              </text>
            </g>
          )
        })}
      </svg>
    )
  }
  if (kind === 'waveform') {
    return (
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 size-full" aria-hidden>
        {[0, 25, 50, 75, 100].map((v) => (
          <line key={v} x1={0} x2={100} y1={2.5 + (100 - v) * 0.95} y2={2.5 + (100 - v) * 0.95} stroke="rgba(255,255,255,0.12)" strokeWidth={0.4} vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
    )
  }
  return null
}
