import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import {
  ChevronDown,
  ChevronUp,
  CornerDownLeft,
  Eye,
  EyeOff,
  Merge,
  Minus,
  Pencil,
  Plus,
  Replace,
  Scissors,
  Search,
  Sparkles,
  Undo2,
  UserRound,
} from 'lucide-react'
import { getVideo, pause, play, seek, seekBy, togglePlay } from '../app/player'
import { useEdit } from '../app/useEdit'
import { wordAtTime } from '../app/word-actions'
import { useT } from '../i18n'
import { cx } from '../lib/cx'
import { formatTime } from '../lib/media'
import { setUi, useProject, useUi } from '../state/store'
import type { EditorWord } from '../timeline/edit'
import {
  cleanUpAll,
  cleanupCounts,
  cutSpans,
  joinAt,
  nudge,
  removeFillers,
  removePauses,
  removeRepeats,
  removeBadTakes,
  renameSpeakerAll,
  replaceEvery,
  replaceOne,
  replaceWords,
  restoreWords,
  splitAt,
  toggleGapCut,
  toggleSpan,
} from './actions'
import { coverage, isGone, orderSpan, searchWords, spanDuration, spanIsGone, toParagraphs, type Paragraph, type Span } from './model'

const NUDGE = 0.01

/**
 * Descript-style editor: the transcript is the edit. Select words (click, drag, Shift+arrows)
 * and press Delete to cut them from the video; cut words stay visible struck through and
 * restore with Delete again. Everything goes through the shared cut model, so preview,
 * timeline and export stay in sync, and Ctrl+Z undoes it.
 */
