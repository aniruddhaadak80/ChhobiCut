import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Scissors, Sparkles, Smile, Undo2, Pencil, Captions, Upload, WandSparkles, Palette, ShieldAlert } from 'lucide-react'
import { toggleWordCensor } from '../censor/actions'
import { maskWord } from '../censor'
import { emojiFor, EMOJI_PALETTE } from '../captions/emoji'
import { isKeyword } from '../captions/keywords'
import type { WordMeta } from '../captions/types'
import { editWordText, setEmoji, setEmphasis, setWordColor, setWordScale, toggleCut, wordAtTime } from '../app/word-actions'
import { seek } from '../app/player'
import { useEdit } from '../app/useEdit'
import { formatTime } from '../lib/media'
import { setUi, useProject, useUi } from '../state/store'
import { isRemoved, type EditorWord } from '../timeline/edit'
import { useT } from '../i18n'
import { Button } from './ui'
import { cx } from '../lib/cx'

interface Block {
  start: number
  words: EditorWord[]
}

function toBlocks(words: readonly EditorWord[]): Block[] {
  const blocks: Block[] = []
  let cur: Block | null = null
  let prev: EditorWord | null = null
  for (const w of words) {
    const brk = !cur || !prev || w.start - prev.end > 1.0 || /[.!?।]["')]*$/.test(prev.text) || cur.words.length >= 28
    if (brk) {
      cur = { start: w.start, words: [] }
      blocks.push(cur)
    }
    cur!.words.push(w)
    prev = w
  }
  return blocks
}

export function TranscriptEditor({ onImport, onTranscribe }: { onImport: () => void; onTranscribe: () => void }) {
  const t = useT()
  const words = useProject((p) => p.words)
  const meta = useProject((p) => p.meta)
  const edit = useEdit()
  const selected = useUi((s) => s.selectedWordId)
  const editing = useUi((s) => s.editingWordId)
  const activeId = useUi((s) => wordAtTime(words, s.time)?.id ?? null)
  const blocks = useMemo(() => toBlocks(words), [words])
  const listRef = useRef<HTMLDivElement>(null)
  const playing = useUi((s) => s.playing)

  // Keep the spoken word in view while playing.
  useEffect(() => {
    if (!playing || !activeId) return
    const el = listRef.current?.querySelector<HTMLElement>(`[data-word="${CSS.escape(activeId)}"]`)
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [activeId, playing])

  if (!words.length) {
    return (
      <div className="flex h-full flex-col items-center justify-center text-center px-6 py-10">
        <div className="mb-4 grid size-14 place-items-center rounded-2xl bg-sun/15 text-sun">
          <Captions className="size-7" />
        </div>
        <h3 className="font-display text-lg font-semibold">{t('editor.noCaptions')}</h3>
        <p className="mt-1 max-w-64 text-sm text-muted">{t('editor.noCaptions.d')}</p>
        <div className="mt-5 flex flex-col gap-2 w-full max-w-60">
          <Button variant="primary" onClick={onTranscribe} data-testid="transcribe-cta">
            <WandSparkles className="size-4" /> {t('editor.transcribe')}
          </Button>
          <Button variant="ghost" onClick={onImport}>
            <Upload className="size-4" /> {t('editor.import')}
          </Button>
        </div>
      </div>
    )
  }

  const selWord = selected ? words.find((w) => w.id === selected) : null

  return (
    <div className="flex h-full min-h-0 flex-col">
      {selWord && (
        <WordToolbar
          word={selWord}
          meta={meta[selWord.id]}
          censored={edit.censored.has(selWord.id)}
          onEdit={() => setUi({ editingWordId: selWord.id })}
        />
      )}
      <div ref={listRef} className="oc-scroll flex-1 min-h-0 overflow-y-auto px-4 pb-6 pt-2" data-testid="transcript">
        {blocks.map((b, bi) => (
          <div key={bi} className="group flex gap-3 py-2">
            <button
              type="button"
              onClick={() => seek(b.start)}
              aria-label={t('editor.jumpTo', { time: formatTime(b.start) })}
              className="mt-1.5 w-10 shrink-0 self-start text-right font-mono text-[11px] text-muted hover:text-sun"
            >
              {formatTime(b.start)}
            </button>
            <p className="flex flex-wrap gap-x-[3px] gap-y-1 leading-7 text-[15px]">
              {b.words.map((w) => (
                <WordChip
                  key={w.id}
                  word={w}
                  active={w.id === activeId}
                  selected={w.id === selected}
                  editing={w.id === editing}
                  removed={!w.cut && isRemoved(w, edit.removed)}
                  emphasis={meta[w.id]?.emphasis ?? (edit.style.emphasis && isKeyword(w.text))}
                  censored={edit.censored.has(w.id)}
                  color={meta[w.id]?.color}
                  emoji={meta[w.id]?.emoji === '' ? null : (meta[w.id]?.emoji ?? (edit.style.emoji ? emojiFor(w.text) : null))}
                />
              ))}
            </p>
          </div>
        ))}
      </div>
      <div className="border-t border-line px-4 py-2 text-[11px] text-muted">{t('editor.wordHint')}</div>
    </div>
  )
}

const WordChip = memo(function WordChip({
  word,
  active,
  selected,
  editing,
  removed,
  emphasis,
  emoji,
  color,
  censored,
}: {
  word: EditorWord
  censored?: boolean
  active: boolean
  selected: boolean
  editing: boolean
  removed: boolean
  emphasis: boolean
  emoji: string | null
  color?: string
}) {
  const t = useT()
  const [draft, setDraft] = useState(word.text)
  if (editing) {
    return (
      <input
        autoFocus
        aria-label={t('editor.edit')}
        value={draft}
        size={Math.max(2, draft.length)}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={() => {
          editWordText(word.id, draft)
          setUi({ editingWordId: null })
        }}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            setDraft(word.text)
            setUi({ editingWordId: null })
          }
        }}
        className="rounded-md bg-sun/20 px-1 text-fg outline-none ring-2 ring-sun"
      />
    )
  }
  return (
    <button
      type="button"
      data-word={word.id}
      onClick={() => {
        setUi({ selectedWordId: word.id })
        seek(word.start + 0.001)
      }}
      onDoubleClick={() => {
        setDraft(word.text)
        setUi({ selectedWordId: word.id, editingWordId: word.id })
      }}
      title={`${formatTime(word.start, true)} – ${formatTime(word.end, true)}${word.isFiller ? ` · ${t('editor.filler')}` : ''}${censored ? ` · ${t('censor.censored')}` : ''}`}
      data-censored={censored ? 'true' : undefined}
      aria-pressed={selected}
      className={cx(
        'relative rounded-md px-[3px] transition-colors',
        'hover:bg-raised',
        active && 'bg-sun text-ink hover:bg-sun',
        selected && !active && 'ring-2 ring-sun/70',
        word.cut && 'text-cut line-through decoration-2 opacity-70',
        removed && !word.cut && 'text-muted line-through decoration-cut/60',
        word.isFiller && !word.cut && !removed && 'underline decoration-dotted decoration-ember underline-offset-4',
        emphasis && !active && !word.cut && 'font-semibold text-emerald-700 dark:text-emerald-400',
      )}
    >
      {emoji && <span className="mr-0.5 text-[12px]">{emoji}</span>}
      {color && <span aria-hidden className="mr-0.5 inline-block size-2 rounded-full align-middle ring-1 ring-line" style={{ background: color }} />}
      {censored && <ShieldAlert aria-label={t('censor.censored')} className="mr-0.5 inline size-3 align-[-1px] text-cut" />}
      {word.text}
    </button>
  )
})

