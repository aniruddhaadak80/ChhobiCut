import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Captions,
  Download,
  Pause,
  Play,
  Redo2,
  Scissors,
  SkipBack,
  SkipForward,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
  WandSparkles,
} from 'lucide-react'
import { closeProject, importCaptionFile } from '../app/actions'
import { getVideo, seekBy, togglePlay } from '../app/player'
import { useEditorShortcuts } from '../app/shortcuts'
import { useMediaQuery } from '../app/useMediaQuery'
import { ErrorBoundary } from './ErrorBoundary'
import { CrashTest } from '../resilience/CrashTest'
import { useEdit } from '../app/useEdit'
import { useT, type MessageKey } from '../i18n'
import { formatTime } from '../lib/media'
import { onSaveStatus, type SaveStatus } from '../state/persist'
import { StorageWarning } from './StorageWarning'
import { redo, setUi, undo, updateProject, useHistoryState, useProject, useUi, type UiState } from '../state/store'
import { ExportDialog } from './ExportDialog'
import { Logo } from './Logo'
import { AiPanel } from './panels/AiPanel'
import { BrandPanel } from './panels/BrandPanel'
import { CutsPanel } from './panels/CutsPanel'
import { AudioPanel } from '../audio/ui/AudioPanel'
import { FormatPanel } from './panels/FormatPanel'
import { StylePanel } from './panels/StylePanel'
import { BrollPanel } from './panels/BrollPanel'
import { MotionPanel } from '../motion/ui/MotionPanel'
import { Preview } from './Preview'
import { ShortcutsDialog } from './ShortcutsDialog'
import { Timeline } from './Timeline'
import { TopControls } from './TopControls'
import { TranscribeDialog } from './TranscribeDialog'
import { TranscriptEditor } from './TranscriptEditor'
import { TextEditPanel } from '../textedit/TextEditPanel'
import { AgentButton, AgentDock } from '../agent/ui/AgentDock'
import { useTranscriptMode } from '../textedit/mode'
import { Onboarding } from './Onboarding'
import { MobileEditor } from './layout/MobileEditor'
import { Button, IconButton } from './ui'
import { cx } from '../lib/cx'
import { TracksTimeline } from '../nle/ui/TracksTimeline'
import { NlePreview } from '../nle/ui/NlePreview'
import { LosslessDialog } from '../nle/ui/LosslessDialog'
import { BeatSyncDialog } from '../nle/ui/BeatSyncDialog'
import { CollabButton, CollabRoot, HistoryButton } from '../collab/ui/CollabUi'
import { setNleUi, useNleUi, useSequenceDuration, useUsesNle } from '../nle/state'
import { VoiceButton } from '../voice/VoiceButton'
import { useVoiceShortcut } from '../voice/useVoiceShortcut'
import { ConsentDialog } from '../trust/ui/ConsentDialog'

type Panel = UiState['panel']
const PANELS: Panel[] = ['style', 'brand', 'format', 'cuts', 'ai', 'audio', 'broll', 'motion']