export function TextEditPanel() {
  const t = useT()
  const words = useProject((p) => p.words)
  const autoCuts = useProject((p) => p.autoCuts)
  const cutSettings = useProject((p) => p.cutSettings)
  const duration = useProject((p) => p.media?.duration ?? 0)
  const edit = useEdit()
  const removed = edit.removed

  const [anchorId, setAnchorId] = useState<string | null>(null)
  const [focusId, setFocusId] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [showCuts, setShowCuts] = useState(true)
  const [query, setQuery] = useState('')
  const [replacement, setReplacement] = useState('')
  const [showReplace, setShowReplace] = useState(false)
  const [wholeWord, setWholeWord] = useState(false)
  const [matchCase, setMatchCase] = useState(false)
  const [matchIdx, setMatchIdx] = useState(0)

  const bodyRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const dragging = useRef(false)

  const indexOf = useMemo(() => new Map(words.map((w, i) => [w.id, i])), [words])
  const gone = useMemo(() => words.map((w) => isGone(w, removed)), [words, removed])
  const paragraphs = useMemo(() => toParagraphs(words), [words])
  const pageStarts = useMemo(() => new Set(edit.pages.map((p) => p.words[0]?.id)), [edit.pages])
  const pageOf = useMemo(() => {
    const m = new Map<string, string>()
    for (const p of edit.pages) for (const w of p.words) m.set(w.id, p.words[0].id)
    return m
  }, [edit.pages])
  const counts = useMemo(
    () => cleanupCounts({ words, autoCuts, cutSettings }, duration),
    [words, autoCuts, cutSettings, duration],
  )
  const searchOpts = useMemo(() => ({ wholeWord, caseSensitive: matchCase }), [wholeWord, matchCase])
  const matches = useMemo(() => (query.trim() ? searchWords(words, query, searchOpts) : []), [words, query, searchOpts])
  const matchSet = useMemo(() => {
    const s = new Set<number>()
    for (const m of matches) for (let i = m.from; i <= m.to; i++) s.add(i)
    return s
  }, [matches])
  const current = matches.length ? matches[Math.min(matchIdx, matches.length - 1)] : null

  const a = anchorId != null ? indexOf.get(anchorId) : undefined
  const f = focusId != null ? indexOf.get(focusId) : undefined
  const span: Span | null = a != null && f != null ? orderSpan(a, f) : f != null ? { from: f, to: f } : null
  const cursor = f ?? null

  const activeIdx = useUi((s) => {
    const w = wordAtTime(words, s.time)
    return w ? (indexOf.get(w.id) ?? -1) : -1
  })
  const playing = useUi((s) => s.playing)

  // Mirror the cursor into the shared selection (timeline, word tools).
  useEffect(() => {
    if (focusId && indexOf.has(focusId)) setUi({ selectedWordId: focusId })
  }, [focusId, indexOf])

  const scrollTo = useCallback((i: number) => {
    bodyRef.current?.querySelector<HTMLElement>(`[data-i="${i}"]`)?.scrollIntoView?.({ block: 'nearest' })
  }, [])

  useEffect(() => {
    if (playing && activeIdx >= 0) scrollTo(activeIdx)
  }, [activeIdx, playing, scrollTo])

  const select = useCallback(
    (from: number, to = from, seekTo = true) => {
      const fw = words[from]
      const tw = words[to]
      if (!fw || !tw) return
      setAnchorId(fw.id)
      setFocusId(tw.id)
      if (seekTo) seek(tw.start + 0.001)
      scrollTo(to)
    },
    [words, scrollTo],
  )

  const visible = useCallback((i: number) => showCuts || !gone[i], [showCuts, gone])
  const step = useCallback(
    (from: number, dir: 1 | -1) => {
      let i = from + dir
      while (i >= 0 && i < words.length && !visible(i)) i += dir
      return i >= 0 && i < words.length ? i : from
    },
    [words.length, visible],
  )

  const goMatch = (k: number) => {
    if (!matches.length) return
    const n = ((k % matches.length) + matches.length) % matches.length
    setMatchIdx(n)
    select(matches[n].from, matches[n].to)
  }

  const focusBody = () => bodyRef.current?.focus({ preventScroll: true })

  // ── pointer: click to place, drag or Shift+click to select ──
  const idxAt = (x: number, y: number): number | null => {
    const el = document.elementFromPoint?.(x, y)?.closest?.('[data-i]') as HTMLElement | null
    return el ? Number(el.dataset.i) : null
  }
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    const el = (e.target as HTMLElement).closest('[data-i]') as HTMLElement | null
    if (!el) return
    const i = Number(el.dataset.i)
    e.preventDefault()
    focusBody()
    if (editing) setEditing(false)
    if (e.shiftKey && anchorId) setFocusId(words[i].id)
    else {
      setAnchorId(words[i].id)
      setFocusId(words[i].id)
      seek(words[i].start + 0.001)
    }
    dragging.current = true
  }
  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragging.current) return
    const i = idxAt(e.clientX, e.clientY)
    if (i != null && words[i] && words[i].id !== focusId) setFocusId(words[i].id)
  }
  useEffect(() => {
    const up = () => (dragging.current = false)
    window.addEventListener('pointerup', up)
    return () => window.removeEventListener('pointerup', up)
  }, [])

  // ── keyboard ──
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (editing) return
    const mod = e.metaKey || e.ctrlKey
    const key = e.key
    const handled = () => {
      e.preventDefault()
      e.stopPropagation()
    }
    if (mod) {
      if (key.toLowerCase() === 'f') {
        handled()
        searchRef.current?.focus()
        searchRef.current?.select()
      } else if (key.toLowerCase() === 'a' && words.length) {
        handled()
        select(0, words.length - 1, false)
      }
      return // Ctrl+Z / Ctrl+Y / Ctrl+E fall through to the global shortcuts.
    }
    const has = cursor != null && words[cursor] != null
    switch (key) {
      case 'ArrowLeft':
      case 'ArrowRight': {
        const dir = key === 'ArrowLeft' ? -1 : 1
        handled()
        if (!has) return select(dir > 0 ? 0 : words.length - 1)
        if (e.altKey) return nudge(cursor, e.shiftKey ? 'end' : 'start', dir * NUDGE)
        const next = step(cursor, dir)
        if (e.shiftKey) {
          setFocusId(words[next].id)
          if (!anchorId) setAnchorId(words[cursor].id)
          scrollTo(next)
        } else select(next)
        return
      }
      case 'Home':
      case 'End':
        handled()
        if (e.shiftKey && has) {
          const i = key === 'Home' ? 0 : words.length - 1
          setFocusId(words[i].id)
          scrollTo(i)
        } else select(key === 'Home' ? 0 : words.length - 1)
        return
      case 'Delete':
      case 'Backspace':
      case 'x':
      case 'X':
        if (!span) return
        handled()
        toggleSpan(span)
        if (!showCuts) select(step(span.to, 1), undefined, false)
        return
      case 'r':
      case 'R':
        if (!span) return
        handled()
        restoreWords(span)
        return
      case 'Enter':
        if (!has) return
        handled()
        splitAt(cursor)
        return
      case 'm':
      case 'M':
        if (!has) return
        handled()
        mergeAt(cursor)
        return
      case 'e':
      case 'E':
      case 'F2':
        if (!span) return
        handled()
        setEditing(true)
        return
      case ' ':
        handled()
        togglePlay()
        return
      case 'k':
      case 'K':
        handled()
        shuttle('stop')
        return
      case 'j':
      case 'J':
        handled()
        shuttle('back')
        return
      case 'l':
      case 'L':
        handled()
        shuttle('forward')
        return
      case 'Escape':
        if (!span) return
        handled()
        setAnchorId(null)
        setFocusId(null)
        setUi({ selectedWordId: null })
        return
      case '/':
        handled()
        searchRef.current?.focus()
        return
    }
  }

  const mergeAt = (i: number) => {
    const w = words[i]
    if (!w) return
    if (w.brk === 'join' || w.brk === 'split') return w.brk === 'join' ? joinAt(i) : splitAt(i)
    const start = pageOf.get(w.id)
    const si = start != null ? indexOf.get(start) : undefined
    if (si != null && si > 0) joinAt(si)
  }

  const commitEdit = (text: string) => {
    setEditing(false)
    if (span) replaceWords(span, text)
    focusBody()
  }

  const spanGone = span ? spanIsGone(words, span, removed) : false
  const single = span && span.from === span.to ? words[span.from] : null
  const minGap = cutSettings.minGapSec

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="textedit">
      {/* Find & replace */}
      <div className="space-y-1.5 border-b border-line px-3 py-2">
        <div className="flex items-center gap-1">
          <label className="flex min-w-0 flex-1 items-center gap-1.5 rounded-xl bg-raised px-2.5 py-1.5 focus-within:ring-2 focus-within:ring-sun/60">
            <Search className="size-3.5 shrink-0 text-muted" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setMatchIdx(0)
              }}
              onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === 'Enter') {
                  e.preventDefault()
                  goMatch(matchIdx + (e.shiftKey ? -1 : current && span && span.from === current.from ? 1 : 0))
                } else if (e.key === 'Escape') {
                  setQuery('')
                  focusBody()
                }
              }}
              placeholder={t('textedit.search')}
              aria-label={t('textedit.search')}
              data-testid="te-search"
              className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted"
            />
            {query.trim() && (
              <span className="shrink-0 font-mono text-[10px] text-muted" data-testid="te-match-count" aria-live="polite">
                {matches.length ? t('textedit.matches', { current: Math.min(matchIdx, matches.length - 1) + 1, count: matches.length }) : t('textedit.noMatches')}
              </span>
            )}
          </label>
          <SmallBtn label={t('textedit.prev')} onClick={() => goMatch(matchIdx - 1)} disabled={!matches.length}>
            <ChevronUp className="size-3.5" />
          </SmallBtn>
          <SmallBtn label={t('textedit.next')} onClick={() => goMatch(matchIdx + 1)} disabled={!matches.length}>
            <ChevronDown className="size-3.5" />
          </SmallBtn>
          <SmallBtn label={t('textedit.toggleReplace')} active={showReplace} onClick={() => setShowReplace((v) => !v)} testId="te-toggle-replace">
            <Replace className="size-3.5" />
          </SmallBtn>
        </div>
        {showReplace && (
          <div className="flex flex-wrap items-center gap-1">
            <input
              value={replacement}
              onChange={(e) => setReplacement(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === 'Enter' && current) {
                  e.preventDefault()
                  replaceOne(current, query, replacement, searchOpts)
                }
              }}
              placeholder={t('textedit.replaceWith')}
              aria-label={t('textedit.replaceWith')}
              data-testid="te-replace"
              className="min-w-0 flex-1 rounded-xl bg-raised px-2.5 py-1.5 text-[13px] outline-none placeholder:text-muted focus:ring-2 focus:ring-sun/60"
            />
            <Pill onClick={() => current && replaceOne(current, query, replacement, searchOpts)} disabled={!current}>
              {t('textedit.replace')}
            </Pill>
            <Pill onClick={() => replaceEvery(query, replacement, searchOpts)} disabled={!matches.length} testId="te-replace-all">
              {t('textedit.replaceAll')}
            </Pill>
            <Pill onClick={() => cutSpans(matches)} disabled={!matches.length} danger testId="te-cut-matches">
              <Scissors className="size-3" /> {t('textedit.cutMatches')}
            </Pill>
            <label className="flex items-center gap-1 text-[11px] text-muted">
              <input type="checkbox" checked={wholeWord} onChange={(e) => setWholeWord(e.target.checked)} /> {t('textedit.wholeWord')}
            </label>
            <label className="flex items-center gap-1 text-[11px] text-muted">
              <input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} /> {t('textedit.matchCase')}
            </label>
          </div>
        )}
      </div>

      {/* One-click cleanup */}
      <div className="flex flex-wrap items-center gap-1 border-b border-line px-3 py-2" role="toolbar" aria-label={t('textedit.cleanup')}>
        <Pill onClick={removeFillers} disabled={!counts.fillers} title={t('textedit.removeFillers')} testId="te-fillers">
          {t('textedit.fillers')} <Count n={counts.fillers} />
        </Pill>
        <Pill onClick={removeRepeats} disabled={!counts.repeats} title={t('textedit.removeRepeats')} testId="te-repeats">
          {t('textedit.repeats')} <Count n={counts.repeats} />
        </Pill>
        <Pill onClick={removeBadTakes} disabled={!counts.badTakes} title={t('textedit.removeBadTakes')} testId="te-badtakes">
          {t('textedit.badTakes')} <Count n={counts.badTakes} />
        </Pill>
        <Pill onClick={removePauses} disabled={!counts.pauses} title={t('textedit.removePauses')} testId="te-pauses">
          {t('textedit.pauses')} <Count n={counts.pauses} />
        </Pill>
        <Pill onClick={cleanUpAll} disabled={!counts.fillers && !counts.repeats && !counts.badTakes && !counts.pauses} title={t('textedit.cleanAll.d')} accent testId="te-clean-all">
          <Sparkles className="size-3" /> {t('textedit.cleanAll')}
        </Pill>
        <button
          type="button"
          onClick={() => setShowCuts((v) => !v)}
          aria-pressed={!showCuts}
          title={showCuts ? t('textedit.hideCuts') : t('textedit.showCuts')}
          aria-label={showCuts ? t('textedit.hideCuts') : t('textedit.showCuts')}
          data-testid="te-show-cuts"
          className="ml-auto grid size-7 place-items-center rounded-lg text-muted hover:bg-raised hover:text-fg"
        >
          {showCuts ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
        </button>
      </div>

      {/* Selection tools */}
      {!span && <div className="flex min-h-10 items-center border-b border-line px-3 text-[11px] text-muted">{t('textedit.selectHint')}</div>}
      {span && (
        <div className="flex min-h-10 flex-wrap items-center gap-1 border-b border-line bg-raised/60 px-3 py-1.5" role="toolbar" aria-label={t('editor.wordTools')} data-testid="te-selection">
          <span className="mr-1 font-mono text-[11px] text-muted">
            {t('textedit.selection', { count: span.to - span.from + 1, dur: formatTime(spanDuration(words, span), true) })}
          </span>
          <SmallBtn label={spanGone ? t('textedit.restore') : t('textedit.cut')} onClick={() => toggleSpan(span)} danger={!spanGone} testId="te-cut">
            {spanGone ? <Undo2 className="size-3.5" /> : <Scissors className="size-3.5" />}
          </SmallBtn>
          <SmallBtn label={t('textedit.edit')} onClick={() => setEditing(true)}>
            <Pencil className="size-3.5" />
          </SmallBtn>
          <SmallBtn label={t('textedit.split')} active={words[span.from]?.brk === 'split'} onClick={() => splitAt(span.from)} testId="te-split">
            <CornerDownLeft className="size-3.5" />
          </SmallBtn>
          <SmallBtn label={t('textedit.merge')} active={words[span.from]?.brk === 'join'} onClick={() => mergeAt(span.from)} testId="te-merge">
            <Merge className="size-3.5" />
          </SmallBtn>
          {single && (
            <div className="ml-auto flex items-center gap-2 font-mono text-[10px] text-muted">
              <Nudge
                label={t('textedit.start')}
                value={single.start}
                onMinus={() => nudge(span.from, 'start', -NUDGE)}
                onPlus={() => nudge(span.from, 'start', NUDGE)}
                testId="te-nudge-start"
              />
              <Nudge label={t('textedit.end')} value={single.end} onMinus={() => nudge(span.from, 'end', -NUDGE)} onPlus={() => nudge(span.from, 'end', NUDGE)} testId="te-nudge-end" />
            </div>
          )}
        </div>
      )}

      {/* The transcript */}
      <div
        ref={bodyRef}
        tabIndex={0}
        role="group"
        aria-label={t('textedit.label')}
        aria-describedby="te-hint"
        data-testid="te-body"
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        className="oc-scroll min-h-0 flex-1 select-none overflow-y-auto px-4 pb-6 pt-2 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sun/40"
      >
        {paragraphs.map((p, pi) => (
          <ParagraphView
            key={`${pi}:${words[p.from]?.id}`}
            para={p}
            showSpeaker={!!p.speaker && (pi === 0 || paragraphs[pi - 1].speaker !== p.speaker)}
            words={words}
            gone={gone}
            removed={removed}
            showCuts={showCuts}
            span={span}
            activeIdx={activeIdx}
            matchSet={matchSet}
            current={current}
            pageStarts={pageStarts}
            minGap={minGap}
            editing={editing}
            onCommit={commitEdit}
            onCancel={() => {
              setEditing(false)
              focusBody()
            }}
          />
        ))}
      </div>
      <div id="te-hint" className="border-t border-line px-4 py-2 text-[11px] text-muted">
        {t('textedit.hint')}
      </div>
    </div>
  )
}

