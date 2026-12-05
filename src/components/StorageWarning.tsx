import { useEffect } from 'react'
import { HardDrive } from 'lucide-react'
import { useT } from '../i18n'
import { toast } from '../app/toast'
import { checkStorageHeadroom, onStorageWarning, useStorageHealth } from '../state/storage-health'
import { cx } from '../lib/cx'

/**
 * Top-bar badge (plus a one-off toast) when the device's project storage is nearly or
 * completely full, so a refused IndexedDB write never silently loses work.
 */
export function StorageWarning() {
  const t = useT()
  const health = useStorageHealth()

  useEffect(() => {
    void checkStorageHeadroom()
    return onStorageWarning((h) => {
      if (h === 'full') toast(t('storage.full'), { kind: 'error', duration: 0 })
      else if (h === 'low') toast(t('storage.low'), { kind: 'info', duration: 9000 })
    })
  }, [t])

  if (health === 'ok') return null
  const full = health === 'full'
  return (
    <span
      role="status"
      data-testid="storage-warning"
      data-health={health}
      title={full ? t('storage.full') : t('storage.low')}
      className={cx(
        'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium',
        full ? 'border-sun bg-sun/15 text-fg' : 'border-line bg-raised text-fg',
      )}
    >
      <HardDrive className="size-3.5 text-sun" aria-hidden="true" />
      <span className="hidden sm:inline">{full ? t('storage.fullShort') : t('storage.lowShort')}</span>
      <span className="sr-only sm:hidden">{full ? t('storage.fullShort') : t('storage.lowShort')}</span>
    </span>
  )
}
