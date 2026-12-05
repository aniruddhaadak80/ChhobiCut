import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createProject } from '../state/project'
import { loadProject } from '../state/store'
import { __resetSessionForTests, dismissCrashedSession, getCrashedSession, parseMarker, readMarker, startSessionTracking } from './session'

describe('crash-restore session marker', () => {
  beforeEach(() => {
    localStorage.clear()
    loadProject(null)
    __resetSessionForTests()
  })
  afterEach(() => loadProject(null))

  it('rejects malformed or hostile markers', () => {
    expect(parseMarker(null)).toBeNull()
    expect(parseMarker('not json')).toBeNull()
    expect(parseMarker(JSON.stringify({ id: '../../etc', at: 1 }))).toBeNull()
    expect(parseMarker(JSON.stringify({ id: 'abc', at: 'x' }))).toBeNull()
    expect(parseMarker('x'.repeat(5000))).toBeNull()
    expect(parseMarker(JSON.stringify({ id: 'abc-1', name: 7, at: 5 }))).toEqual({ id: 'abc-1', name: '', at: 5 })
  })

  it('writes a marker while a project is open and clears it on a clean close', () => {
    const stop = startSessionTracking()
    const p = createProject(null)
    loadProject(p)
    expect(readMarker()?.id).toBe(p.id)
    loadProject(null)
    expect(readMarker()).toBeNull()
    stop()
  })

  it('a clean page exit clears the marker; a crash leaves it for next start', () => {
    const stop = startSessionTracking()
    const p = createProject(null)
    loadProject(p)
    window.dispatchEvent(new Event('pagehide'))
    expect(readMarker()).toBeNull()
    stop()
    loadProject(null)
    // Simulate a crash: the marker survives because no pagehide ran.
    localStorage.setItem('cc:session', JSON.stringify({ id: p.id, name: 'Talk', at: Date.now() }))
    __resetSessionForTests()
    expect(getCrashedSession()?.name).toBe('Talk')
    const stop2 = startSessionTracking()
    // Booting without a project must not wipe the evidence before the user decides.
    expect(readMarker()?.id).toBe(p.id)
    dismissCrashedSession()
    expect(getCrashedSession()).toBeNull()
    expect(readMarker()).toBeNull()
    stop2()
  })
})
