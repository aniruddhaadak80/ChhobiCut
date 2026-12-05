import { useEffect, useRef, useState } from 'react'
import { Bot, Loader2, Send, Settings2, Square, X } from 'lucide-react'
import { useT, type MessageKey, type t as T } from '../../i18n'
import { cx } from '../../lib/cx'
import { Button, IconButton } from '../../components/ui'
import { setUi, useProject } from '../../state/store'
import { fmtTime, type Issue } from '../../vision/critic'
import type { ChatEntry } from '../store'
import { keepAll, refreshProviders, rejectAll, sendMessage, setAgent, stopAgent, syncAgentProject, useAgent } from '../store'
import { AgentSettingsDialog } from './AgentSettings'
import { ProposalCard } from './ProposalCard'
import type { SwarmEvent } from '../planner/swarm'

const EXAMPLES: MessageKey[] = ['agent.example.1', 'agent.example.2', 'agent.example.3', 'agent.example.4', 'agent.example.review']

/** Top-bar button that opens the agent, with the number of edits waiting for review. */
export function AgentButton() {
  const t = useT()
  const open = useAgent((s) => s.open)
  const pending = useAgent((s) => s.proposals.filter((p) => p.status === 'pending').length)
  return (
    <button
      type="button"
      onClick={() => setAgent({ open: !open })}
      aria-pressed={open}
      aria-label={pending ? `${t('agent.open')} – ${t('agent.pending', { count: pending })}` : t('agent.open')}
      title={t('agent.open')}
      data-testid="agent-open"
      className={cx(
        'relative inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition-colors',
        open ? 'bg-raised text-fg' : 'text-muted hover:bg-raised hover:text-fg',
      )}
    >
      <Bot className="size-4" />
      <span className="hidden sm:inline">{t('agent.open')}</span>
      {pending > 0 && (
        <span className="absolute -right-0.5 -top-0.5 grid min-w-4 place-items-center rounded-full bg-sun px-1 text-[10px] font-bold text-ink" aria-hidden="true">
          {pending}
        </span>
      )}
    </button>
  )
}

function eventText(t: typeof T, e: SwarmEvent): string {
  const role = t(`agent.role.${e.role}` as MessageKey)
  const model = e.by === 'rules' ? t('agent.settings.rules') : e.by
  if (e.kind === 'start') return t('agent.status.working', { role, model })
  if (e.kind === 'fallback') return t('agent.status.fallback', { role })
  return t('agent.status.done', { role, count: e.calls })
}

function agentText(t: typeof T, m: ChatEntry): string {
  if (m.kind === 'no-project') return t('agent.reply.noProject')
  if (m.kind === 'describe') return t('agent.reply.describe', { time: m.at ?? '', text: m.text })
  if (m.kind === 'critique')
    return m.count ? t('agent.reply.critique', { sampled: m.sampled ?? 0, count: m.count }) : t('agent.reply.critiqueClean', { sampled: m.sampled ?? 0 })
  if (m.kind === 'nothing') return m.text || t('agent.reply.nothing')
  if (m.kind === 'error') return m.text ? t('agent.reply.error', { message: m.text }) : t('agent.reply.stopped')
  const head = m.text ? `${m.text} ` : ''
  return `${head}${t('agent.reply.planned', { count: m.count ?? 0 })}`
}

/**
 * Chat-to-edit dock: a non-modal side sheet (full screen on phones) with the conversation,
 * live role activity and the Needs-review queue. Nothing changes the project until "Keep".
 */
