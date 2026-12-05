import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ErrorBoundary } from './ErrorBoundary'

function Bomb({ explode }: { explode: boolean }) {
  if (explode) throw new Error('kaboom')
  return <p>all good</p>
}

describe('ErrorBoundary', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('shows a friendly panel card and recovers on retry', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    function Harness() {
      const [boom, setBoom] = useState(true)
      return (
        <>
          <button onClick={() => setBoom(false)}>fix</button>
          <ErrorBoundary name="Timeline">
            <Bomb explode={boom} />
          </ErrorBoundary>
        </>
      )
    }
    render(<Harness />)
    const card = screen.getByTestId('panel-error')
    expect(card.getAttribute('role')).toBe('alert')
    expect(card.textContent).toContain('Timeline hit a problem')
    expect(card.textContent).toContain('kaboom')
    fireEvent.click(screen.getByText('fix'))
    fireEvent.click(screen.getByTestId('error-retry'))
    expect(screen.getByText('all good')).toBeTruthy()
  })

  it('clears the error when a reset key changes', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { rerender } = render(
      <ErrorBoundary resetKeys={['a']}>
        <Bomb explode />
      </ErrorBoundary>,
    )
    expect(screen.getByTestId('panel-error')).toBeTruthy()
    rerender(
      <ErrorBoundary resetKeys={['b']}>
        <Bomb explode={false} />
      </ErrorBoundary>,
    )
    expect(screen.getByText('all good')).toBeTruthy()
  })

  it('app scope fills the screen with a reload action', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(
      <ErrorBoundary scope="app">
        <Bomb explode />
      </ErrorBoundary>,
    )
    expect(screen.getByTestId('app-error').textContent).toContain('ChhobiCut hit a problem')
    expect(screen.getByTestId('error-reload')).toBeTruthy()
    expect(screen.queryByTestId('error-retry')).toBeNull()
  })
})