/** J/K/L shuttle: J jumps back, K stops, L plays (press again for 1.5× and 2×). */
function shuttle(dir: 'back' | 'stop' | 'forward') {
  const v = getVideo()
  if (dir === 'stop') {
    if (v) v.playbackRate = 1
    pause()
    return
  }
  if (dir === 'back') {
    seekBy(-2)
    return
  }
  if (v && !v.paused) v.playbackRate = v.playbackRate >= 2 ? 1 : v.playbackRate >= 1.5 ? 2 : 1.5
  else {
    if (v) v.playbackRate = 1
    play()
  }
}

const ParagraphView = memo(function ParagraphView({
  para,
  showSpeaker,
  words,
  gone,
  removed,
  showCuts,
  span,
  activeIdx,
  matchSet,
  current,
  pageStarts,
  minGap,
  editing,
  onCommit,
  onCancel,
}: {
  para: Paragraph
  showSpeaker: boolean
  words: readonly EditorWord[]
  gone: boolean[]
  removed: { start: number; end: number }[]
  showCuts: boolean
  span: Span | null
  activeIdx: number
  matchSet: Set<number>
  current: Span | null
  pageStarts: Set<string | undefined>
  minGap: number
  editing: boolean
  onCommit: (text: string) => void
  onCancel: () => void
}) {
  const t = useT()
  const nodes: React.ReactNode[] = []
  let hiddenRun = 0
  const flushHidden = (key: string) => {
    if (!hiddenRun) return
    nodes.push(
      <span key={key} className="rounded bg-cut/10 px-1 font-mono text-[10px] text-cut" title={t('textedit.hidden', { count: hiddenRun })}>
        ✂ {hiddenRun}
      </span>,
    )
    hiddenRun = 0
  }
  for (let i = para.from; i <= para.to; i++) {
    const w = words[i]
    // Pause marker before this word.
    if (i > para.from) {
      const gap = { start: words[i - 1].end, end: w.start }
      if (gap.end - gap.start >= minGap && (showCuts || (!gone[i - 1] && !gone[i]))) {
        flushHidden(`h${i}`)
        nodes.push(<PauseChip key={`g${i}`} gap={gap} cut={coverage(gap, removed) >= 0.6} />)
      }
    }
    if (!showCuts && gone[i]) {
      hiddenRun++
      continue
    }
    flushHidden(`h${i}`)
    const inSel = !!span && i >= span.from && i <= span.to
    if (editing && span && i === span.from) {
      nodes.push(
        <InlineEdit
          key={`e${i}`}
          initial={words
            .slice(span.from, span.to + 1)
            .map((x) => x.text)
            .join(' ')}
          onCommit={onCommit}
          onCancel={onCancel}
        />,
      )
      continue
    }
    if (editing && inSel) continue
    nodes.push(
      <WordSpan
        key={w.id}
        i={i}
        text={w.text}
        start={w.start}
        end={w.end}
        cut={!!w.cut}
        autoGone={gone[i] && !w.cut}
        filler={!!w.isFiller}
        selected={inSel}
        active={i === activeIdx}
        match={matchSet.has(i)}
        currentMatch={!!current && i >= current.from && i <= current.to}
        pageStart={pageStarts.has(w.id)}
        brk={w.brk}
      />,
    )
  }
  flushHidden('hend')
  return (
    <div className="py-2">
      {showSpeaker && para.speaker && <SpeakerLabel name={para.speaker} />}
      <div className="flex gap-3">
        <button
          type="button"
          onClick={() => seek(words[para.from].start)}
          aria-label={t('editor.jumpTo', { time: formatTime(words[para.from].start) })}
          className="mt-1 w-10 shrink-0 self-start text-right font-mono text-[11px] text-muted hover:text-sun"
        >
          {formatTime(words[para.from].start)}
        </button>
        <p className="min-w-0 flex-1 text-[15px] leading-7">{nodes}</p>
      </div>
    </div>
  )
})

