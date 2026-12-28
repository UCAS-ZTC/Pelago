// A message the bot's chat turns down reaches clients with its typed reason, so they can word it.
import { describe, expect, it, vi } from 'vitest'

const sendToChat = vi.hoisted(() => vi.fn())
vi.mock('../../../bots/bot-chat-session', () => ({
  requireStructuredHost: vi.fn(),
  runtimeBotChats: () => ({ sendToChat })
}))

import { mapRuntimeError } from '../responses/rpc-response'
import { BOT_KICKOFF_METHODS } from './bots-kickoff'

const context = {
  caller: { kind: 'desktop' },
  runtime: {
    bots: {
      assertEnabled: () => undefined,
      list: () => [{ id: 'bot-1', name: 'Atlas', agent: 'pelago-direct', paused: false }]
    }
  }
}

describe('bots.chat.send', () => {
  it('sends the typed rejection along with the English reason', async () => {
    const rejection = { kind: 'modelNotSelected' }
    sendToChat.mockResolvedValue({
      sessionId: 's-1',
      outcome: {
        kind: 'sent',
        submission: { dispatchState: 'rejected', reason: 'No model.', rejection }
      }
    })
    const method = BOT_KICKOFF_METHODS.find((entry) => entry.name === 'bots.chat.send')
    const handler = method?.handler as unknown as (
      params: unknown,
      context: unknown
    ) => Promise<unknown>
    const error = await handler({ botId: 'bot-1', text: 'hi' }, context).catch((e: unknown) => e)

    const response = mapRuntimeError('1', { runtimeId: 'r' } as never, error)
    expect(response.error).toMatchObject({ message: 'No model.', data: { rejection } })
  })
})
