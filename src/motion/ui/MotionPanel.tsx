import { useRef, useState } from 'react'
import { Check, Clapperboard, Eraser, Upload } from 'lucide-react'
import { useT, type MessageKey } from '../../i18n'
import { toast } from '../../app/toast'
import { useProject } from '../../state/store'
import { Button, SectionLabel, Segmented } from '../../components/ui'
import { cx } from '../../lib/cx'
import { STYLE_PACKS, getPack } from '../packs'
import { applyPack, applyReference, analyzeReferenceFile, clearMotion, type ReferenceResult } from '../actions'
import { motionOf } from '../types'
import { GraphicsTab } from './GraphicsTab'
import { ColorTab } from './ColorTab'

type Tab = 'packs' | 'graphics' | 'color' | 'match'

export function MotionPanel() {
  const t = useT()
  const [tab, setTab] = useState<Tab>('packs')
  return (
    <div className="space-y-4" data-testid="motion-panel">
      <Segmented
        label={t('motion.tabs')}
        value={tab}
        onChange={setTab}
        options={(['packs', 'graphics', 'color', 'match'] as const).map((v) => ({ value: v, label: t(`motion.tab.${v}`) }))}
      />
      {tab === 'packs' ? <PacksTab /> : tab === 'graphics' ? <GraphicsTab /> : tab === 'color' ? <ColorTab /> : <MatchTab />}
    </div>
  )
}

function PacksTab() {
  const t = useT()
  const motion = useProject((p) => p.motion)
  const m = motionOf({ motion })
  return (
    <section className="space-y-3">
      <SectionLabel>{t('motion.packs.title')}</SectionLabel>
      <p className="text-xs text-muted">{t('motion.packs.hint')}</p>
      <div className="grid grid-cols-2 gap-2" role="list" data-testid="pack-grid">
        {STYLE_PACKS.map((p) => {
          const active = m.packId === p.id
          return (
            <button
              key={p.id}
              type="button"
              role="listitem"
              data-testid={`pack-${p.id}`}
              aria-label={t('motion.packs.apply', { name: p.name })}
              aria-current={active ? 'true' : undefined}
              onClick={() => {
                applyPack(p.id)
                toast(t('motion.packs.applied', { name: p.name }), { kind: 'success' })
              }}
              className={cx(
                'group relative overflow-hidden rounded-2xl border text-left transition-all focus-visible:outline-2 focus-visible:outline-sun',
                active ? 'border-sun ring-1 ring-sun' : 'border-line hover:border-fg/30',
              )}
            >
              <span
                aria-hidden
                className="flex h-14 items-end p-2"
                style={{ background: `linear-gradient(135deg, ${p.swatch[0]} 0%, ${p.swatch[0]} 55%, ${p.swatch[1]} 55%, ${p.swatch[1]} 100%)` }}
              >
                <span className="rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[10px] text-white">{p.look.transition.kind}</span>
              </span>
              <span className="block p-2">
                <span className="flex items-center gap-1 text-[13px] font-semibold">
                  {p.name}
                  {active && <Check className="size-3.5 text-sun" aria-label={t('motion.packs.active')} />}
                </span>
                <span className="mt-0.5 block text-[11px] leading-snug text-muted">{t(`pack.${p.id}` as MessageKey)}</span>
              </span>
            </button>
          )
        })}
      </div>
      {m.packId || m.items.length ? (
        <div className="flex items-center justify-between gap-2 text-xs text-muted">
          <span data-testid="pack-status">
            {m.packId ? getPack(m.packId)?.name : ''} · {t('motion.packs.items', { count: m.items.length })}
          </span>
          <Button size="sm" variant="ghost" onClick={clearMotion} data-testid="motion-clear">
            <Eraser className="size-3.5" />
            {t('motion.packs.clear')}
          </Button>
        </div>
      ) : null}
    </section>
  )
}

function MatchTab() {
  const t = useT()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const [result, setResult] = useState<ReferenceResult | null>(null)
  const abort = useRef<AbortController | null>(null)
  const run = async (file: File) => {
    abort.current?.abort()
    const ac = new AbortController()
    abort.current = ac
    setBusy(0)
    setResult(null)
    try {
      const r = await analyzeReferenceFile(file, (x) => setBusy(x), ac.signal)
      setResult(r)
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast(t('motion.match.error', { message: (e as Error).message }), { kind: 'error' })
    } finally {
      setBusy(null)
    }
  }
  const pct = (x: number) => `${Math.round(x * 100)}%`
  const sec = (x: number) => t('motion.match.seconds', { value: x.toFixed(1) })
  return (
    <section className="space-y-3" data-testid="match-tab">
      <SectionLabel>{t('motion.match.title')}</SectionLabel>
      <p className="text-xs text-muted">{t('motion.match.hint')}</p>
      <input
        ref={input}
        type="file"
        accept="video/*"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        data-testid="match-file"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void run(f)
        }}
      />
      {busy == null ? (
        <Button onClick={() => input.current?.click()} className="w-full" data-testid="match-choose">
          <Upload className="size-4" />
          {t('motion.match.choose')}
        </Button>
      ) : (
        <div className="space-y-2" role="status" aria-live="polite">
          <div className="text-xs text-muted">{t('motion.match.analyzing', { pct: Math.round(busy * 100) })}</div>
          <div className="h-1.5 overflow-hidden rounded-full bg-raised">
            <div className="h-full bg-sun transition-[width]" style={{ width: pct(busy) }} />
          </div>
          <Button size="sm" variant="ghost" onClick={() => abort.current?.abort()}>
            {t('motion.match.cancel')}
          </Button>
        </div>
      )}
      {result && (
        <div className="space-y-3 rounded-2xl border border-line p-3" data-testid="match-result">
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
            <Stat label={t('motion.match.cutRate')} value={result.profile.cutsPerMinute.toFixed(1)} />
            <Stat label={t('motion.match.shot')} value={sec(result.profile.avgShotSec)} />
            <Stat label={t('motion.match.text')} value={pct(result.profile.textCoverage)} />
            <Stat label={t('motion.match.brightness')} value={pct(result.profile.brightness)} />
            <Stat label={t('motion.match.saturation')} value={pct(result.profile.saturation)} />
            <Stat label={t('motion.match.warmth')} value={result.profile.warmth.toFixed(2)} />
          </dl>
          <p className="text-sm font-medium" data-testid="match-closest">
            {t('motion.match.closest', { name: getPack(result.match.packId)?.name ?? result.match.packId })}
          </p>
          <Button
            variant="primary"
            className="w-full"
            data-testid="match-apply"
            onClick={() => {
              applyReference(result.match)
              toast(t('motion.match.applied'), { kind: 'success' })
            }}
          >
            <Clapperboard className="size-4" />
            {t('motion.match.apply')}
          </Button>
        </div>
      )}
    </section>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd className="text-right font-mono tabular-nums">{value}</dd>
    </>
  )
}