export function Editor() {
  const t = useT()
  useEditorShortcuts()
  useVoiceShortcut()
  const panel = useUi((s) => s.panel)
  const desktop = useMediaQuery('(min-width: 1024px)')
  const [skipCuts, setSkipCuts] = useState(true)
  const importRef = useRef<HTMLInputElement>(null)
  const [importError, setImportError] = useState<string | null>(null)

  const usesNle = useUsesNle()
  const view = useNleUi((s) => s.view)
  const onImport = () => importRef.current?.click()
  const onTranscribe = () => setUi({ dialog: 'transcribe' })

  const panelInner = (p: Panel) =>
    p === 'style' ? (
      <StylePanel />
    ) : p === 'brand' ? (
      <BrandPanel />
    ) : p === 'format' ? (
      <FormatPanel />
    ) : p === 'cuts' ? (
      <CutsPanel />
    ) : p === 'audio' ? (
      <AudioPanel />
    ) : p === 'broll' ? (
      <BrollPanel />
    ) : p === 'motion' ? (
      <MotionPanel />
    ) : (
      <AiPanel />
    )

  const panelBody = (p: Panel) => (
    <ErrorBoundary name={t(`editor.panel.${p}` as MessageKey)} resetKeys={[p]}>
      <CrashTest part="panel" />
      {panelInner(p)}
    </ErrorBoundary>
  )

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-bg">
      <TopBar />
      <input
        ref={importRef}
        type="file"
        accept=".srt,.vtt,.json"
        className="hidden"
        data-testid="import-captions"
        onChange={async (e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f) return
          try {
            setImportError(null)
            await importCaptionFile(f)
          } catch (err) {
            setImportError((err as Error).message)
          }
        }}
      />
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Left: style/brand/format/cuts (desktop) */}
        {desktop && (
          <aside className="flex w-[340px] shrink-0 flex-col border-r border-line bg-surface/40" aria-label={t('editor.designPanels')} data-tour="panels">
            <PanelTabs value={panel} onChange={(p) => setUi({ panel: p })} />
            <div className="oc-scroll min-h-0 flex-1 overflow-y-auto p-4">{panelBody(panel)}</div>
          </aside>
        )}

        {/* Center: preview */}
        <main className="relative flex min-h-0 min-w-0 flex-col max-lg:h-[46dvh] max-lg:shrink-0 lg:flex-1">
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            <div className="absolute left-1/2 top-1/3 size-[60%] -translate-x-1/2 rounded-full bg-sun/10 blur-[120px] dark:bg-ember/10" />
          </div>
          <div className="relative flex min-h-0 flex-1 flex-col p-3 sm:p-6">
            <ErrorBoundary name={t('crash.part.preview')} resetKeys={[usesNle]}>
              <CrashTest part="preview" />
              {usesNle ? <NlePreview /> : <Preview skipCuts={skipCuts} />}
            </ErrorBoundary>
          </div>
          <PlayerBar skipCuts={skipCuts} setSkipCuts={setSkipCuts} />
          <TimelineSwitch />
          <ErrorBoundary name={t('crash.part.timeline')} resetKeys={[view]}>
            <CrashTest part="timeline" />
            {view === 'tracks' ? <TracksTimeline /> : <Timeline />}
          </ErrorBoundary>
        </main>

        {/* Right: transcript (desktop) */}
        {desktop ? (
          <aside className="flex w-[380px] shrink-0 flex-col border-l border-line bg-surface/40" aria-label={t('editor.transcript')} data-tour="transcript">
            <TranscriptHeader onImport={onImport} onTranscribe={onTranscribe} />
            {importError && <p className="mx-4 rounded-lg bg-cut/10 px-3 py-2 text-xs text-cut">{importError}</p>}
            <div className="min-h-0 flex-1">
              <ErrorBoundary name={t('editor.transcript')}>
                <TranscriptBody onImport={onImport} onTranscribe={onTranscribe} />
              </ErrorBoundary>
            </div>
          </aside>
        ) : (
          <MobileEditor
            panelBody={panelBody}
            transcript={
              <div className="flex h-full flex-col">
                <TranscriptHeader onImport={onImport} onTranscribe={onTranscribe} />
                {importError && <p className="mx-4 rounded-lg bg-cut/10 px-3 py-2 text-xs text-cut">{importError}</p>}
                <div className="min-h-0 flex-1">
                  <ErrorBoundary name={t('editor.transcript')}>
                    <TranscriptBody onImport={onImport} onTranscribe={onTranscribe} />
                  </ErrorBoundary>
                </div>
              </div>
            }
          />
        )}
      </div>
      <ErrorBoundary name={t('editor.transcribe')}>
        <TranscribeDialog />
      </ErrorBoundary>
      <ErrorBoundary name={t('crash.part.export')}>
        <ExportDialog />
      </ErrorBoundary>
      <ShortcutsDialog />
      <LosslessDialog />
      <BeatSyncDialog />
      <ConsentDialog />
      <CollabRoot />
      <Onboarding />
      <ErrorBoundary name={t('crash.part.agent')} className="fixed bottom-4 right-4 z-50 max-w-sm shadow-xl">
        <CrashTest part="agent" />
        <AgentDock />
      </ErrorBoundary>
    </div>
  )
}

