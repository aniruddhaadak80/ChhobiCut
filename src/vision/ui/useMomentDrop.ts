import { useState, type DragEvent } from 'react'
import { insertMoment, MOMENT_MIME, parseMomentDrop } from '../actions'

/** Drag-and-drop handlers that turn a dropped search result into a B-roll clip at the drop time. */
export function useMomentDrop(timeAt: (clientX: number, el: HTMLElement) => number) {
  const [over, setOver] = useState(false)
  const accepts = (e: DragEvent) => Array.from(e.dataTransfer.types).includes(MOMENT_MIME)
  return {
    over,
    handlers: {
      onDragOver: (e: DragEvent<HTMLDivElement>) => {
        if (!accepts(e)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        if (!over) setOver(true)
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: DragEvent<HTMLDivElement>) => {
        setOver(false)
        if (!accepts(e)) return
        e.preventDefault()
        const drop = parseMomentDrop(e.dataTransfer.getData(MOMENT_MIME))
        if (drop) insertMoment(drop, timeAt(e.clientX, e.currentTarget))
      },
    },
  }
}
