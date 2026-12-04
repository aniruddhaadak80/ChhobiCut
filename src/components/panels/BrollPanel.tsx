import { useRef, useState } from 'react'
import { Clapperboard, Film, Image as ImageIcon, Sparkles, Trash2, Upload, Wand2 } from 'lucide-react'
import { useT, type MessageKey } from '../../i18n'
import { seek } from '../../app/player'
import { toast } from '../../app/toast'
import { formatTime } from '../../lib/media'
import { cx } from '../../lib/cx'
import { setUi, useProject, useUi } from '../../state/store'
import { addBrollFiles, BROLL_ACCEPT, clearPlaceholders, removeClip, runSuggestBroll, updateClip } from '../../broll/actions'
import { BROLL_MODES, BROLL_TRANSITIONS, resolveBroll, type BrollAsset, type BrollClip } from '../../broll/types'
import { Button, SectionLabel, Segmented, Slider, Toggle } from '../ui'

export function BrollPanel() {
  const t = useT()
  const raw = useProject((p) => p.broll)
  const hasWords = useProject((p) => p.words.length > 0)
  const selected = useUi((s) => s.brollId)
  const b = resolveBroll(raw)
  const fileRef = useRef<HTMLInputElement>(null)
  const placeholders = b.clips.filter((c) => !c.assetId).length

  return (
    <div className="space-y-6" data-testid="broll-panel">
      <section className="space-y-3">
        <SectionLabel>{t('broll.title')}</SectionLabel>
        <p className="text-[11px] text-muted">{t('broll.hint')}</p>
        <input
          ref={fileRef}
          type="file"
          accept={BROLL_ACCEPT}
          multiple
          className="hidden"
          data-testid="broll-file"
          onChange={async (e) => {
            const files = [...(e.target.files ?? [])]
            e.target.value = ''
            if (files.length && !(await addBrollFiles(files))) toast(t('broll.badFile'), { kind: 'error' })
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" size="sm" onClick={() => fileRef.current?.click()} data-testid="broll-add">
            <Upload className="size-4" /> {t('broll.add')}
          </Button>
          <Button size="sm" onClick={runSuggestBroll} disabled={!hasWords} data-testid="broll-suggest" title={hasWords ? undefined : t('broll.needTranscript')}>
            <Wand2 className="size-4" /> {t('broll.suggest')}
          </Button>
          {placeholders > 0 && (
            <Button variant="ghost" size="sm" onClick={clearPlaceholders} data-testid="broll-clear-placeholders">
              {t('broll.clearPlaceholders', { count: placeholders })}
            </Button>
          )}
        </div>
      </section>
      {b.clips.length === 0 ? (
        <p className="text-xs text-muted">{t('broll.empty')}</p>
      ) : (
        <ul className="space-y-2" data-testid="broll-list">
          {b.clips.map((c) => (
            <ClipRow key={c.id} clip={c} asset={b.assets.find((a) => a.id === c.assetId)} selected={c.id === selected} />
          ))}
        </ul>
      )}
    </div>
  )
}

function ClipRow({ clip: c, asset, selected }: { clip: BrollClip; asset?: BrollAsset; selected: boolean }) {
  const t = useT()
  const fileRef = useRef<HTMLInputElement>(null)
  const duration = useProject((p) => p.media?.duration ?? 0)
  const [over, setOver] = useState(false)
  const Icon = !asset ? Sparkles : asset.kind === 'video' ? Film : asset.kind === 'gif' ? Clapperboard : ImageIcon
  const fill = async (files: File[]) => {
    if (files.length && !(await addBrollFiles(files.slice(0, 1), { clipId: c.id }))) toast(t('broll.badFile'), { kind: 'error' })
  }
  return (
    <li
      data-testid="broll-clip"
      data-placeholder={asset ? undefined : 'true'}
      data-mode={c.mode}
      data-x={c.x.toFixed(3)}
      data-w={c.w.toFixed(3)}
      onClick={() => setUi({ brollId: c.id })}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.stopPropagation()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        setOver(false)
        void fill([...e.dataTransfer.files])
      }}
      className={cx(
        'space-y-2 rounded-xl border bg-raised/60 p-2.5 transition-colors',
        selected ? 'border-sun' : 'border-line',
        !asset && 'border-dashed',
        over && 'bg-sun/15',
      )}
    >
      <input ref={fileRef} type="file" accept={BROLL_ACCEPT} className="hidden" data-testid="broll-clip-file" onChange={(e) => {
        const files = [...(e.target.files ?? [])]
        e.target.value = ''
        void fill(files)
      }} />
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => seek(c.start + 0.01)} className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface text-sun" aria-label={t('editor.jumpTo', { time: formatTime(c.start) })}>
          <Icon className="size-4" aria-hidden />
        </button>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium">{asset ? asset.name : t('broll.placeholderFor', { word: c.keyword ?? '…' })}</div>
          <div className="font-mono text-[11px] text-muted">
            {formatTime(c.start, true)} – {formatTime(c.end, true)}
          </div>
        </div>
        <Button size="sm" variant={asset ? 'ghost' : 'primary'} onClick={() => fileRef.current?.click()} data-testid="broll-clip-media">
          {asset ? t('broll.replace') : t('broll.addMedia')}
        </Button>
        <button
          type="button"
          title={t('broll.remove')}
          aria-label={t('broll.remove')}
          data-testid="broll-clip-remove"
          className="grid size-7 place-items-center rounded-lg text-muted hover:bg-cut/10 hover:text-cut"
          onClick={(e) => {
            e.stopPropagation()
            removeClip(c.id)
          }}
        >
          <Trash2 className="size-3.5" />
        </button>
      </div>
      {selected && (
        <div className="space-y-3 pt-1">
          <Segmented
            label={t('broll.mode')}
            value={c.mode}
            onChange={(mode) => updateClip(c.id, { mode })}
            options={BROLL_MODES.map((m) => ({ value: m, label: t(`broll.mode.${m}` as MessageKey) }))}
          />
          <Segmented
            label={t('broll.transition')}
            value={c.transition}
            onChange={(transition) => updateClip(c.id, { transition })}
            options={BROLL_TRANSITIONS.map((m) => ({ value: m, label: t(`broll.transition.${m}` as MessageKey) }))}
          />
          {asset?.kind !== 'video' && <Toggle label={t('broll.kenBurns')} checked={c.kenBurns} onChange={(kenBurns) => updateClip(c.id, { kenBurns })} />}
          {c.mode === 'pip' && (
            <Slider label={t('broll.size')} value={c.w} min={0.15} max={1} step={0.01} onChange={(w) => updateClip(c.id, { w }, 'broll-size')} format={(v) => `${Math.round(v * 100)}%`} />
          )}
          <Slider
            label={t('broll.length')}
            value={c.end - c.start}
            min={0.5}
            max={12}
            step={0.1}
            onChange={(v) => updateClip(c.id, { end: Math.min(duration || c.start + v, c.start + v) }, 'broll-len')}
            format={(v) => `${v.toFixed(1)}s`}
          />
        </div>
      )}
    </li>
  )
}
