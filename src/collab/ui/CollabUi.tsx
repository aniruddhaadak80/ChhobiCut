import { useEffect, useId, useState } from 'react'
import { Copy, GitBranch, LogOut, Users } from 'lucide-react'
import { useT } from '../../i18n'
import type { MessageKey } from '../../i18n/en'
import { toast } from '../../app/toast'
import { formatTime } from '../../lib/media'
import { Button, Dialog, IconButton } from '../../components/ui'
import { createRoomKey, signalingServers } from '../room'
import { leaveCollab, setCollab, setCollabName, startCollab, useCollab, checkCollabLink } from '../session'
import { checkoutNode, startHistoryTree, treeRedo, treeUndo, useHistoryTree } from '../history'

/** Top-bar button: opens the live session dialog and shows how many people are here. */
export function CollabButton() {
  const t = useT()
  const peers = useCollab((s) => s.peers.length)
  const status = useCollab((s) => s.status)
  const on = status === 'waiting' || status === 'connected' || status === 'connecting'
  return (
    <IconButton
      label={peers ? t('collab.buttonPeers', { count: peers + 1 }) : t('collab.button')}
      active={on}
      onClick={() => setCollab({ dialog: 'collab' })}
      data-testid="open-collab"
      className="relative"
    >
      <Users className="size-4" />
      {peers > 0 && (
        <span aria-hidden className="absolute -right-0.5 -top-0.5 rounded-full bg-accent px-1 font-mono text-[9px] font-bold leading-4 text-accent-fg">
          {peers + 1}
        </span>
      )}
    </IconButton>
  )
}

export function HistoryButton() {
  const t = useT()
  return (
    <IconButton label={t('history.button')} onClick={() => setCollab({ dialog: 'history' })} data-testid="open-history">
      <GitBranch className="size-4" />
    </IconButton>
  )
}

