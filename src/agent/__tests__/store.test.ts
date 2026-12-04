import { beforeEach, describe, expect, it } from 'vitest'
import { getProject, loadProject, projectStore, undo } from '../../state/store'
import { agentStore, keepAll, keepProposal, rejectProposal, revertProposal, sendMessage, setAgent, syncAgentProject } from '../store'
import { DEFAULT_SETTINGS } from '../settings'
import { editedDuration } from '../tools'
import type { FetchLike } from '../providers/types'
import { fixtureProject } from './fixture'

/** No local servers, no keys, no browser model: the zero-key path. */
const offline: FetchLike = async () => {
  throw new TypeError('Failed to fetch')
}

beforeEach(() => {
  loadProject(fixtureProject())
  setAgent({ messages: [], proposals: [], statuses: [], busy: false, settings: { ...DEFAULT_SETTINGS } })
})

describe('chat → proposal → apply', () => {
  it('queues proposals without touching the project', async () => {
    const before = JSON.stringify(getProject())
    await sendMessage('cut the silences and make it a vertical short', { fetchImpl: offline })
    const s = agentStore.get()
    expect(s.messages.map((m) => m.who)).toEqual(['user', 'agent'])
    expect(s.messages[1]).toMatchObject({ kind: 'planned', count: 2, rulesOnly: true })
    expect(s.proposals.map((p) => [p.tool, p.status])).toEqual([
      ['cut_silences', 'pending'],
      ['reframe', 'pending'],
    ])
    const cut = s.proposals[0]
    expect(cut.changes.map((c) => c.key)).toEqual(expect.arrayContaining(['length', 'cuts']))
    expect(cut.after!.length).toBeLessThan(cut.before!.length)
    expect(JSON.stringify(getProject())).toBe(before)
  })

  it('keep applies one undoable step; reject changes nothing; revert restores', async () => {
    await sendMessage('cut the silences and make it vertical', { fetchImpl: offline })
    const [cut, frame] = agentStore.get().proposals
    const full = editedDuration(getProject()!)

    expect(keepProposal(cut.id)).toBe(true)
    expect(editedDuration(getProject()!)).toBeLessThan(full - 5)
    expect(projectStore.get().past).toHaveLength(1)

    rejectProposal(frame.id)
    expect(getProject()!.reframe.aspect).toBe('original')
    expect(agentStore.get().proposals.map((p) => p.status)).toEqual(['kept', 'rejected'])

    expect(revertProposal(cut.id)).toBe(true)
    expect(editedDuration(getProject()!)).toBeCloseTo(full, 3)
    expect(agentStore.get().proposals[0].status).toBe('reverted')

    // The revert is itself undoable: undo brings the kept edit back.
    undo()
    expect(editedDuration(getProject()!)).toBeLessThan(full - 5)
  })

  it('keep all applies in plan order on the live project', async () => {
    await sendMessage('remove fillers, cut silences, trim to 20 seconds, neon captions', { fetchImpl: offline })
    expect(agentStore.get().proposals.map((p) => p.tool)).toEqual(['cut_silences', 'remove_fillers', 'trim_to_length', 'set_caption_style'])
    expect(keepAll()).toBe(4)
    const p = getProject()!
    expect(editedDuration(p)).toBeLessThanOrEqual(21)
    expect(p.cutSettings).toMatchObject({ silences: true, fillers: true })
    expect(p.styleId).toBe('neon')
  })

  it('answers when nothing maps to an edit or no project is open', async () => {
    await sendMessage('tell me a joke', { fetchImpl: offline })
    expect(agentStore.get().messages.at(-1)).toMatchObject({ who: 'agent', kind: 'nothing' })
    expect(agentStore.get().proposals).toHaveLength(0)
    loadProject(null)
    await sendMessage('cut silences', { fetchImpl: offline })
    expect(agentStore.get().messages.at(-1)).toMatchObject({ kind: 'no-project' })
  })

  it('drops the queue when another project opens', async () => {
    await sendMessage('add emoji', { fetchImpl: offline })
    expect(agentStore.get().proposals).toHaveLength(1)
    syncAgentProject('another')
    expect(agentStore.get().proposals).toHaveLength(0)
  })
})