function WordToolbar({ word, meta, censored, onEdit }: { word: EditorWord; meta?: WordMeta; censored: boolean; onEdit: () => void }) {
  const t = useT()
  const [showEmoji, setShowEmoji] = useState(false)
  const [showColor, setShowColor] = useState(false)
  return (
    <div className="relative mx-3 mt-3 flex items-center gap-1 rounded-2xl border border-line bg-raised p-1 animate-rise" role="toolbar" aria-label={t('editor.wordTools')}>
      <span className="mx-2 max-w-24 truncate font-semibold text-sm">{censored ? maskWord(word.text) : word.text}</span>
      <div className="ml-auto flex items-center gap-1">
        <ToolBtn label={t('editor.edit')} onClick={onEdit}>
          <Pencil className="size-3.5" />
        </ToolBtn>
        <ToolBtn label={word.cut ? t('editor.restore') : t('editor.cut')} onClick={() => toggleCut(word.id)} danger={!word.cut}>
          {word.cut ? <Undo2 className="size-3.5" /> : <Scissors className="size-3.5" />}
        </ToolBtn>
        <ToolBtn label={censored ? t('censor.uncensorWord') : t('censor.censorWord')} active={censored} onClick={() => toggleWordCensor(word.id)}>
          <ShieldAlert className="size-3.5" />
        </ToolBtn>
        <ToolBtn label={t('editor.emphasis')} active={meta?.emphasis === true} onClick={() => setEmphasis(word.id, meta?.emphasis ? false : true)}>
          <Sparkles className="size-3.5" />
        </ToolBtn>
        <ToolBtn
          label={t('editor.wordColor')}
          active={showColor || !!meta?.color || (meta?.scale ?? 1) !== 1}
          onClick={() => {
            setShowColor((s) => !s)
            setShowEmoji(false)
          }}
        >
          <Palette className="size-3.5" />
        </ToolBtn>
        <ToolBtn
          label={t('editor.emoji')}
          active={showEmoji}
          onClick={() => {
            setShowEmoji((s) => !s)
            setShowColor(false)
          }}
        >
          <Smile className="size-3.5" />
        </ToolBtn>
      </div>
      {showColor && <WordStylePopover id={word.id} meta={meta} />}
      {showEmoji && (
        <div className="absolute right-0 top-full z-20 mt-2 grid w-64 grid-cols-7 gap-1 rounded-2xl border border-line bg-surface p-2 shadow-xl">
          <button type="button" className="col-span-7 rounded-lg py-1 text-xs text-muted hover:bg-raised" onClick={() => setEmoji(word.id, undefined)}>
            {t('editor.emojiAuto')}
          </button>
          {EMOJI_PALETTE.map((e) => (
            <button
              key={e}
              type="button"
              className="rounded-lg py-1 text-lg hover:bg-raised"
              onClick={() => {
                setEmoji(word.id, e)
                setShowEmoji(false)
              }}
            >
              {e}
            </button>
          ))}
          <button type="button" className="col-span-7 rounded-lg py-1 text-xs text-muted hover:bg-raised" onClick={() => setEmoji(word.id, '')}>
            {t('editor.noEmoji')}
          </button>
        </div>
      )}
    </div>
  )
}

