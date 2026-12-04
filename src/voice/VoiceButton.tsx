import { useRef } from 'react'
import { Loader2, Mic, MicOff } from 'lucide-react'
import { useT } from '../i18n'
import { cx } from '../lib/cx'
import { getVoiceState, stopListening, useVoiceState, voiceSupported } from './ptt'
import { useVoiceFlow } from './useVoiceShortcut'

/**
 * Push-to-talk button: hold to speak (mouse / touch), or press once to start and again to stop
 * (keyboard, screen readers).
 */
export function VoiceButton({ className }: { className?: string }) {
  const t = useT()
  const begin = useVoiceFlow()
  const { status, progress } = useVoiceState()
  const pressAt = useRef(0)
  const listening = status === 'listening'
  const busy = status === 'loading' || status === 'thinking'
  const supported = voiceSupported()
  const label = listening ? t('voice.listening') : busy ? (status === 'loading' ? t('voice.loading', { pct: Math.round(progress * 100) }) : t('voice.thinking')) : t('voice.hold')
  return (
    <button
      type="button"
      data-testid="voice-button"
      data-status={status}
      aria-label={label}
      title={`${label} (V)`}
      aria-pressed={listening}
      aria-keyshortcuts="V"
      disabled={!supported || busy}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        if (getVoiceState().status === 'listening') {
          // Second tap of tap-to-talk.
          pressAt.current = 0
          stopListening()
          return
        }
        pressAt.current = performance.now()
        begin()
      }}
      onPointerUp={() => {
        // A long press is push-to-talk; a quick tap keeps listening until the next tap.
        if (pressAt.current && performance.now() - pressAt.current > 350) stopListening()
        pressAt.current = 0
      }}
      onPointerCancel={() => {
        pressAt.current = 0
        stopListening()
      }}
      onClick={(e) => {
        // Keyboard / assistive activation (no pointer): toggle.
        if (e.detail !== 0) return
        if (getVoiceState().status === 'listening') stopListening()
        else begin()
      }}
      className={cx(
        'relative inline-flex size-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-raised hover:text-fg focus-visible:outline-2 focus-visible:outline-sun disabled:opacity-40',
        listening && 'bg-cut/15 text-cut',
        className,
      )}
    >
      {!supported ? <MicOff className="size-4" aria-hidden /> : busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Mic className="size-4" aria-hidden />}
      {listening && <span className="absolute inset-0 animate-ping rounded-full border border-cut/50" aria-hidden />}
      <span className="sr-only" aria-live="polite">
        {listening ? t('voice.listening') : ''}
      </span>
    </button>
  )
}
