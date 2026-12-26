import { describe, expect, it } from 'vitest'
import { agentJournalItemKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../shared/agent-session/journal/agent-session-journal-types'
import {
  readAgentSessionHistory,
  readAgentSessionHydrationPage
} from '../agent-session-wire/publication/history/agent-session-history-page'
import {
  body,
  fixture,
  item
} from '../agent-session-wire/publication/history/testing/agent-session-history-contract.test-fixture'

describe('P1-21: journal-domain-history-page authoritative tombstone publication', () => {
  it('publishes tombstoned item IDs in tail and hydrate pages so VanishGuard never revives deleted rows on reconnect', async () => {
    const id1 = item(1)
    const id2 = item(2)
    const id3 = item(3)
    await fixture.journal.appendItem(id1, body('keep-1'), {
      fence: 1,
      turnScope: AGENT_JOURNAL_THREAD_SCOPE
    })
    await fixture.journal.appendItem(id2, body('delete-2'), {
      fence: 1,
      turnScope: AGENT_JOURNAL_THREAD_SCOPE
    })
    await fixture.journal.appendItem(id3, body('keep-3'), {
      fence: 1,
      turnScope: AGENT_JOURNAL_THREAD_SCOPE
    })

    const deletedKey = agentJournalItemKey(id2)
    await fixture.journal.appendTombstone(id2, { fence: 1 })

    const tailResult = await readAgentSessionHistory(fixture.journal, {
      sessionId: 'session-1',
      direction: 'tail',
      limit: 20
    })
    expect(tailResult.ok).toBe(true)
    if (!tailResult.ok) {
      return
    }
    expect(tailResult.page.items.map((row) => row.itemId)).toEqual([
      agentJournalItemKey(id1),
      agentJournalItemKey(id3)
    ])
    expect(tailResult.page.removedItemIds).toContain(deletedKey)

    const hydratePage = await readAgentSessionHydrationPage(fixture.journal, 1)
    expect(hydratePage.items.map((row) => row.itemId)).toEqual([
      agentJournalItemKey(id1),
      agentJournalItemKey(id3)
    ])
    expect(hydratePage.removedItemIds).toContain(deletedKey)
  })
})
