import { useEffect, useRef, useState, type ReactNode } from 'react'
import '../captions/fonts'
import '@fontsource-variable/geist-mono'
import { CommandPalette } from '../components/CommandPalette'
import { Editor } from '../components/Editor'
import { Landing } from '../components/Landing'
import { PwaToast } from '../components/PwaToast'
import { Toaster } from '../components/Toaster'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { RestoreBanner } from '../components/RestoreBanner'
import { startSessionTracking } from '../resilience/session'
import { startAutosave } from '../state/persist'
import { useHasProject } from '../state/store'

/** `page` replaces the landing on the guide pages; opening a video shows the editor either way. */
export function App({ page }: { page?: ReactNode } = {}) {
  const hasProject = useHasProject()
  useEffect(() => startAutosave(), [])
  useEffect(() => startSessionTracking(), [])
  // Each view starts at the top (opening a project from far down the landing page).
  const first = useRef(true)
  const [switched, setSwitched] = useState(false)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    setSwitched(true)
    window.scrollTo(0, 0)
  }, [hasProject])
  return (
    <>
      {/* Cross-fade between landing and editor, but never delay the first paint. */}
      <div key={hasProject ? 'editor' : 'landing'} className={switched ? 'animate-fade' : undefined}>
        <ErrorBoundary scope="app">{hasProject ? <Editor /> : (page ?? <Landing />)}</ErrorBoundary>
      </div>
      {!hasProject && <RestoreBanner />}
      <CommandPalette />
      <Toaster />
      <PwaToast />
    </>
  )
}
