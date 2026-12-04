import { act, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Logo, Wordmark } from '../Logo'
import { Pillars } from './Pillars'

const settle = () => act(() => new Promise((r) => setTimeout(r, 0)))

describe('brand', () => {
  it('gives every Logo instance its own gradient and clip ids', async () => {
    const { container, unmount } = render(
      <>
        <Logo size={32} />
        <Logo size={28} />
      </>,
    )
    const ids = [...container.querySelectorAll('[id]')].map((n) => n.id)
    expect(ids.length).toBe(6)
    expect(new Set(ids).size).toBe(ids.length)
    // Every url(#…) reference points at an id inside the same <svg>.
    for (const svg of container.querySelectorAll('svg')) {
      const own = new Set([...svg.querySelectorAll('[id]')].map((n) => n.id))
      const refs = [...svg.innerHTML.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1])
      expect(refs.length).toBeGreaterThan(0)
      for (const r of refs) expect(own.has(r), r).toBe(true)
      expect(svg.getAttribute('aria-hidden')).toBe('true')
    }
    unmount()
    await settle()
  })

  it('spells the wordmark ChhobiCut', async () => {
    const { container, unmount } = render(<Wordmark />)
    expect(container.textContent).toBe('ChhobiCut')
    unmount()
    await settle()
  })

  it('lists the five promises with an honest status each', async () => {
    const { unmount } = render(<Pillars />)
    const list = screen.getByTestId('pillars')
    const items = within(list).getAllByRole('listitem')
    expect(items).toHaveLength(5)
    expect(items.map((li) => li.dataset.status)).toEqual(['live', 'live', 'live', 'partial', 'soon'])
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Five promises')
    expect(within(list).getByText('Agent-native')).toBeInTheDocument()
    expect(within(list).getAllByText('Available now')).toHaveLength(3)
    // The motion card counts the real style presets instead of a hard-coded number.
    expect(within(list).getByText(/\d+ kinetic caption styles/)).toBeInTheDocument()
    unmount()
    await settle()
  })
})