export function AgentDock() {
  const t = useT()
  const open = useAgent((s) => s.open)
  const messages = useAgent((s) => s.messages)
  const proposals = useAgent((s) => s.proposals)
  const busy = useAgent((s) => s.busy)
  const activity = useAgent((s) => s.activity)
  const progress = useAgent((s) => s.progress)
  const stream = useAgent((s) => s.stream)
  const statusesLoaded = useAgent((s) => s.statuses.length > 0)
  const projectId = useProject((p) => p.id)
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    syncAgentProject(projectId)
  }, [projectId])
  useEffect(() => {
    if (!open) return
    inputRef.current?.focus()
    if (!statusesLoaded) void refreshProviders()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) setAgent({ open: false })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, statusesLoaded])
  // Braces matter: Chromium's scrollIntoView() now returns a Promise, and an effect that returns
  // anything but a cleanup function crashes React on unmount ("destroy is not a function").
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' })
  }, [messages.length, proposals.length, activity.length, stream?.text.length])

  if (!open) return <AgentSettingsDialog />

  const pending = proposals.filter((p) => p.status === 'pending')
  const submit = (text = draft) => {
    if (!text.trim() || busy) return
    setDraft('')
    void sendMessage(text)
  }

  return (
    <>
      <aside
        className="fixed inset-x-0 bottom-0 top-14 z-40 flex flex-col border-l border-line bg-surface shadow-2xl sm:left-auto sm:w-[420px]"
        aria-label={t('agent.title')}
        data-testid="agent-dock"
      >
        <header className="flex items-center gap-2 border-b border-line px-4 py-3">
          <Bot className="size-5 text-sun" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-base font-semibold leading-tight">{t('agent.title')}</h2>
            <p className="truncate text-[11px] text-muted">{t('agent.subtitle')}</p>
          </div>
          <IconButton label={t('agent.settings.title')} onClick={() => setAgent({ settingsOpen: true })} data-testid="agent-settings-open">
            <Settings2 className="size-4" />
          </IconButton>
          <IconButton label={t('common.close')} onClick={() => setAgent({ open: false })}>
            <X className="size-4" />
          </IconButton>
        </header>

        <div className="oc-scroll min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3" aria-live="polite">
          {messages.length === 0 && (
            <div className="space-y-2">
              <p className="text-sm text-muted">{t('agent.intro')}</p>
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">{t('agent.examples')}</p>
              <div className="flex flex-wrap gap-2">
                {EXAMPLES.map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => submit(t(k))}
                    className="rounded-full border border-line bg-raised px-3 py-1.5 text-left text-xs hover:border-fg/25"
                    data-testid="agent-example"
                  >
                    {t(k)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m) => (
            <div key={m.id} className={cx('flex', m.who === 'user' ? 'justify-end' : 'justify-start')}>
              <div
                className={cx(
                  'max-w-[85%] rounded-2xl px-3 py-2 text-sm',
                  m.who === 'user' ? 'bg-sun text-ink' : m.kind === 'error' ? 'bg-cut/10 text-cut' : 'bg-raised',
                )}
                data-testid={m.who === 'user' ? 'agent-user-msg' : 'agent-reply'}
              >
                {m.who === 'user' ? m.text : agentText(t, m)}
                {m.who === 'agent' && m.rulesOnly && m.kind === 'planned' && <p className="mt-1 text-[11px] text-muted">{t('agent.reply.rulesOnly')}</p>}
                {m.kind === 'critique' && !!m.issues?.length && <IssueList t={t} issues={m.issues} />}
                {m.kind === 'critique' && m.facesChecked === false && <p className="mt-1 text-[11px] text-muted">{t('agent.reply.noFaces')}</p>}
              </div>
            </div>
          ))}

          {busy && (
            <div className="space-y-1 rounded-xl border border-line px-3 py-2 text-xs" role="status" data-testid="agent-busy">
              <div className="flex items-center gap-2">
                <Loader2 className="size-3.5 animate-spin text-sun" />
                <span className="flex-1 text-muted">
                  {progress && progress.stage === 'download'
                    ? t('agent.status.download', { pct: Math.round(progress.progress * 100) })
                    : progress?.stage === 'watch'
                      ? t('agent.status.watching', { done: Math.round(progress.progress * 100), total: 100 })
                      : stream
                        ? t('agent.status.streaming', { role: t(`agent.role.${stream.role}` as MessageKey) })
                        : activity.length
                      ? eventText(t, activity[activity.length - 1])
                      : t('agent.status.thinking')}
                </span>
                <IconButton label={t('agent.stop')} onClick={stopAgent} className="size-7">
                  <Square className="size-3" />
                </IconButton>
              </div>
              {stream?.text && (
                <pre
                  className="oc-scroll max-h-32 overflow-y-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-snug text-fg/80"
                  aria-label={t('agent.stream.label')}
                  data-testid="agent-stream"
                >
                  {stream.text.slice(-1200)}
                </pre>
              )}
              {progress?.stage === 'download' && (
                <div className="h-1 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress.progress * 100)} aria-label={t('agent.status.downloadLabel')}>
                  <div className="h-full bg-sun transition-[width]" style={{ width: `${Math.round(progress.progress * 100)}%` }} />
                </div>
              )}
            </div>
          )}

          {proposals.length > 0 && (
            <section className="space-y-2 pt-2" aria-labelledby="agent-review-title" data-testid="agent-review">
              <div className="flex items-center gap-2">
                <h3 id="agent-review-title" className="flex-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
                  {t('agent.review.title')} {pending.length > 0 && <span className="text-fg">· {t('agent.review.count', { count: pending.length })}</span>}
                </h3>
                {pending.length > 1 && (
                  <>
                    <Button size="sm" variant="ghost" onClick={rejectAll} data-testid="agent-reject-all">
                      {t('agent.review.rejectAll')}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={keepAll} data-testid="agent-keep-all">
                      {t('agent.review.keepAll')}
                    </Button>
                  </>
                )}
              </div>
              {proposals.map((p) => (
                <ProposalCard key={p.id} p={p} />
              ))}
            </section>
          )}
          <div ref={endRef} />
        </div>

        <form
          className="flex items-end gap-2 border-t border-line p-3"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <label htmlFor="agent-input" className="sr-only">
            {t('agent.inputLabel')}
          </label>
          <textarea
            id="agent-input"
            ref={inputRef}
            rows={2}
            maxLength={2000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                submit()
              }
            }}
            placeholder={t('agent.placeholder')}
            className="oc-scroll max-h-40 min-h-[2.5rem] flex-1 resize-none rounded-xl border border-line bg-raised px-3 py-2 text-sm outline-none placeholder:text-muted focus:border-sun"
            data-testid="agent-input"
          />
          <Button type="submit" variant="primary" disabled={!draft.trim() || busy} aria-label={t('agent.send')} data-testid="agent-send" className="size-10 px-0">
            <Send className="size-4" />
          </Button>
        </form>
      </aside>
      <AgentSettingsDialog />
    </>
  )
}

