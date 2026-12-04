import { useMemo } from 'react'
import { getPreset } from '../captions/presets'
import { useProject } from '../state/store'
import { buildEditedPages } from '../textedit/pages'
import { captionWords, keptDuration, keptRanges, removedRanges } from '../timeline/edit'
import { censoredIds, censorOf, maskCaptionWords } from '../censor'

/** Memoised edit derived from the open project (removed/kept ranges, caption pages). */
export function useEdit() {
  const words = useProject((p) => p.words)
  const autoCuts = useProject((p) => p.autoCuts)
  const styleId = useProject((p) => p.styleId)
  const language = useProject((p) => p.language)
  const duration = useProject((p) => p.media?.duration ?? 0)
  const censor = useProject((p) => p.censor)
  return useMemo(() => {
    const removed = removedRanges(words, autoCuts)
    const kept = keptRanges(removed, duration)
    const style = getPreset(styleId)
    const cs = censorOf({ censor })
    const censored = censoredIds(words, cs)
    const pages = buildEditedPages(maskCaptionWords(captionWords(words, removed), censored, cs.mode), style, language ?? undefined)
    return { removed, kept, style, pages, duration, editedDuration: keptDuration(kept), censored, censorMode: cs.mode }
  }, [words, autoCuts, styleId, language, duration, censor])
}
