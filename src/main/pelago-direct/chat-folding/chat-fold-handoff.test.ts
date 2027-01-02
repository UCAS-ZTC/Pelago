// A chat that goes on with Codex or Antigravity begins there with the folded past, and with the command that opens it.
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentSessionRecord } from '../../../shared/agent-session/lifecycle/agent-session-record'
import { registerPelagoHistoryFolder } from '../../native-chat/agent-session-wire/operations/pelago-handoff-folded-history'
import { buildStructuredAgentSessionProviderHandoffPayload } from '../../native-chat/agent-session-wire/operations/structured-agent-session-provider-handoff'
import { foldedPast } from './chat-fold-handoff'
import { ChatScript, MINUTE, openChats, OWN_CHAT } from './chat-folding.test-fixture'

let opened: ReturnType<typeof openChats> | null = null
afterEach(() => {
  opened?.close()
  opened = null
  registerPelagoHistoryFolder(null)
})

const chat = (): ChatScript =>
  new ChatScript()
    .errand('Write the notice. From now on never use exclamation marks.', 'notice.docx', 'The notice is ready.')
    .wait(MINUTE)
    .errand('Make the price list.', 'prices.xlsx', 'The total is 4,812 euro.')
    .wait(MINUTE)
    .errand('Draft the letter to the landlord.', 'letter.docx', 'The letter is drafted.')

async function handedOver(hasPelagoTools: boolean | null): Promise<string> {
  opened = openChats({ [OWN_CHAT]: chat() })
  if (hasPelagoTools !== null) {
    registerPelagoHistoryFolder(({ reads, currentItemId }) =>
      foldedPast({ reads, currentItemId, hasPelagoTools, now: chat().now + MINUTE })
    )
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handover reads only these fields here.
  const record = { sessionId: OWN_CHAT, provider: 'codex', providerHandleChain: [] } as unknown as AgentSessionRecord
  const payload = await buildStructuredAgentSessionProviderHandoffPayload({ reads: opened.reads() }, 'next', 1, { record })
  return payload!.text
}

describe('the handover to another program', () => {
  it('tells earlier matters as overviews and the last one as it was, each once', async () => {
    const text = await handedOver(false)
    expect(text).toContain('## M1 \u00b7 Write the notice.')
    expect(text).toContain('"From now on never use exclamation marks."')
    expect(text).toContain('`pelago bot doc read --file "chat:M1"`')
    expect(text).not.toContain('read_file(path=')
    expect(text).toContain('The total is 4,812 euro.')
    expect(text.match(/Draft the letter to the landlord\./g)).toHaveLength(1)
    expect(text.indexOf('chat:M2')).toBeLessThan(text.indexOf('Draft the letter'))
    expect(text).toContain('you run on Codex')
  })

  it('names the tool where the program has it', async () => {
    expect(await handedOver(true)).toContain('read_file(path="chat:M1")')
  })

  it('stays as it was for a chat nobody folds', async () => {
    const text = await handedOver(null)
    expect(text).not.toContain('chat:M1')
    expect(text).toContain('Write the notice.')
  })
})
