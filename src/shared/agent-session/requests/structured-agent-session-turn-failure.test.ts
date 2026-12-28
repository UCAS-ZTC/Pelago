import { expect, it } from 'vitest'
import { agentSessionFailureFact } from '../failures/agent-session-failure'
import type { AgentJournalRenderItem } from '../journal/agent-session-journal-types'
import {
  structuredAgentSessionRefusalLine,
  structuredAgentSessionTurnErrorLine,
  structuredAgentSessionTurnFailureLine
} from './structured-agent-session-turn-failure'

it('names the provider detail once, whether or not the sentence already quotes it', () => {
  const line = (fact: ReturnType<typeof agentSessionFailureFact>) =>
    structuredAgentSessionRefusalLine(fact, 'Codex')
  expect(
    line(
      agentSessionFailureFact('providerRejected', {
        detail: { text: 'Model gpt-x is not available.', audience: 'person' }
      })
    )
  ).toBe("Codex didn't accept this message: Model gpt-x is not available.")
  expect(
    line(
      agentSessionFailureFact('providerRejected', {
        detail: { text: 'Provider error:\nmodel gpt-x is not available', audience: 'person' }
      })
    )
  ).toBe("Codex didn't accept this message: Provider error: model gpt-x is not available.")
  expect(
    line(
      agentSessionFailureFact('modelUnavailable', { detail: { text: 'gpt-9', audience: 'log' } })
    )
  ).toBe("Codex couldn't use gpt-9. Pick another model and send again.")
  expect(
    line(
      agentSessionFailureFact('startFailed', {
        detail: { text: 'boot failed: NOTION_TOKEN=ntn_abc123', audience: 'log' }
      })
    )
  ).toBe("Codex couldn't start: boot failed: NOTION_TOKEN=[redacted]")
})

it("gives a plain error row as the reason, but leaves it out of the provider's failure line", () => {
  const row = (tone: 'error' | 'notice', text: string, turnItemId = 'turn') =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the fields the reader reads.
    ({
      itemId: text,
      body: { kind: 'status', tone, text },
      turnScope: { kind: 'turn', turnItemId }
    }) as AgentJournalRenderItem
  const items = [
    row('error', 'another turn', 'other'),
    row('notice', 'trying again (1/2)'),
    row('error', 'Upstream request failed with HTTP 502 (502 Bad Gateway).\nmore')
  ]
  expect(structuredAgentSessionTurnErrorLine(items, 'turn')).toBe(
    'Upstream request failed with HTTP 502 (502 Bad Gateway).'
  )
  expect(structuredAgentSessionTurnFailureLine(items, 'turn')).toBeUndefined()
  expect(structuredAgentSessionTurnErrorLine(items.slice(0, 2), 'turn')).toBeUndefined()
})
