import { useEffect, useId, useMemo, useRef, useState, type ComponentType } from 'react'
import {
  ArrowLeft,
  AudioLines,
  Music2,
  Gauge,
  Mic,
  Captions,
  CornerDownLeft,
  Download,
  Eraser,
  FileText,
  Film,
  ImagePlus,
  Keyboard,
  Languages,
  Layers,
  Monitor,
  Moon,
  Palette,
  Pause,
  Play,
  Redo2,
  Replace,
  Search,
  ShieldAlert,
  Sparkles,
  Star,
  Sun,
  TextCursorInput,
  Undo2,
  Upload,
  Wand2,
  WandSparkles,
} from 'lucide-react'
import { closeProject, openSample, openStored } from '../app/actions'
import { MOD, score, setPaletteOpen, usePaletteOpen } from '../app/palette'
import { togglePlay } from '../app/player'
import { setThemePref } from '../app/theme'
import { toast } from '../app/toast'
import { LOCALES, setLocale, useT, type MessageKey } from '../i18n'
import { cx } from '../lib/cx'
import { listProjects, type ProjectSummary } from '../state/persist'
import { getProject, redo, setUi, undo, useHasProject, useUi, type UiState } from '../state/store'
import { REPO_URL } from './TopControls'
import { Kbd } from './ui'
import { setStyleTab } from './panels/style-tab'
import { setTranscriptMode } from '../textedit/mode'
import { cleanUpAll } from '../textedit/actions'
import { enhanceVoice, setAudio } from '../audio/actions'
import { setAudioStatus, getAudioStatus } from '../audio/status'
import { runSuggestBroll } from '../broll/actions'
import { setCensor } from '../censor/actions'
import { censorOf } from '../censor'

interface Command {
  id: string
  label: string
  group: string
  icon: ComponentType<{ className?: string }>
  keys?: string[]
  keywords?: string
  run: () => void | Promise<void>
}

const PANELS: UiState['panel'][] = ['style', 'brand', 'format', 'cuts', 'ai', 'audio', 'broll', 'motion']

/** Open the text-edit transcript view (on phones: close any sheet so the transcript shows). */
function openTextEdit() {
  setTranscriptMode('text')
  clickTestId('sheet-tab-transcript')
}

/** Open a design panel, and its bottom sheet on phones. */
function openPanel(p: UiState['panel']) {
  setUi({ panel: p })
  if (!document.querySelector('[data-testid="bottom-sheet"]') || !document.querySelector(`[data-testid="sheet-tab-${p}"][aria-pressed="true"]`)) clickTestId(`sheet-tab-${p}`)
}

function clickTestId(id: string) {
  document.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.click()
}