/** Switch the bottom area between the captions timeline and the multi-track editor. */
function TimelineSwitch() {
  const t = useT()
  const view = useNleUi((s) => s.view)
  return (
    <div className="flex items-center gap-1 px-3 pb-1 sm:px-6" role="tablist" aria-label={t('nle.view')}>
      {(['captions', 'tracks'] as const).map((v) => (
        <button
          key={v}
          type="button"
          role="tab"
          aria-selected={view === v}
          data-testid={`timeline-view-${v}`}
          onClick={() => setNleUi({ view: v })}
          className={cx('rounded-full px-3 py-1 text-xs font-medium transition-colors', view === v ? 'bg-fg text-bg' : 'text-muted hover:bg-raised hover:text-fg')}
        >
          {t(v === 'captions' ? 'nle.view.captions' : 'nle.view.tracks')}
        </button>
      ))}
    </div>
  )
}

function PanelTabs({ value, onChange }: { value: Panel; onChange: (p: Panel) => void }) {
  const t = useT()
  return (
    <div className="flex flex-wrap gap-1 border-b border-line p-2" role="tablist" aria-label={t('editor.panels')}>
      {PANELS.map((p, i) => (
        <button
          key={p}
          type="button"
          role="tab"
          aria-selected={value === p}
          title={`${t(`editor.panel.${p}` as MessageKey)} (${i + 1})`}
          data-testid={`panel-${p}`}
          onClick={() => onChange(p)}
          className={cx(
            'flex-auto whitespace-nowrap rounded-xl px-2 py-2 text-[13px] font-medium transition-colors',
            value === p ? 'bg-raised text-fg shadow-sm' : 'text-muted hover:text-fg',
          )}
        >
          {t(`editor.panel.${p}` as MessageKey)}
        </button>
      ))}
    </div>
  )
}

function TranscriptBody({ onImport, onTranscribe }: { onImport: () => void; onTranscribe: () => void }) {
  const [mode] = useTranscriptMode()
  const hasWords = useProject((p) => p.words.length > 0)
  return mode === 'text' && hasWords ? <TextEditPanel /> : <TranscriptEditor onImport={onImport} onTranscribe={onTranscribe} />
}

function TranscriptHeader({ onImport, onTranscribe }: { onImport: () => void; onTranscribe: () => void }) {
  const t = useT()
  const count = useProject((p) => p.words.length)
  const lang = useProject((p) => p.language)
  return (
    <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
      <Captions className="size-4 text-sun" />
      <span className="text-sm font-semibold">{t('editor.transcript')}</span>
      {count > 0 && (
        <span className="rounded-full bg-raised px-2 py-0.5 font-mono text-[10px] text-muted">
          {t('editor.words', { count })}
          {lang ? ` · ${lang}` : ''}
        </span>
      )}
      <div className="ml-auto flex items-center">
        {count > 0 && <TranscriptModeSwitch />}
        <IconButton label={t('editor.import')} onClick={onImport}>
          <Upload className="size-4" />
        </IconButton>
        {count > 0 && (
          <IconButton label={t('editor.retranscribe')} onClick={onTranscribe}>
            <WandSparkles className="size-4" />
          </IconButton>
        )}
      </div>
    </div>
  )
}

function TranscriptModeSwitch() {
  const t = useT()
  const [mode, setMode] = useTranscriptMode()
  return (
    <div className="mr-1 flex rounded-full bg-raised p-0.5 text-[11px] font-medium" role="group" aria-label={t('editor.transcript')}>
      {(['words', 'text'] as const).map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={mode === m}
          data-testid={`transcript-mode-${m}`}
          onClick={() => setMode(m)}
          className={cx('rounded-full px-2 py-0.5 transition-colors', mode === m ? 'bg-fg text-bg' : 'text-muted hover:text-fg')}
        >
          {t(m === 'words' ? 'textedit.mode.words' : 'textedit.mode.text')}
        </button>
      ))}
    </div>
  )
}