const WordSpan = memo(function WordSpan(props: {
  i: number
  text: string
  start: number
  end: number
  cut: boolean
  autoGone: boolean
  filler: boolean
  selected: boolean
  active: boolean
  match: boolean
  currentMatch: boolean
  pageStart: boolean
  brk?: 'split' | 'join'
}) {
  const { i, text, start, end, cut, autoGone, filler, selected, active, match, currentMatch, pageStart, brk } = props
  return (
    <>
      {brk === 'split' && <span aria-hidden className="mx-0.5 font-mono text-[10px] text-sun">↵</span>}
      {brk === 'join' && <span aria-hidden className="mx-0.5 font-mono text-[10px] text-sun">⌒</span>}
      <span
        data-i={i}
        data-te-word={text}
        data-state={cut ? 'cut' : autoGone ? 'removed' : 'kept'}
        title={`${formatTime(start, true)} – ${formatTime(end, true)}`}
        data-selected={selected || undefined}
        className={cx(
          'cursor-text rounded-[4px] px-[2px] py-[1px] [box-decoration-break:clone]',
          pageStart && 'border-l-2 border-sun/40 pl-1',
          selected ? 'bg-sun/35' : 'hover:bg-raised',
          active && !selected && 'bg-sun text-ink',
          match && !selected && !active && 'bg-sky-400/25',
          currentMatch && 'outline outline-2 outline-sky-500',
          cut && 'bg-cut/10 line-through decoration-cut decoration-2',
          autoGone && 'line-through decoration-cut/60',
          (cut || autoGone) && !selected && !active && 'text-muted',
          filler && !cut && !autoGone && 'underline decoration-dotted decoration-ember underline-offset-4',
        )}
      >
        {text}
      </span>{' '}
    </>
  )
})