function ToolBtn({ label, onClick, children, active, danger }: { label: string; onClick: () => void; children: React.ReactNode; active?: boolean; danger?: boolean }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={cx(
        'grid size-8 place-items-center rounded-xl transition-colors',
        active ? 'bg-sun text-ink' : danger ? 'text-muted hover:bg-cut/15 hover:text-cut' : 'text-muted hover:bg-surface hover:text-fg',
      )}
    >
      {children}
    </button>
  )
}

const WORD_COLORS = ['#FACC15', '#22C55E', '#EF4444', '#3B82F6', '#EC4899', '#F97316', '#A855F7', '#FFFFFF', '#111111']
const WORD_SIZES = [1, 1.25, 1.5, 1.8]

function WordStylePopover({ id, meta }: { id: string; meta?: WordMeta }) {
  const t = useT()
  const current = meta?.color
  const scale = meta?.scale ?? 1
  return (
    <div className="absolute right-0 top-full z-20 mt-2 w-64 space-y-3 rounded-2xl border border-line bg-surface p-3 shadow-xl" data-testid="word-style">
      <div>
        <div className="mb-1.5 text-[11px] font-medium text-muted">{t('editor.wordColor')}</div>
        <div className="grid grid-cols-5 gap-1.5">
          <button
            type="button"
            onClick={() => setWordColor(id, undefined)}
            aria-pressed={!current}
            className={cx('col-span-2 rounded-lg border border-line px-1 py-1 text-[11px] text-muted hover:bg-raised', !current && 'ring-2 ring-sun')}
          >
            {t('editor.wordColorAuto')}
          </button>
          {WORD_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`${t('editor.wordColor')} ${c}`}
              aria-pressed={current === c}
              data-testid={`word-color-${c.slice(1)}`}
              onClick={() => setWordColor(id, c)}
              className={cx('h-7 rounded-lg border border-line', current === c && 'ring-2 ring-sun ring-offset-1 ring-offset-surface')}
              style={{ background: c }}
            />
          ))}
          <label className="relative col-span-1 h-7 cursor-pointer overflow-hidden rounded-lg border border-dashed border-line" title={t('editor.wordCustom')}>
            <span className="sr-only">{t('editor.wordCustom')}</span>
            <span className="absolute inset-0" style={{ background: 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)' }} />
            <input
              type="color"
              value={current && /^#[0-9a-f]{6}$/i.test(current) ? current : '#facc15'}
              onChange={(e) => setWordColor(id, e.target.value)}
              className="absolute inset-0 cursor-pointer opacity-0"
            />
          </label>
        </div>
      </div>
      <div>
        <div className="mb-1.5 text-[11px] font-medium text-muted">{t('editor.wordSize')}</div>
        <div className="grid grid-cols-4 gap-1" role="group" aria-label={t('editor.wordSize')}>
          {WORD_SIZES.map((sz) => (
            <button
              key={sz}
              type="button"
              aria-pressed={Math.abs(scale - sz) < 0.01}
              data-testid={`word-size-${sz}`}
              onClick={() => setWordScale(id, sz)}
              className={cx(
                'rounded-lg py-1 text-xs font-semibold tabular-nums',
                Math.abs(scale - sz) < 0.01 ? 'bg-sun text-ink' : 'bg-raised text-muted hover:text-fg',
              )}
            >
              {Math.round(sz * 100)}%
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