function TopBar() {
  const t = useT()
  const name = useProject((p) => p.name)
  const { canUndo, canRedo } = useHistoryState()
  const [status, setStatus] = useState<SaveStatus>('idle')
  useEffect(() => onSaveStatus(setStatus), [])
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-surface/70 px-2 backdrop-blur sm:px-3">
      <IconButton label={t('nav.home')} onClick={closeProject}>
        <ArrowLeft className="size-4" />
      </IconButton>
      <Logo size={26} className="hidden shrink-0 sm:block" />
      <h1 className="sr-only">{name || 'ChhobiCut'}</h1>
      <input
        aria-label={t('editor.projectName')}
        value={name}
        onChange={(e) => updateProject((p) => ({ ...p, name: e.target.value }), { key: 'name' })}
        className="min-w-0 max-w-56 flex-1 truncate rounded-lg bg-transparent px-2 py-1 font-display text-[15px] font-semibold outline-none hover:bg-raised focus:bg-raised"
      />
      <span className="hidden font-mono text-[10px] text-muted md:inline" aria-live="polite">
        {status === 'saving' ? t('common.saving') : status === 'saved' ? `● ${t('common.saved')}` : ''}
      </span>
      <StorageWarning />
      <div className="ml-auto flex items-center gap-0.5">
        <ErrorBoundary name={t('crash.part.agent')} fallback={null}>
          <AgentButton />
        </ErrorBoundary>
        <VoiceButton />
        <CollabButton />
        <HistoryButton />
        <IconButton label={t('common.undo')} onClick={undo} disabled={!canUndo}>
          <Undo2 className="size-4" />
        </IconButton>
        <IconButton label={t('common.redo')} onClick={redo} disabled={!canRedo}>
          <Redo2 className="size-4" />
        </IconButton>
        <div className="mx-1 hidden h-5 w-px bg-line sm:block" />
        <div className="hidden sm:block">
          <TopControls />
        </div>
        <Button
          variant="primary"
          size="md"
          className="ml-1"
          onClick={() => setUi({ dialog: 'export' })}
          aria-label={t('editor.export')}
          data-testid="open-export"
          aria-keyshortcuts="Control+E Meta+E"
          data-tour="export"
        >
          <Download className="size-4" />
          <span className="hidden sm:inline">{t('editor.export')}</span>
        </Button>
      </div>
    </header>
  )
}

function PlayerBar({ skipCuts, setSkipCuts }: { skipCuts: boolean; setSkipCuts: (v: boolean) => void }) {
  const t = useT()
  const nle = useUsesNle()
  const nlePlaying = useNleUi((s) => s.playing)
  const nleTime = useNleUi((s) => Math.floor(s.time * 10) / 10)
  const seqDuration = useSequenceDuration()
  const srcPlaying = useUi((s) => s.playing)
  const srcTime = useUi((s) => Math.floor(s.time * 10) / 10)
  const srcDuration = useProject((p) => p.media?.duration ?? 0)
  const playing = nle ? nlePlaying : srcPlaying
  const time = nle ? nleTime : srcTime
  const duration = nle ? seqDuration : srcDuration
  const edit = useEdit()
  const [muted, setMuted] = useState(false)
  return (
    <div className="relative flex items-center gap-1 px-3 pb-2 sm:px-6">
      <IconButton label={t('player.back')} onClick={() => seekBy(-1)}>
        <SkipBack className="size-4" />
      </IconButton>
      <button
        type="button"
        onClick={togglePlay}
        aria-label={playing ? t('player.pause') : t('player.play')}
        data-testid="play-toggle"
        aria-keyshortcuts="Space K"
        className="grid size-11 place-items-center rounded-full bg-fg text-bg shadow-lg transition-transform hover:scale-105 active:scale-95"
      >
        {playing ? <Pause className="size-5 fill-current" /> : <Play className="ml-0.5 size-5 fill-current" />}
      </button>
      <IconButton label={t('player.forward')} onClick={() => seekBy(1)}>
        <SkipForward className="size-4" />
      </IconButton>
      <div className="ml-2 font-mono text-xs tabular-nums text-muted">
        <span className="text-fg">{formatTime(time, true)}</span> / {formatTime(duration)}
      </div>
      <div className="ml-auto flex items-center gap-1">
        {!nle && edit.removed.length > 0 && (
          <button
            type="button"
            onClick={() => setSkipCuts(!skipCuts)}
            aria-pressed={skipCuts}
            title={t('player.skipCuts')}
            className={cx(
              'flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors',
              skipCuts ? 'bg-cut/15 text-cut' : 'text-muted hover:bg-raised',
            )}
          >
            <Scissors className="size-3.5" />
            <span className="hidden sm:inline">{formatTime(edit.editedDuration, true)}</span>
          </button>
        )}
        <IconButton
          label={muted ? t('player.unmute') : t('player.mute')}
          onClick={() => {
            const v = getVideo()
            if (v) v.muted = !v.muted
            setMuted(!muted)
          }}
        >
          {muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
        </IconButton>
      </div>
    </div>
  )
}