/** Ctrl/⌘+K: search every action, panel, setting and recent project. */
export function CommandPalette() {
  const t = useT()
  const open = usePaletteOpen()
  const hasProject = useHasProject()
  const playing = useUi((s) => s.playing)
  const ref = useRef<HTMLDialogElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listId = useId()
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const [recent, setRecent] = useState<ProjectSummary[]>([])

  // Global shortcut, also on the landing page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen(!ref.current?.open)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) {
      d.showModal?.()
      inputRef.current?.focus()
      listProjects()
        .then((r) => setRecent(r.slice(0, 6)))
        .catch(() => undefined)
    }
    if (!open && d.open) d.close?.()
  }, [open])

  const commands = useMemo<Command[]>(() => {
    const g = { actions: t('palette.group.actions'), nav: t('palette.group.navigate'), projects: t('palette.group.projects'), prefs: t('palette.group.preferences') }
    const list: Command[] = []
    if (hasProject) {
      list.push(
        { id: 'play', label: playing ? t('player.pause') : t('player.play'), group: g.actions, icon: playing ? Pause : Play, keys: ['Space'], run: togglePlay },
        { id: 'export', label: t('palette.export'), group: g.actions, icon: Download, keys: [MOD, 'E'], keywords: 'mp4 gif render download', run: () => setUi({ dialog: 'export' }) },
        { id: 'transcribe', label: t('editor.transcribe'), group: g.actions, icon: WandSparkles, keywords: 'whisper transcribe subtitles', run: () => setUi({ dialog: 'transcribe' }) },
        { id: 'import', label: t('editor.import'), group: g.actions, icon: FileText, keywords: 'srt vtt json subtitles', run: () => clickTestId('import-captions') },
        { id: 'undo', label: t('common.undo'), group: g.actions, icon: Undo2, keys: [MOD, 'Z'], run: undo },
        { id: 'redo', label: t('common.redo'), group: g.actions, icon: Redo2, keys: [MOD, 'Shift', 'Z'], run: redo },
        ...PANELS.map((p, i) => ({
          id: `panel-${p}`,
          label: t('palette.panel', { name: t(`editor.panel.${p}` as MessageKey) }),
          group: g.nav,
          icon: p === 'ai' ? Sparkles : p === 'format' || p === 'broll' ? Film : p === 'audio' ? AudioLines : Captions,
          keys: [String(i + 1)],
          run: () => openPanel(p),
        })),
        {
          id: 'audio-enhance',
          label: t('palette.audio.enhance'),
          group: g.actions,
          icon: Mic,
          keywords: 'studio sound noise removal denoise rnnoise clean voice loudness',
          run: () => {
            enhanceVoice()
            openPanel('audio')
            toast(t('audio.enhanced'), { kind: 'success', action: { label: t('common.undo'), run: undo } })
          },
        },
        {
          id: 'audio-denoise',
          label: t('palette.audio.denoise'),
          group: g.actions,
          icon: AudioLines,
          keywords: 'noise removal background hiss hum rnnoise',
          run: () => {
            setAudio((a) => ({ denoise: { enabled: !a.denoise.enabled } }))
            openPanel('audio')
          },
        },
        {
          id: 'audio-loudness',
          label: t('palette.audio.loudness'),
          group: g.actions,
          icon: Gauge,
          keywords: 'lufs normalize normalise loudness tiktok youtube volume',
          run: () => {
            setAudio({ loudness: { target: '-14' } })
            openPanel('audio')
          },
        },
        {
          id: 'audio-music',
          label: t('palette.audio.music'),
          group: g.actions,
          icon: Music2,
          keywords: 'background music bed song duck ducking soundtrack',
          run: () => {
            setAudio({ music: { enabled: true } })
            openPanel('audio')
          },
        },
        {
          id: 'audio-ab',
          label: t('palette.audio.ab'),
          group: g.actions,
          icon: AudioLines,
          keywords: 'a/b compare original processed bypass',
          run: () => setAudioStatus({ bypass: !getAudioStatus().bypass }),
        },
        { id: 'text-edit', label: t('palette.textEdit'), group: g.nav, icon: TextCursorInput, keywords: 'transcript descript edit by text delete words', run: openTextEdit },
        {
          id: 'find-replace',
          label: t('textedit.toggleReplace'),
          group: g.actions,
          icon: Replace,
          keys: [MOD, 'F'],
          keywords: 'search find replace transcript',
          run: () => {
            openTextEdit()
            // The text view mounts on the next frame.
            setTimeout(() => {
              const el = document.querySelector<HTMLInputElement>('[data-testid="te-search"]')
              el?.focus()
              el?.select()
            }, 50)
          },
        },
        {
          id: 'cleanup',
          label: t('palette.cleanup'),
          group: g.actions,
          icon: Eraser,
          keywords: 'clean up fillers um uh repeats stutters pauses silence',
          run: () => {
            cleanUpAll()
            toast(t('palette.cleanedUp'), { kind: 'success', action: { label: t('common.undo'), run: undo } })
          },
        },
        {
          id: 'overlays',
          label: t('palette.overlays'),
          group: g.nav,
          icon: Layers,
          keywords: 'sticker emoji progress bar title card overlay',
          run: () => {
            setStyleTab('overlays')
            openPanel('style')
          },
        },
        {
          id: 'brand-kits',
          label: t('palette.brandKits'),
          group: g.nav,
          icon: Palette,
          keywords: 'brand kit fonts colours colors logo save import',
          run: () => {
            openPanel('brand')
            setTimeout(() => document.querySelector('[data-testid="brand-kits"]')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 50)
          },
        },
        {
          id: 'motion',
          label: t('palette.motion'),
          group: g.actions,
          icon: Wand2,
          keywords: 'motion graphics style pack look lut grade colour color scopes title lower third counter chart',
          run: () => openPanel('motion'),
        },
        {
          id: 'broll-add',
          label: t('palette.brollAdd'),
          group: g.actions,
          icon: ImagePlus,
          keywords: 'b-roll broll image gif video clip overlay media insert stock',
          run: () => {
            openPanel('broll')
            setTimeout(() => clickTestId('broll-add'), 50)
          },
        },
        {
          id: 'broll-suggest',
          label: t('palette.brollSuggest'),
          group: g.actions,
          icon: Wand2,
          keywords: 'b-roll broll suggest keywords placeholders auto',
          run: () => {
            openPanel('broll')
            runSuggestBroll()
          },
        },
        {
          id: 'censor',
          label: t('palette.censor'),
          group: g.actions,
          icon: ShieldAlert,
          keywords: 'profanity censor bleep swear curse mute asterisk clean',
          run: () => {
            const on = !censorOf(getProject() ?? {}).enabled
            setCensor({ enabled: on })
            toast(on ? t('censor.on') : t('censor.off'), { kind: 'success', action: { label: t('common.undo'), run: undo } })
          },
        },
        { id: 'voice', label: t('palette.voice'), group: g.actions, icon: Mic, keys: ['V'], keywords: 'voice speak talk push to talk command microphone বলুন बोलें', run: () => clickTestId('voice-button') },
        { id: 'consent', label: t('consent.registry'), group: g.nav, icon: ShieldAlert, keywords: 'consent voice clone face swap avatar lip sync likeness rights responsible ai', run: () => setUi({ dialog: 'consent' }) },
        { id: 'shortcuts', label: t('nav.shortcuts'), group: g.nav, icon: Keyboard, keys: ['?'], run: () => setUi({ dialog: 'shortcuts' }) },
        { id: 'home', label: t('palette.home'), group: g.nav, icon: ArrowLeft, keywords: 'projects dashboard close', run: closeProject },
      )
    } else {
      list.push(
        { id: 'open-file', label: t('palette.openVideo'), group: g.actions, icon: Upload, keywords: 'upload drop new project', run: () => clickTestId('file-input') },
        {
          id: 'sample',
          label: t('hero.sample'),
          group: g.actions,
          icon: Play,
          keywords: 'demo',
          run: async () => {
            try {
              await openSample()
            } catch {
              toast(t('error.video'), { kind: 'error' })
            }
          },
        },
      )
    }
    for (const r of hasProject ? [] : recent)
      list.push({
        id: `project-${r.id}`,
        label: r.name,
        group: g.projects,
        icon: Film,
        run: async () => {
          if (!(await openStored(r.id))) toast(t('hero.recentMissing'), { kind: 'error' })
        },
      })
    list.push(
      { id: 'theme-dark', label: t('palette.theme', { name: t('theme.dark') }), group: g.prefs, icon: Moon, run: () => setThemePref('dark') },
      { id: 'theme-light', label: t('palette.theme', { name: t('theme.light') }), group: g.prefs, icon: Sun, run: () => setThemePref('light') },
      { id: 'theme-system', label: t('palette.theme', { name: t('theme.system') }), group: g.prefs, icon: Monitor, run: () => setThemePref('system') },
      ...LOCALES.map((l) => ({
        id: `lang-${l.id}`,
        label: `${t('nav.language')}: ${l.label}`,
        group: g.prefs,
        icon: Languages,
        keywords: 'language bangla bengali hindi english',
        run: () => setLocale(l.id),
      })),
      { id: 'github', label: t('nav.github'), group: g.prefs, icon: Star, keywords: 'source code repo', run: () => void window.open(REPO_URL, '_blank', 'noopener') },
    )
    return list
  }, [t, hasProject, playing, recent])

  const results = useMemo(() => {
    if (!q.trim()) return commands
    return commands
      .map((c) => ({ c, s: Math.max(score(q, c.label), score(q, c.keywords ?? '') * 0.6) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .map((x) => x.c)
  }, [commands, q])

  const sel = Math.min(active, Math.max(0, results.length - 1))
  const close = () => {
    setPaletteOpen(false)
    setQ('')
    setActive(0)
  }
  const run = (c: Command | undefined) => {
    if (!c) return
    close()
    // Let the dialog close (and focus return) before the command opens its own UI.
    setTimeout(() => void c.run(), 0)
  }

  useEffect(() => {
    document.getElementById(`${listId}-${sel}`)?.scrollIntoView({ block: 'nearest' })
  }, [sel, listId])

  return (
    <dialog
      ref={ref}
      aria-label={t('palette.title')}
      data-testid="command-palette"
      // The native close event is queued; ignore a late one when the palette was already reopened.
      onClose={() => {
        if (!ref.current?.open) close()
      }}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => e.target === ref.current && close()}
      className="mx-auto mt-[12vh] mb-auto w-[calc(100%-1.5rem)] max-w-xl overflow-hidden rounded-3xl border border-line bg-surface p-0 text-fg shadow-[var(--shadow-pop)] backdrop:bg-black/50 backdrop:backdrop-blur-sm open:animate-pop"
    >
      {open && (
        <div className="flex max-h-[min(70vh,560px)] flex-col">
          <div className="flex items-center gap-3 border-b border-line px-4">
            <Search className="size-4 shrink-0 text-muted" aria-hidden />
            <input
              ref={inputRef}
              value={q}
              onChange={(e) => {
                setQ(e.target.value)
                setActive(0)
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  setActive((a) => (results.length ? (a + 1) % results.length : 0))
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault()
                  setActive((a) => (results.length ? (a - 1 + results.length) % results.length : 0))
                } else if (e.key === 'Enter') {
                  e.preventDefault()
                  run(results[sel])
                }
              }}
              placeholder={t('palette.placeholder')}
              aria-label={t('palette.title')}
              role="combobox"
              aria-expanded="true"
              aria-controls={listId}
              aria-activedescendant={results.length ? `${listId}-${sel}` : undefined}
              aria-autocomplete="list"
              autoComplete="off"
              spellCheck={false}
              data-testid="palette-input"
              className="h-14 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint"
            />
            <Kbd>Esc</Kbd>
          </div>
          <ul id={listId} role="listbox" aria-label={t('palette.title')} className="oc-scroll min-h-0 flex-1 overflow-y-auto p-2">
            {results.length === 0 && (
              <li role="presentation" className="px-3 py-8 text-center text-sm text-muted">
                {t('palette.empty', { query: q })}
              </li>
            )}
            {results.map((c, i) => {
              const header = !q.trim() && (i === 0 || results[i - 1].group !== c.group)
              const Icon = c.icon
              return (
                <li key={c.id} role="presentation">
                  {header && (
                    <div role="presentation" className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted first:pt-1">
                      {c.group}
                    </div>
                  )}
                  <div
                    id={`${listId}-${i}`}
                    role="option"
                    aria-selected={i === sel}
                    data-testid={`cmd-${c.id}`}
                    onPointerMove={() => i !== sel && setActive(i)}
                    onClick={() => run(c)}
                    className={cx(
                      'flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors',
                      i === sel ? 'bg-raised text-fg' : 'text-fg/90',
                    )}
                  >
                    <Icon className={cx('size-4 shrink-0', i === sel ? 'text-fg' : 'text-muted')} aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{c.label}</span>
                    {c.keys && (
                      <span className="flex shrink-0 gap-1" aria-hidden>
                        {c.keys.map((k) => (
                          <Kbd key={k}>{k}</Kbd>
                        ))}
                      </span>
                    )}
                    {i === sel && <CornerDownLeft className="size-3.5 shrink-0 text-muted" aria-hidden />}
                  </div>
                </li>
              )
            })}
          </ul>
          <div className="flex items-center gap-4 border-t border-line px-4 py-2 text-[11px] text-muted">
            <span className="inline-flex items-center gap-1">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> {t('palette.hint.move')}
            </span>
            <span className="inline-flex items-center gap-1">
              <Kbd>↵</Kbd> {t('palette.hint.run')}
            </span>
            <span className="ml-auto inline-flex items-center gap-1">
              <Kbd>{MOD}</Kbd>
              <Kbd>K</Kbd>
            </span>
          </div>
        </div>
      )}
    </dialog>
  )
}
