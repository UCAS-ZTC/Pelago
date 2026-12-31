import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentJournalPlainStatusItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { isWordlessProviderFrame } from '../../../shared/native-chat/transcript/notices/native-chat-provider-frame-summary'
import { readColleagueAskNotice } from '../../../shared/ztc-bots/pelago-colleague-ask-row'

type CardCall = [
  sessionId: string,
  entry: { messageId: string; body: AgentJournalPlainStatusItem },
  reason: string
]
const appendOrcaChatCardMock = vi.fn<(...args: CardCall) => Promise<boolean>>(async () => true)

vi.mock('../../runtime/orca-chat-card', () => ({
  appendOrcaChatCard: (...args: CardCall) => appendOrcaChatCardMock(...args)
}))

import { appendColleagueAskRow } from './pelago-colleague-ask-chat-row'

beforeEach(() => {
  appendOrcaChatCardMock.mockClear()
})

describe('appendColleagueAskRow', () => {
  it('writes a wordless pelago-colleague-ask.v1 status row for 1-on-1 bot sessions', async () => {
    const ok = await appendColleagueAskRow('bot-session-cos', {
      refId: 'D-999',
      kind: 'delegation',
      colleagueBotId: 'bot-analyst',
      colleagueName: 'Data Analyst',
      title: 'Pull Q3 growth numbers',
      sentAt: 1_700_000_000_000
    })
    expect(ok).toBe(true)
    expect(appendOrcaChatCardMock).toHaveBeenCalledTimes(1)
    const call = appendOrcaChatCardMock.mock.calls[0]
    expect(call).toBeDefined()
    const [sessionId, entry] = call!
    expect(sessionId).toBe('bot-session-cos')
    expect(entry.messageId).toBe('colleague-ask:D-999')
    expect(isWordlessProviderFrame(entry.body)).toBe(true)
    expect(readColleagueAskNotice(entry.body.providerFrame)).toMatchObject({
      refId: 'D-999',
      kind: 'delegation',
      colleagueBotId: 'bot-analyst',
      colleagueName: 'Data Analyst'
    })
  })

  it('never writes colleague-ask rows into group member sessions', async () => {
    const ok = await appendColleagueAskRow('bot-group-member-g1-bot1', {
      refId: 'D-group',
      kind: 'delegation',
      colleagueBotId: 'bot-analyst',
      colleagueName: 'Data Analyst',
      title: 'Group check'
    })
    expect(ok).toBe(false)
    expect(appendOrcaChatCardMock).not.toHaveBeenCalled()
  })
})