function PauseChip({ gap, cut }: { gap: { start: number; end: number }; cut: boolean }) {
  const t = useT()
  const dur = `${(gap.end - gap.start).toFixed(1)}s`
  return (
    <>
      <button
        type="button"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => toggleGapCut(gap)}
        aria-pressed={cut}
        aria-label={cut ? t('textedit.pauseCut', { dur }) : t('textedit.pause', { dur })}
        title={cut ? t('textedit.pauseCut', { dur }) : t('textedit.pause', { dur })}
        data-testid="te-pause"
        className={cx(
          'rounded-full px-1.5 align-middle font-mono text-[10px] leading-4',
          cut ? 'bg-cut/10 text-cut line-through' : 'bg-raised text-muted hover:bg-cut/15 hover:text-cut',
        )}
      >
        ⏸ {dur}
      </button>{' '}
    </>
  )
}

function InlineEdit({ initial, onCommit, onCancel }: { initial: string; onCommit: (text: string) => void; onCancel: () => void }) {
  const t = useT()
  const [draft, setDraft] = useState(initial)
  const done = useRef(false)
  return (
    <input
      autoFocus
      aria-label={t('textedit.edit')}
      value={draft}
      data-testid="te-inline"
      size={Math.max(4, draft.length + 1)}
      onPointerDown={(e) => e.stopPropagation()}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => {
        if (!done.current) onCommit(draft)
        done.current = true
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') {
          done.current = true
          onCommit(draft)
        } else if (e.key === 'Escape') {
          done.current = true
          onCancel()
        }
      }}
      className="mr-1 max-w-full rounded-md bg-sun/20 px-1 text-fg outline-none ring-2 ring-sun"
    />
  )
}

