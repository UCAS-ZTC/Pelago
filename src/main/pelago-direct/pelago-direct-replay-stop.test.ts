import { describe, expect, it } from 'vitest'
import { agentJournalItemKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import {
  STOP_NOTE_CANCELLATION_REQUESTED,
  structuredAgentSessionStopNoteIdentity
} from '../../shared/agent-session/view/structured-agent-session-stop-note-identity'
import { replayJournalToIrMessagesWithMeta } from './pelago-direct-journal-replay'

const said = (role: 'user' | 'assistant', text: string) => ({
  kind: 'message' as const,
  role,
  state: 'completed' as const,
  blocks: [{ type: 'text' as const, text }]
})

async function replay(rows: [itemId: string, body: unknown][]): Promise<string[]> {
  const reads = {
    contextFloor: async () => null,
    visitItems: async (
      _filter: unknown,
      visit: (id: string, sequence: number, body: unknown, by: undefined, item: unknown) => void
    ) =>
      rows.forEach(([itemId, body], index) =>
        visit(itemId, index + 1, body, undefined, { itemId, body, sequence: index + 1 })
      )
  }
  const { messages } = await replayJournalToIrMessagesWithMeta(reads as never)
  return messages.map(
    ({ role, parts }) =>
      `${role}: ${parts.map((part) => (part.kind === 'text' ? part.text : part.kind)).join(' | ')}`
  )
}

const stop = agentJournalItemKey(structuredAgentSessionStopNoteIdentity('turn-1'))

describe('a turn the user stopped', () => {
  it('is over for the model too, so the next message does not finish it', async () => {
    const [first, next] = await replay([
      ['u1', said('user', 'Make an Excel table')],
      ['a1', said('assistant', 'I write a script')],
      [stop, { kind: 'status', text: STOP_NOTE_CANCELLATION_REQUESTED }],
      ['u2', said('user', 'Remind me every day at 9')]
    ]).then((lines) => [lines[0], lines.at(-1)])
    expect(first).toBe('user: Make an Excel table')
    expect(next).toMatch(/^user: \[Pelago: the user stopped you here\..*\] \| Remind me every day at 9$/)
  })

  it('is told by the host only: neither other notes nor the same words elsewhere count', async () => {
    const lines = await replay([
      ['u1', said('user', 'Hello')],
      ['s1', { kind: 'status', text: STOP_NOTE_CANCELLATION_REQUESTED }],
      [stop, { kind: 'status', text: 'Something else' }],
      ['u2', said('user', 'Go on')]
    ])
    expect(lines).toEqual(['user: Hello | Go on'])
  })
})
