import { useState } from 'react'
import { Download } from 'lucide-react'
import { DEFAULT_EXPORT } from '../../export'
import { useT } from '../../i18n'
import { downloadBlob } from '../../lib/media'
import { getMedia } from '../../state/media'
import { getProject } from '../../state/store'
import { Button } from '../../components/ui'
import { exportClips } from '../batch'
import type { Clip } from '../clips'
import type { RunFn } from './types'

/** Export the top N clips as separate MP4s in one go (each downloads as soon as it is ready). */
export function BatchExport({ clips, busy, run, onNote }: { clips: Clip[]; busy: boolean; run: RunFn; onNote: (s: string) => void }) {
  const t = useT()
  const [n, setN] = useState(Math.min(3, clips.length))
  const [resolution, setResolution] = useState<720 | 1080>(1080)
  const count = Math.min(n, clips.length)
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line p-3" data-testid="ai-batch">
      <label className="flex items-center gap-2 text-xs text-muted">
        {t('ai.batch.top')}
        <select
          value={count}
          onChange={(e) => setN(Number(e.target.value))}
          className="rounded-lg border border-line bg-raised px-2 py-1 text-sm text-fg"
          data-testid="ai-batch-count"
          aria-label={t('ai.batch.count')}
        >
          {clips.map((_, i) => (
            <option key={i} value={i + 1}>
              {i + 1}
            </option>
          ))}
        </select>
      </label>
      <select
        value={resolution}
        onChange={(e) => setResolution(Number(e.target.value) as 720 | 1080)}
        className="rounded-lg border border-line bg-raised px-2 py-1 text-sm text-fg"
        data-testid="ai-batch-resolution"
        aria-label={t('ai.batch.resolution')}
      >
        <option value={1080}>1080p</option>
        <option value={720}>720p</option>
      </select>
      <Button
        size="sm"
        variant="primary"
        disabled={busy || !count}
        data-testid="ai-batch-export"
        onClick={async () => {
          const p = getProject()
          const media = getMedia()
          if (!p || !media) return
          // Highest score first, whatever order the list is in.
          const picked = [...clips].sort((a, b) => b.score - a.score).slice(0, count)
          const done = await run('batch', (_l, signal, onProgress) =>
            exportClips(
              p,
              media.blob,
              picked,
              { ...DEFAULT_EXPORT, resolution },
              (bp) => onProgress({ stage: 'export', progress: bp.progress, detail: `${bp.index + 1}/${bp.total}` }),
              (item) => downloadBlob(item.result.blob, item.fileName),
              signal,
            ),
          )
          if (done) onNote(t('ai.batch.done', { n: done.length }))
        }}
      >
        <Download className="size-3.5" /> {t('ai.batch.run', { n: count })}
      </Button>
      <p className="w-full text-[11px] text-muted">{t('ai.batch.hint')}</p>
    </div>
  )
}