function SpeakerLabel({ name }: { name: string }) {
  const t = useT()
  const [edit, setEdit] = useState(false)
  const [draft, setDraft] = useState(name)
  if (edit)
    return (
      <input
        autoFocus
        value={draft}
        aria-label={t('textedit.speaker', { name })}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          renameSpeakerAll(name, draft)
          setEdit(false)
        }}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            setDraft(name)
            setEdit(false)
          }
        }}
        className="mb-1 ml-[52px] rounded-md bg-raised px-2 py-0.5 text-xs font-semibold outline-none ring-2 ring-sun"
      />
    )
  return (
    <button
      type="button"
      onClick={() => {
        setDraft(name)
        setEdit(true)
      }}
      title={t('textedit.speaker', { name })}
      data-testid="te-speaker"
      className="mb-1 ml-[52px] flex items-center gap-1 rounded-full bg-raised px-2 py-0.5 text-xs font-semibold text-fg hover:ring-2 hover:ring-sun/50"
    >
      <UserRound className="size-3 text-sun" />
      {name}
    </button>
  )
}

function Nudge({ label, value, onMinus, onPlus, testId }: { label: string; value: number; onMinus: () => void; onPlus: () => void; testId: string }) {
  const t = useT()
  return (
    <span className="flex items-center gap-0.5" data-testid={testId}>
      <span>{label}</span>
      <SmallBtn label={t('textedit.earlier', { what: label })} onClick={onMinus} tiny>
        <Minus className="size-3" />
      </SmallBtn>
      <span className="tabular-nums text-fg" data-testid={`${testId}-value`}>
        {value.toFixed(2)}
      </span>
      <SmallBtn label={t('textedit.later', { what: label })} onClick={onPlus} tiny>
        <Plus className="size-3" />
      </SmallBtn>
    </span>
  )
}