/** Mount once in the editor: starts the history tree and checks for a `#collab=` link. */
export function CollabRoot() {
  useEffect(() => startHistoryTree(), [])
  useEffect(() => {
    checkCollabLink()
    const onHash = () => checkCollabLink()
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  return (
    <>
      <CollabDialog />
      <HistoryDialog />
    </>
  )
}

function CollabDialog() {
  const t = useT()
  const open = useCollab((s) => s.dialog === 'collab')
  return (
    <Dialog open={open} onClose={() => setCollab({ dialog: null })} title={t('collab.title')}>
      {open && <CollabBody />}
    </Dialog>
  )
}

const KNOWN_ERRORS = new Set(['update-too-large', 'doc-too-large', 'invalid-project', 'malformed-update'])

function CollabBody() {
  const t = useT()
  const ids = useId()
  const s = useCollab((x) => x)
  const [name, setName] = useState(s.name)
  const active = s.status === 'connecting' || s.status === 'waiting' || s.status === 'connected'
  const errorText = s.error
    ? KNOWN_ERRORS.has(s.error)
      ? t(`collab.error.${s.error}` as MessageKey)
      : t('collab.error.generic', { message: s.error.slice(0, 200) })
    : null
  const copy = async () => {
    if (!s.link) return
    try {
      await navigator.clipboard.writeText(s.link)
      toast(t('collab.copied'))
    } catch {
      /* the field is selectable */
    }
  }
  return (
    <div className="space-y-4 text-sm">
      <p className="text-muted">{t('collab.intro')}</p>
      {errorText && (
        <p role="alert" className="rounded-xl border border-cut/40 bg-cut/10 p-3 text-fg">
          {errorText}
        </p>
      )}
      <div className="space-y-1.5">
        <label htmlFor={`${ids}-name`} className="block text-xs font-medium text-muted">
          {t('collab.name')}
        </label>
        <input
          id={`${ids}-name`}
          value={name}
          maxLength={40}
          placeholder={t('collab.namePlaceholder')}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => setCollabName(name)}
          className="w-full rounded-xl border border-line bg-raised px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
      </div>

      {s.pendingJoin && !active && (
        <div className="space-y-3 rounded-2xl border border-line p-3">
          <p>{t('collab.joinPrompt')}</p>
          <p className="text-xs text-muted">{t('collab.joinPrivacy')}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              data-testid="collab-join"
              onClick={() => {
                setCollabName(name)
                if (s.pendingJoin) void startCollab('join', s.pendingJoin)
              }}
            >
              {t('collab.join')}
            </Button>
            <Button onClick={() => setCollab({ pendingJoin: null, dialog: null })}>{t('collab.decline')}</Button>
          </div>
        </div>
      )}

      {!s.pendingJoin && !active && (
        <Button
          variant="primary"
          data-testid="collab-start"
          onClick={() => {
            setCollabName(name)
            void startCollab('host', createRoomKey())
          }}
        >
          <Users className="size-4" />
          {t('collab.start')}
        </Button>
      )}

      {active && (
        <>
          <p role="status" className="font-medium" data-testid="collab-status">
            ● {t(`collab.status.${s.status}` as MessageKey)}
          </p>
          {s.link && (
            <div className="space-y-1.5">
              <label htmlFor={`${ids}-link`} className="block text-xs font-medium text-muted">
                {t('collab.link')}
              </label>
              <div className="flex gap-2">
                <input
                  id={`${ids}-link`}
                  readOnly
                  value={s.link}
                  onFocus={(e) => e.currentTarget.select()}
                  className="min-w-0 flex-1 rounded-xl border border-line bg-raised px-3 py-2 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  data-testid="collab-link"
                />
                <IconButton label={t('collab.copy')} onClick={copy}>
                  <Copy className="size-4" />
                </IconButton>
              </div>
            </div>
          )}
          <div>
            <h3 className="mb-1.5 text-xs font-medium text-muted">{t('collab.peers')}</h3>
            <ul className="space-y-1">
              <li className="flex items-center gap-2">
                <span aria-hidden className="size-2.5 rounded-full" style={{ background: s.color }} />
                {(s.name || t('collab.namePlaceholder')) + ` (${t('collab.you')})`}
              </li>
              {s.peers.map((p) => (
                <li key={p.clientId} className="flex items-center gap-2">
                  <span aria-hidden className="size-2.5 rounded-full" style={{ background: p.color }} />
                  <span className="truncate">{p.name}</span>
                  {p.time !== null && p.view && (
                    <span className="text-xs text-muted">{t('collab.peerAt', { time: formatTime(p.time), view: t(`collab.view.${p.view}` as MessageKey) })}</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
          <Button onClick={() => void leaveCollab()} data-testid="collab-leave">
            <LogOut className="size-4" />
            {t('collab.leave')}
          </Button>
        </>
      )}
      <ul className="list-disc space-y-1 pl-5 text-xs text-muted">
        <li>{t('collab.media')}</li>
        <li>{t('collab.offline')}</li>
        <li>{t('collab.signaling', { server: signalingServers().join(', ') })}</li>
      </ul>
    </div>
  )
}

/** Other people's playheads over the tracks timeline (presence cursors). */
export function PeerPlayheads({ offset, pps }: { offset: number; pps: number }) {
  const t = useT()
  const peers = useCollab((s) => s.peers)
  const shown = peers.filter((p) => p.view === 'tracks' && p.time !== null)
  if (!shown.length) return null
  return (
    <div role="group" aria-label={t('collab.presence')} className="pointer-events-none absolute inset-0 z-10" data-testid="peer-playheads">
      {shown.map((p) => (
        <div key={p.clientId} className="absolute inset-y-0 w-px" style={{ left: offset + (p.time ?? 0) * pps, background: p.color }}>
          <span aria-hidden className="absolute left-0.5 top-0 max-w-24 truncate rounded px-1 text-[9px] font-semibold leading-4 text-white" style={{ background: p.color }}>
            {p.name}
          </span>
          <span className="sr-only">{t('collab.peerPlayhead', { name: p.name, time: formatTime(p.time ?? 0) })}</span>
        </div>
      ))}
    </div>
  )
}

// ── branching history ───────────────────────────────────────────────────

function HistoryDialog() {
  const t = useT()
  const open = useCollab((s) => s.dialog === 'history')
  return (
    <Dialog open={open} onClose={() => setCollab({ dialog: null })} title={t('history.title')} wide>
      {open && <HistoryBody />}
    </Dialog>
  )
}

const LANE_W = 14
const ROW_H = 32

function HistoryBody() {
  const t = useT()
  const { tree } = useHistoryTree()
  if (!tree) return <p className="text-sm text-muted">{t('history.empty')}</p>
  const layout = tree.layout()
  const laneOf = new Map(layout.map((l) => [l.id, l.lane]))
  const lanes = Math.max(...layout.map((l) => l.lane)) + 1
  const onPath = new Set(tree.path(tree.current))
  const labelOf = (label: string) => {
    if (label === 'open') return t('history.open')
    const peer = label.startsWith('peer:')
    const areas = (peer ? label.slice(5) : label)
      .split(',')
      .filter(Boolean)
      .map((a) => t(`history.area.${a}` as MessageKey))
      .join(', ')
    return peer ? t('history.peer', { label: areas }) : areas
  }
  const width = lanes * LANE_W + 8
  // Newest first; the graph is drawn from the same rows.
  const rows = [...layout].reverse()
  const index = new Map(rows.map((r, i) => [r.id, i]))
  const lines = layout
    .map((l) => {
      const n = tree.node(l.id)
      if (!n || n.parent === null) return null
      const from = index.get(n.parent) ?? 0
      const to = index.get(l.id) ?? 0
      const x1 = 4 + (laneOf.get(n.parent) ?? 0) * LANE_W + LANE_W / 2
      const x2 = 4 + l.lane * LANE_W + LANE_W / 2
      return { key: l.id, x1, y1: from * ROW_H + ROW_H / 2, x2, y2: to * ROW_H + ROW_H / 2, on: onPath.has(l.id) }
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted">{t('history.intro')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={treeUndo} disabled={!tree.canUndo()} data-testid="history-undo">
          {t('history.undo')}
        </Button>
        <Button onClick={treeRedo} disabled={!tree.canRedo()} data-testid="history-redo">
          {t('history.redo')}
        </Button>
        <span className="ml-auto text-xs text-muted">{t('history.branches', { count: lanes })}</span>
      </div>
      <div className="relative max-h-[55vh] overflow-auto rounded-2xl border border-line" data-testid="history-tree">
        <svg aria-hidden className="pointer-events-none absolute left-0 top-0" width={width} height={rows.length * ROW_H}>
          {lines.map((l) => (
            <path
              key={l.key}
              d={`M${l.x1} ${l.y1} C${l.x1} ${(l.y1 + l.y2) / 2} ${l.x2} ${(l.y1 + l.y2) / 2} ${l.x2} ${l.y2}`}
              fill="none"
              strokeWidth={l.on ? 2.5 : 1.5}
              className={l.on ? 'stroke-accent' : 'stroke-line-strong'}
            />
          ))}
          {rows.map((r, i) => (
            <circle
              key={r.id}
              cx={4 + r.lane * LANE_W + LANE_W / 2}
              cy={i * ROW_H + ROW_H / 2}
              r={r.id === tree.current ? 5 : 3.5}
              className={r.id === tree.current ? 'fill-accent' : onPath.has(r.id) ? 'fill-fg' : 'fill-muted'}
            />
          ))}
        </svg>
        <ol>
          {rows.map((r) => {
            const n = tree.node(r.id)
            if (!n) return null
            const label = labelOf(n.label)
            const time = new Date(n.at).toLocaleTimeString()
            const current = r.id === tree.current
            return (
              <li key={r.id} style={{ height: ROW_H }}>
                <button
                  type="button"
                  onClick={() => checkoutNode(r.id)}
                  aria-current={current ? 'step' : undefined}
                  aria-label={t('history.goto', { label, time })}
                  className="flex h-full w-full items-center gap-2 pr-3 text-left hover:bg-raised focus-visible:bg-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
                  style={{ paddingLeft: width + 4 }}
                  data-testid="history-node"
                >
                  <span className={current ? 'font-semibold' : onPath.has(r.id) ? '' : 'text-muted'}>{label}</span>
                  <span className="ml-auto font-mono text-[10px] text-muted">{time}</span>
                  {current && <span className="rounded-full bg-accent px-1.5 text-[10px] font-semibold text-accent-fg">{t('history.current')}</span>}
                </button>
              </li>
            )
          })}
        </ol>
      </div>
    </div>
  )
}
