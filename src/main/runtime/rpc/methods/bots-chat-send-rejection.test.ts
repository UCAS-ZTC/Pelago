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

  it('marks a message as the owner\'s own only when they typed every word of it', async () => {
    sendToChat.mockResolvedValue({ sessionId: 's-1', outcome: { kind: 'sent' } })
    const method = BOT_KICKOFF_METHODS.find((entry) => entry.name === 'bots.chat.send')
    const handler = method?.handler as unknown as (
      params: unknown,
      context: unknown
    ) => Promise<unknown>
    const markOfLast = (): unknown => sendToChat.mock.lastCall?.[4]?.typedBy

    await handler({ botId: 'bot-1', text: 'hi', ownWords: true }, context)
    expect(markOfLast()).toEqual({ by: 'host' })
    // It waits for an employee at work, as in the chat, where its card offers to interrupt them (the owner's choice).
    expect(sendToChat.mock.lastCall?.[3]).not.toHaveProperty('delivery')
    await handler({ botId: 'bot-1', text: '[Context: a page]\nhi' }, context)
    expect(markOfLast()).toBeUndefined()

    sendToChat.mockClear()
    const fromShell = { ...context, caller: { kind: 'local-cli' } }
    await expect(handler({ botId: 'bot-1', text: 'hi', ownWords: true }, fromShell)).rejects.toThrow(
      /desktop owner/
    )
    expect(sendToChat).not.toHaveBeenCalled()
  })
})
