import { useCallback, useEffect, useRef } from 'react'
import { toast } from '../app/toast'
import { getLocale, useT } from '../i18n'
import { uiStore } from '../state/store'
import { VOICE_EXAMPLES } from './commands'
import { runVoiceCommand } from './execute'
import { startListening, stopListening } from './ptt'

function typing(el: EventTarget | null): boolean {
  const e = el as HTMLElement | null
  return !!e && (e.tagName === 'INPUT' || e.tagName === 'TEXTAREA' || e.tagName === 'SELECT' || e.isContentEditable)
}

/** Shared start → recognise → run → toast flow (button and the hold-V shortcut). */
export function useVoiceFlow() {
  const t = useT()
  return useCallback(() => {
    void startListening((r) => {
      if ('error' in r) {
        const denied = r.error.name === 'NotAllowedError' || r.error.name === 'SecurityError'
        toast(r.error.message === 'unsupported' ? t('voice.unsupported') : denied ? t('voice.denied') : t('voice.error', { message: r.error.message }), { kind: 'error' })
        return
      }
      if (!r.parsed) {
        toast(r.text ? t('voice.unknown', { text: r.text, example: VOICE_EXAMPLES[getLocale()][0] }) : t('voice.silent'))
        return
      }
      const res = runVoiceCommand(r.parsed.command)
      toast(`“${r.text}” → ${t(res.key, res.vars)}`, { kind: res.ok ? 'success' : 'info' })
    })
  }, [t])
}

/** Hold V anywhere in the editor (not while typing) to talk. */
export function useVoiceShortcut(): void {
  const begin = useVoiceFlow()
  const held = useRef(false)
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.repeat || held.current || e.key.toLowerCase() !== 'v' || e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || uiStore.get().dialog) return
      held.current = true
      e.preventDefault()
      begin()
    }
    const up = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'v' || !held.current) return
      held.current = false
      stopListening()
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [begin])
}
