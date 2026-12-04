import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { createProject } from '../state/project'
import { getProject, loadProject, undo } from '../state/store'
import type { EditorWord } from '../timeline/edit'
import { TextEditPanel } from './TextEditPanel'

function load(text: string, patch: (w: EditorWord, i: number) => Partial<EditorWord> = () => ({})) {
  const p = createProject({ name: 'clip.mp4', type: 'video/mp4', size: 1, width: 1080, height: 1920, duration: 10 })
  p.words = text.split(' ').map((tx, i) => ({ id: `w${i}`, text: tx, start: i * 0.4, end: i * 0.4 + 0.3, ...patch({ id: `w${i}`, text: tx, start: 0, end: 0 }, i) }))
  loadProject(p)
}
const word = (text: string) => document.querySelector<HTMLElement>(`[data-te-word="${text}"]`)!
const body = () => screen.getByTestId('te-body')

afterEach(() => {
  cleanup()
  loadProject(null)
})

describe('TextEditPanel', () => {
  it('cuts a drag-free Shift+arrow selection with Delete, restores it, and undoes', () => {
    load('we really really want this')
    render(<TextEditPanel />)
    fireEvent.pointerDown(word('want'), { button: 0 })
    fireEvent.keyDown(body(), { key: 'ArrowLeft', shiftKey: true })
    expect(screen.getByTestId('te-selection')).toHaveTextContent('2')
    fireEvent.keyDown(body(), { key: 'Delete' })
    expect(getProject()!.words.filter((w) => w.cut).map((w) => w.text)).toEqual(['really', 'want'])
    expect(word('want')).toHaveAttribute('data-state', 'cut')
    // Delete on an all-cut selection restores it.
    fireEvent.keyDown(body(), { key: 'Delete' })
    expect(getProject()!.words.some((w) => w.cut)).toBe(false)
    act(() => undo())
    expect(getProject()!.words.filter((w) => w.cut)).toHaveLength(2)
  })

  it('removes fillers and repeats in one click each', () => {
    load('um I I think so', (_w, i) => (i === 0 ? { isFiller: true } : {}))
    render(<TextEditPanel />)
    fireEvent.click(screen.getByTestId('te-fillers'))
    expect(getProject()!.words[0].cut).toBe(true)
    fireEvent.click(screen.getByTestId('te-repeats'))
    expect(getProject()!.words.filter((w) => w.cut).map((w) => w.id)).toEqual(['w0', 'w1'])
  })

  it('finds and replaces across the transcript', () => {
    load('colour me colours')
    render(<TextEditPanel />)
    fireEvent.change(screen.getByTestId('te-search'), { target: { value: 'colour' } })
    expect(screen.getByTestId('te-match-count')).toHaveTextContent('1/2')
    fireEvent.click(screen.getByTestId('te-toggle-replace'))
    fireEvent.change(screen.getByTestId('te-replace'), { target: { value: 'color' } })
    fireEvent.click(screen.getByTestId('te-replace-all'))
    expect(getProject()!.words.map((w) => w.text)).toEqual(['color', 'me', 'colors'])
  })

  it('splits a caption with Enter and nudges timing with Alt+arrows', () => {
    load('one two three')
    render(<TextEditPanel />)
    fireEvent.pointerDown(word('two'), { button: 0 })
    fireEvent.keyDown(body(), { key: 'Enter' })
    expect(getProject()!.words[1].brk).toBe('split')
    fireEvent.keyDown(body(), { key: 'ArrowRight', altKey: true })
    expect(getProject()!.words[1].start).toBeCloseTo(0.41, 3)
    fireEvent.keyDown(body(), { key: 'ArrowLeft', altKey: true, shiftKey: true })
    expect(getProject()!.words[1].end).toBeCloseTo(0.69, 3)
  })

  it('shows and renames speakers', () => {
    load('hi there hello', (_w, i) => ({ speaker: i < 2 ? 'Speaker 1' : 'Speaker 2' }))
    render(<TextEditPanel />)
    const labels = screen.getAllByTestId('te-speaker')
    expect(labels.map((l) => l.textContent)).toEqual(['Speaker 1', 'Speaker 2'])
    fireEvent.click(labels[0])
    const input = screen.getByDisplayValue('Speaker 1')
    fireEvent.change(input, { target: { value: 'Host' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.blur(input)
    expect(getProject()!.words.filter((w) => w.speaker === 'Host')).toHaveLength(2)
  })
})
