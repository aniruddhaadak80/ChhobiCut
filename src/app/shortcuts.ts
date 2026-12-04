import { useEffect } from 'react'
import { getProject, redo, setUi, uiStore, undo } from '../state/store'
import { isPaletteOpen } from './palette'
import { seekBy, togglePlay, seek } from './player'
import { adjacentWordId, toggleCut } from './word-actions'

const PANELS = ['style', 'brand', 'format', 'cuts', 'ai', 'audio', 'broll', 'vision'] as const

function typingTarget(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}

/** Global editor shortcuts. Ignored while typing in a field. */
export function useEditorShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isPaletteOpen()) return
      const mod = e.metaKey || e.ctrlKey
      const ui = uiStore.get()
      if (mod && e.key.toLowerCase() === 'z') {
        if (typingTarget(e)) return
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
        return
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        redo()
        return
      }
      if (mod && e.key.toLowerCase() === 'e') {
        e.preventDefault()
        setUi({ dialog: 'export' })
        return
      }
      if (mod || e.altKey || typingTarget(e) || ui.dialog) return
      const sel = ui.selectedWordId
      switch (e.key) {
        case ' ':
        case 'k':
        case 'K':
          e.preventDefault()
          togglePlay()
          break
        case 'ArrowLeft':
          e.preventDefault()
          seekBy(e.shiftKey ? -5 : -1)
          break
        case 'ArrowRight':
          e.preventDefault()
          seekBy(e.shiftKey ? 5 : 1)
          break
        case 'j':
        case 'J':
        case 'l':
        case 'L': {
          const id = adjacentWordId(sel, e.key.toLowerCase() === 'j' ? -1 : 1)
          if (id) {
            setUi({ selectedWordId: id })
            const w = getProject()?.words.find((x) => x.id === id)
            if (w) seek(w.start + 0.001)
          }
          break
        }
        case 'Enter':
          if (sel) {
            e.preventDefault()
            setUi({ editingWordId: sel })
          }
          break
        case 'x':
        case 'X':
        case 'Delete':
        case 'Backspace':
          if (sel) {
            e.preventDefault()
            toggleCut(sel)
          }
          break
        case 'Escape':
          setUi({ selectedWordId: null })
          break
        case '?':
          setUi({ dialog: 'shortcuts' })
          break
        case '1':
        case '2':
        case '3':
        case '4':
        case '5':
        case '6':
        case '7':
        case '8':
          setUi({ panel: PANELS[Number(e.key) - 1] })
          break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
