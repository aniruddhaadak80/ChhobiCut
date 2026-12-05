import { useId, useRef, useState } from 'react'
import { BookOpen, Clapperboard, FileUp } from 'lucide-react'
import { useT } from '../../i18n'
import { downloadBlob, safeFileName } from '../../lib/media'
import { getProject, updateProject, useProject } from '../../state/store'
import { toast } from '../../app/toast'
import { Button, SectionLabel } from '../../components/ui'
import { formatChapters, type ChapterFormat } from '../chapters'
import { TIMELINE_FORMATS, TIMELINE_INFO, MAX_IMPORT_BYTES, type TimelineFormat } from '../index'
import { applyImportPlan, exportProjectTimeline, planProjectImport, projectChapters } from '../project'
import { projectManifest } from '../../trust/project-manifest'

const FPS_OPTIONS = ['23.976', '24', '25', '29.97', '30', '50', '59.94', '60'] as const
const CHAPTER_BUTTONS: { format: ChapterFormat; label: string }[] = [
  { format: 'youtube', label: 'YouTube' },
  { format: 'vtt', label: 'VTT' },
  { format: 'ffmetadata', label: 'FFmeta' },
]

/** Export dialog side column: NLE timelines, chapters and OTIO / EDL import. */
export function InteropSection({ fps: exportFps }: { fps: number }) {
  const t = useT()
  const id = useId()
  const hasMedia = useProject((p) => !!p.media)
  const hasWords = useProject((p) => p.words.length > 0)
  const [fps, setFps] = useState<string>(String(exportFps))
  const fileInput = useRef<HTMLInputElement>(null)

  const timeline = (format: TimelineFormat) => {
    const p = getProject()
    if (!p?.media) return
    const metadata = format === 'otio' ? { provenance: projectManifest(p, { title: `${p.name}.otio`, format: 'application/json' }) } : undefined
    const { text, mime, extension } = exportProjectTimeline(p, format, { fps: Number(fps), metadata })
    downloadBlob(new Blob([text], { type: mime }), `${safeFileName(p.name)}.${extension}`)
  }

  const chapters = (format: ChapterFormat) => {
    const p = getProject()
    if (!p) return
    const list = projectChapters(p)
    const { text, mime, extension } = formatChapters(list, format, p.name)
    downloadBlob(new Blob([text], { type: mime }), `${safeFileName(p.name)}.${extension}`)
  }

  const onImport = async (file: File | undefined) => {
    if (!file) return
    const p = getProject()
    if (!p) return
    try {
      if (file.size > MAX_IMPORT_BYTES) throw new Error(t('interop.import.tooBig'))
      const plan = planProjectImport(p, file.name, await file.text(), Number(fps))
      updateProject((pp) => applyImportPlan(pp, plan))
      toast(t('interop.import.done', { count: plan.used, name: file.name }), { kind: 'success' })
      if (plan.warnings.length) toast(t('interop.import.warn', { count: plan.warnings.length, first: plan.warnings[0] }))
    } catch (e) {
      toast(t('interop.import.error', { message: (e as Error).message }), { kind: 'error' })
    }
  }

  return (
    <div className="space-y-4" data-testid="interop-section">
      <div>
        <SectionLabel>
          <Clapperboard className="mr-1 inline size-3.5" aria-hidden /> {t('interop.title')}
        </SectionLabel>
        <p className="mb-2 text-[11px] leading-snug text-muted">{t('interop.hint')}</p>
        <label htmlFor={`${id}-fps`} className="mb-1 block text-[12px] text-muted">
          {t('interop.fps')}
        </label>
        <select
          id={`${id}-fps`}
          value={fps}
          onChange={(e) => setFps(e.target.value)}
          data-testid="interop-fps"
          className="mb-2 h-8 w-full rounded-lg border border-line bg-surface px-2 text-sm focus-visible:outline-2 focus-visible:outline-sun"
        >
          {FPS_OPTIONS.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
        <div className="grid grid-cols-2 gap-2">
          {TIMELINE_FORMATS.map((f) => (
            <Button key={f} size="sm" onClick={() => timeline(f)} disabled={!hasMedia} data-testid={`export-${f}`} title={TIMELINE_INFO[f].apps}>
              {TIMELINE_INFO[f].label.replace(' (CMX3600)', '')}
            </Button>
          ))}
        </div>
      </div>
      <div>
        <SectionLabel>
          <BookOpen className="mr-1 inline size-3.5" aria-hidden /> {t('interop.chapters')}
        </SectionLabel>
        <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-2">
          {CHAPTER_BUTTONS.map((c) => (
            <Button key={c.format} size="sm" onClick={() => chapters(c.format)} disabled={!hasWords} data-testid={`export-chapters-${c.format}`}>
              {c.label}
            </Button>
          ))}
        </div>
      </div>
      <div>
        <input
          ref={fileInput}
          type="file"
          accept=".otio,.edl,.fcpxml,.xml,application/json,application/xml,text/xml,text/plain"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          data-testid="interop-import-input"
          onChange={(e) => {
            void onImport(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        <Button size="sm" variant="ghost" className="w-full" onClick={() => fileInput.current?.click()} disabled={!hasMedia} data-testid="interop-import">
          <FileUp className="size-3.5" aria-hidden /> {t('interop.import')}
        </Button>
      </div>
    </div>
  )
}
