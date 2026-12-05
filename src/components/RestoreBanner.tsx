import { useEffect, useState } from 'react'
import { History, X } from 'lucide-react'
import { openStored } from '../app/actions'
import { toast } from '../app/toast'
import { useT } from '../i18n'
import { loadStoredProject } from '../state/persist'
import { dismissCrashedSession, getCrashedSession, type SessionMarker } from '../resilience/session'
import { Button } from './ui'

/** Offers back the project that was open when the last session crashed or was killed. */
export function RestoreBanner() {
  const t = useT()
  const [session, setSession] = useState<SessionMarker | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const s = getCrashedSession()
    if (!s) return
    let live = true
    loadStoredProject(s.id)
      .then((stored) => {
        if (!live) return
        if (stored?.media) setSession({ ...s, name: stored.project.name || s.name })
        else dismissCrashedSession()
      })
      .catch(() => dismissCrashedSession())
    return () => {
      live = false
    }
  }, [])

  if (!session) return null
  const dismiss = () => {
    dismissCrashedSession()
    setSession(null)
  }
  const restore = async () => {
    setBusy(true)
    const ok = await openStored(session.id).catch(() => false)
    dismissCrashedSession()
    if (!ok) {
      setBusy(false)
      setSession(null)
      toast(t('restore.failed'), { kind: 'error' })
    } else toast(t('restore.done'), { kind: 'success' })
  }
  return (
    <div
      role="region"
      aria-label={t('restore.label')}
      data-testid="restore-banner"
      className="fixed inset-x-3 bottom-3 z-50 mx-auto flex max-w-xl flex-wrap items-center gap-3 rounded-2xl border border-line bg-raised p-4 text-fg shadow-xl sm:bottom-6"
    >
      <History className="size-5 shrink-0 text-sun" aria-hidden="true" />
      <p className="min-w-0 flex-1 text-sm">
        <strong className="block">{t('restore.title')}</strong>
        <span className="text-muted">{t('restore.body', { name: session.name || t('restore.untitled') })}</span>
      </p>
      <div className="flex gap-2">
        <Button size="sm" variant="primary" onClick={restore} disabled={busy} data-testid="restore-open">
          {t('restore.open')}
        </Button>
        <Button size="sm" onClick={dismiss} aria-label={t('restore.dismiss')} data-testid="restore-dismiss">
          <X className="size-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  )
}
