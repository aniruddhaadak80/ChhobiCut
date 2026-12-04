import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Copy, Film, Pencil, Search, Trash } from 'lucide-react'
import { openStored } from '../../app/actions'
import { copyName, forgetThumbnail, thumbnailUrl } from '../../app/projects'
import { toast } from '../../app/toast'
import { getPreset } from '../../captions/presets'
import { useT } from '../../i18n'
import { cx } from '../../lib/cx'
import { formatTime } from '../../lib/media'
import {
  deleteProject,
  duplicateStoredProject,
  getThumb,
  listProjects,
  onSaveStatus,
  loadStoredProject,
  renameStoredProject,
  saveMedia,
  saveProject,
  saveThumb,
  type ProjectSummary,
} from '../../state/persist'
import { newId } from '../../state/project'
import { SectionHeading } from './CompareTable'

type Sort = 'recent' | 'name'

/**
 * Saved projects: thumbnails, search, sort, rename, duplicate and delete (with undo).
 * Renders nothing for first-time visitors.
 */
export function Dashboard({ onError }: { onError: (msg: string) => void }) {
  const t = useT()
  const [items, setItems] = useState<ProjectSummary[] | null>(null)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<Sort>('recent')

  const refresh = () =>
    listProjects()
      .then(setItems)
      .catch(() => setItems([]))
  useEffect(() => {
    void refresh()
    // A project closed a moment ago may still be saving: pick up its final state.
    return onSaveStatus((st) => {
      if (st === 'saved') void refresh()
    })
  }, [])

  const shown = useMemo(() => {
    if (!items) return []
    const q = query.trim().toLowerCase()
    const list = q ? items.filter((p) => p.name.toLowerCase().includes(q)) : items
    return sort === 'name' ? [...list].sort((a, b) => a.name.localeCompare(b.name)) : list
  }, [items, query, sort])

  if (items && items.length === 0) return null

  const remove = async (p: ProjectSummary) => {
    const backup = await loadStoredProject(p.id)
    const thumb = await getThumb(p.id)
    await deleteProject(p.id)
    forgetThumbnail(p.id)
    await refresh()
    toast(t('dash.deleted', { name: p.name }), {
      action: backup
        ? {
            label: t('common.undo'),
            run: async () => {
              if (backup.media) await saveMedia(p.id, backup.media)
              if (thumb) await saveThumb(p.id, thumb)
              await saveProject(backup.project)
              await refresh()
            },
          }
        : undefined,
    })
  }

  const duplicate = async (p: ProjectSummary) => {
    const name = copyName(p.name, items?.map((x) => x.name) ?? [], t('dash.copyWord'))
    const id = await duplicateStoredProject(p.id, newId(), name)
    await refresh()
    if (id) toast(t('dash.duplicated', { name }), { kind: 'success' })
  }

  const rename = async (p: ProjectSummary, name: string) => {
    const clean = name.trim()
    if (!clean || clean === p.name) return
    await renameStoredProject(p.id, clean)
    await refresh()
    toast(t('dash.renamed', { name: clean }), { kind: 'success' })
  }

  return (
    <section id="projects" className="relative z-10 mx-auto max-w-7xl scroll-mt-20 px-5 pb-20" aria-labelledby="projects-title" data-testid="dashboard">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeading id="projects-title" title={t('dash.title')} />
        {items && items.length > 0 && (
          <div className="mb-8 flex w-full items-center gap-2 sm:w-auto">
            <label className="relative flex-1 sm:w-64 sm:flex-none">
              <span className="sr-only">{t('dash.search')}</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('dash.search')}
                data-testid="dash-search"
                className="h-10 w-full rounded-full border border-line bg-surface pl-9 pr-3 text-sm outline-none transition-colors placeholder:text-faint focus:border-line-strong"
              />
            </label>
            <label className="sr-only" htmlFor="dash-sort">
              {t('dash.sort')}
            </label>
            <select
              id="dash-sort"
              value={sort}
              onChange={(e) => setSort(e.target.value as Sort)}
              className="h-10 rounded-full border border-line bg-surface px-3 text-sm outline-none focus:border-line-strong"
            >
              <option value="recent">{t('dash.sort.recent')}</option>
              <option value="name">{t('dash.sort.name')}</option>
            </select>
          </div>
        )}
      </div>

      {items === null ? (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-busy="true" aria-label={t('common.loading')}>
          {[0, 1, 2, 3].map((i) => (
            <li key={i} className="overflow-hidden rounded-[var(--radius-panel)] border border-line bg-surface">
              <div className="oc-skeleton aspect-video" />
              <div className="space-y-2 p-3">
                <div className="oc-skeleton h-4 w-2/3 rounded" />
                <div className="oc-skeleton h-3 w-1/2 rounded" />
              </div>
            </li>
          ))}
        </ul>
      ) : shown.length === 0 ? (
        <p className="rounded-[var(--radius-panel)] border border-dashed border-line px-5 py-10 text-center text-sm text-muted" data-testid="dash-empty">
          {t('dash.noMatch', { query })}
        </p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {shown.map((p) => (
            <ProjectCard
              key={p.id}
              p={p}
              onOpen={async () => {
                if (!(await openStored(p.id))) onError(t('hero.recentMissing'))
              }}
              onRename={(name) => void rename(p, name)}
              onDuplicate={() => void duplicate(p)}
              onDelete={() => void remove(p)}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

function ProjectCard({
  p,
  onOpen,
  onRename,
  onDuplicate,
  onDelete,
}: {
  p: ProjectSummary
  onOpen: () => void
  onRename: (name: string) => void
  onDuplicate: () => void
  onDelete: () => void
}) {
  const t = useT()
  const [thumb, setThumb] = useState<string | null | undefined>(undefined)
  const [editing, setEditing] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const style = getPreset(p.styleId)

  useEffect(() => {
    let live = true
    thumbnailUrl(p.id)
      .then((u) => live && setThumb(u))
      .catch(() => live && setThumb(null))
    return () => {
      live = false
    }
  }, [p.id])

  useEffect(() => {
    if (editing) inputRef.current?.select()
  }, [editing])

  const commit = () => {
    const v = inputRef.current?.value ?? ''
    setEditing(false)
    onRename(v)
  }

  return (
    <li className="oc-lift group relative flex flex-col overflow-hidden rounded-[var(--radius-panel)] border border-line bg-surface" data-testid="project-card">
      <div className="relative block aspect-video overflow-hidden bg-raised" aria-hidden>
        {thumb === undefined ? (
          <div className="oc-skeleton size-full" />
        ) : thumb ? (
          <img src={thumb} alt="" className="size-full animate-fade object-cover transition-transform duration-500 group-hover:scale-[1.04]" />
        ) : (
          <div className="grid size-full place-items-center bg-gradient-to-br from-sun/30 via-ember/20 to-rose/30">
            <Film className="size-7 text-fg/70" />
          </div>
        )}
        <span className="absolute bottom-2 right-2 rounded-full bg-black/65 px-2 py-0.5 font-mono text-[10px] text-white">{formatTime(p.duration)}</span>
        <span className="absolute left-2 top-2 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-semibold text-white">{style.name}</span>
      </div>
      <div className="flex items-start gap-1 p-3">
        <div className="min-w-0 flex-1">
          {editing ? (
            <input
              ref={inputRef}
              defaultValue={p.name}
              aria-label={t('dash.rename')}
              data-testid="project-rename-input"
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commit()
                if (e.key === 'Escape') setEditing(false)
              }}
              className="w-full rounded-md bg-raised px-1.5 py-0.5 text-sm font-medium outline-none ring-2 ring-sun"
            />
          ) : (
            <button type="button" onClick={onOpen} className="block w-full truncate text-left text-sm font-medium after:absolute after:inset-x-0 after:top-0 after:aspect-video" data-testid="project-open">
              {p.name}
            </button>
          )}
          <div className="mt-0.5 truncate text-xs text-muted">
            {t('dash.meta', { words: p.words, date: new Date(p.updatedAt).toLocaleDateString() })}
          </div>
        </div>
        <div className={cx('relative z-10 flex shrink-0 items-center transition-opacity [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100')}>
          <CardAction label={`${t('dash.rename')}: ${p.name}`} onClick={() => setEditing(true)} testId="project-rename">
            <Pencil className="size-3.5" />
          </CardAction>
          <CardAction label={`${t('dash.duplicate')}: ${p.name}`} onClick={onDuplicate} testId="project-duplicate">
            <Copy className="size-3.5" />
          </CardAction>
          <CardAction label={`${t('common.delete')}: ${p.name}`} onClick={onDelete} testId="project-delete" danger>
            <Trash className="size-3.5" />
          </CardAction>
        </div>
      </div>
    </li>
  )
}

function CardAction({ label, onClick, children, testId, danger }: { label: string; onClick: () => void; children: ReactNode; testId: string; danger?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      data-testid={testId}
      className={cx('grid size-8 place-items-center rounded-full text-muted transition-colors', danger ? 'hover:bg-cut/10 hover:text-cut' : 'hover:bg-raised hover:text-fg')}
    >
      {children}
    </button>
  )
}