const KIND_KEY: Record<Issue['kind'], MessageKey> = {
  black: 'vision.issue.black',
  jumpCut: 'vision.issue.jumpCut',
  captionFace: 'vision.issue.captionFace',
  lowContrast: 'vision.issue.lowContrast',
  shaky: 'vision.issue.shaky',
  offBrand: 'vision.issue.offBrand',
  vlm: 'vision.issue.vlm',
}

/** Timestamped issues from the vision critic; clicking one seeks the preview there. */
function IssueList({ t, issues }: { t: typeof T; issues: Issue[] }) {
  return (
    <ul className="mt-2 space-y-1" aria-label={t('vision.issue.list')} data-testid="agent-issues">
      {issues.slice(0, 20).map((i) => (
        <li key={i.id}>
          <button
            type="button"
            onClick={() => setUi({ time: i.sourceAt })}
            className="flex w-full items-start gap-2 rounded-lg px-1.5 py-1 text-left text-xs hover:bg-fg/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sun"
          >
            <span className={cx('mt-1 size-2 shrink-0 rounded-full', i.severity === 'high' ? 'bg-cut' : i.severity === 'medium' ? 'bg-sun' : 'bg-muted')} aria-hidden />
            <span className="flex-1">
              <span className="font-medium">{t(KIND_KEY[i.kind])}</span> <span className="text-muted">{t('vision.issue.at', { time: fmtTime(i.at) })}</span>
              {i.kind === 'vlm' && i.detail && <span className="block text-muted">{i.detail}</span>}
              {!i.fix && i.kind !== 'vlm' && <span className="block text-muted">{t('vision.issue.noFix')}</span>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}