function Count({ n }: { n: number }) {
  return <span className="rounded-full bg-bg/60 px-1.5 font-mono text-[10px] tabular-nums">{n}</span>
}

function Pill({
  children,
  onClick,
  disabled,
  title,
  danger,
  accent,
  testId,
}: {
  children: React.ReactNode
  onClick: () => void
  disabled?: boolean
  title?: string
  danger?: boolean
  accent?: boolean
  testId?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      data-testid={testId}
      className={cx(
        'flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-medium transition-colors disabled:opacity-40',
        accent ? 'bg-sun text-ink hover:brightness-105' : danger ? 'bg-raised text-cut hover:bg-cut/15' : 'bg-raised text-fg hover:bg-line',
      )}
    >
      {children}
    </button>
  )
}

function SmallBtn({
  label,
  onClick,
  children,
  disabled,
  active,
  danger,
  tiny,
  testId,
}: {
  label: string
  onClick: () => void
  children: React.ReactNode
  disabled?: boolean
  active?: boolean
  danger?: boolean
  tiny?: boolean
  testId?: string
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      className={cx(
        'grid place-items-center rounded-lg transition-colors disabled:opacity-40',
        tiny ? 'size-5' : 'size-7',
        active ? 'bg-sun text-ink' : danger ? 'text-muted hover:bg-cut/15 hover:text-cut' : 'text-muted hover:bg-surface hover:text-fg',
      )}
    >
      {children}
    </button>
  )
}
