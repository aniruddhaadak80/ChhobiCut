import type { MessageKey } from '../i18n'

/**
 * Map a raw error from decoding, the model download, transcription or export to an
 * actionable message key. Returns null when no friendlier wording applies, in which case
 * callers show the raw message inside `error.generic`.
 */
export function friendlyErrorKey(err: unknown): MessageKey | null {
  const e = err as { name?: string; message?: string } | null
  const name = e?.name ?? ''
  const msg = (e?.message ?? String(err ?? '')).toLowerCase()
  if (
    name === 'QuotaExceededError' ||
    /out of memory|oom|allocation failed|array buffer allocation|memory access out of bounds|cannot allocate|rangeerror: (invalid typed array length|array buffer)/.test(msg) ||
    (name === 'RangeError' && /buffer|memory|length/.test(msg))
  )
    return 'error.memory'
  if (/no audio/.test(msg)) return 'error.noAudio'
  if (/could not be read as video|decod|unsupported (codec|config)|codec/.test(msg)) return 'error.codec'
  if (name === 'TypeError' && /fetch|network|load failed/.test(msg)) return 'error.network'
  if (/failed to fetch|networkerror|network error|load failed|err_internet|err_connection|could not locate file|status (4|5)\d\d/.test(msg)) return 'error.network'
  return null
}

/** Accepts anything a browser reports as video, plus common extensions with missing MIME. */
export function isLikelyVideo(file: { name: string; type: string }): boolean {
  return file.type.startsWith('video/') || /\.(mp4|mov|webm|mkv|m4v)$/i.test(file.name)
}

/** Above this the in-memory decode for waveform and Whisper starts to strain most devices. */
export const LARGE_FILE_BYTES = 1.5 * 1024 ** 3
