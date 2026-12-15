import { describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'

vi.mock('../../../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => ({
    deps: {
      store: {
        getConversation: (sessionId: string) =>
          sessionId === 'sess-bot-a'
            ? { location: { workspaceId: 'folder:fw-bot-a' } }
            : sessionId === 'sess-bot-b'
              ? { location: { workspaceId: 'folder:fw-bot-b' } }
              : undefined
      }
    }
  })
}))

import { InvalidArgumentError } from '../core'
import { attachBotCliAuthToContext } from '../server/bot-cli-auth-tokens'
import {
  BOT_COMPOSIO_METHODS,
  COMPOSIO_EVENTS_STANDALONE_UNAVAILABLE_MESSAGE,
  setupBot,
  webhooksOf
} from './bots-composio'

function makeBot(id: string, name: string, chatSessionId: string): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'pelago-direct',
    avatar: null,
    chatSessionId,
    paused: false,
    members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null,
    linear: null,
    github: null,
    createdAt: 1,
    updatedAt: 1
  }
}

describe('bots-composio standalone Event Triggers guard (Item 3)', () => {
  it('throws a clear Pelago-branded standalone guard message when webhooks are unavailable', () => {
    const runtimeWithoutWebhooks = {
      getWebhooks: () => null
    } as never

    expect(() => webhooksOf(runtimeWithoutWebhooks)).toThrow(InvalidArgumentError)
    expect(() => webhooksOf(runtimeWithoutWebhooks)).toThrow(
      COMPOSIO_EVENTS_STANDALONE_UNAVAILABLE_MESSAGE
    )
    expect(COMPOSIO_EVENTS_STANDALONE_UNAVAILABLE_MESSAGE).toContain('Pelago')
    expect(COMPOSIO_EVENTS_STANDALONE_UNAVAILABLE_MESSAGE).toContain('Cloud Compatibility')
    expect(COMPOSIO_EVENTS_STANDALONE_UNAVAILABLE_MESSAGE).toContain('API key')
  })

  it('returns the webhooks service when available', () => {
    const fakeService = { automations: () => [] }
    const runtimeWithWebhooks = {
      getWebhooks: () => fakeService
    } as never

    expect(webhooksOf(runtimeWithWebhooks)).toBe(fakeService)
  })
})

describe('bots-composio owner-or-self-bot isolation', () => {
  it('blocks cross-bot tampering across connect, cancelConnect, disconnect, add, remove, and setup', async () => {
    const botA = makeBot('bot-a', 'Alpha', 'sess-bot-a')
    const botB = makeBot('bot-b', 'Beta', 'sess-bot-b')
    const runtime = {
      bots: {
        enabled: () => true,
        assertEnabled: () => {},
        list: () => [botA, botB]
      },
      lookAround: { botOfLook: () => null },
      getSessionTabBySessionId: () => undefined,
      getSession: () => undefined
    }

    const botACtx = { runtime, caller: { kind: 'local-cli' as const } }
    attachBotCliAuthToContext(botACtx, { kind: 'session', sessionId: 'sess-bot-a' })

    const connectMethod = BOT_COMPOSIO_METHODS.find((m) => m.name === 'bots.composio.connect')!
    const cancelMethod = BOT_COMPOSIO_METHODS.find((m) => m.name === 'bots.composio.cancelConnect')!
    const disconnectMethod = BOT_COMPOSIO_METHODS.find((m) => m.name === 'bots.composio.disconnect')!
    const addMethod = BOT_COMPOSIO_METHODS.find((m) => m.name === 'bots.composio.add')!
    const removeMethod = BOT_COMPOSIO_METHODS.find((m) => m.name === 'bots.composio.remove')!

    expect(() =>
      connectMethod.handler({ botId: 'bot-b', app: 'github' } as never, botACtx as never)
    ).toThrow(/own Composio apps/i)
    expect(() =>
      cancelMethod.handler({ botId: 'bot-b', app: 'github' } as never, botACtx as never)
    ).toThrow(/own Composio apps/i)
    await expect(
      disconnectMethod.handler({ botId: 'bot-b', accountId: 'acc-1' } as never, botACtx as never)
    ).rejects.toThrow(/own Composio apps/i)
    await expect(
      addMethod.handler({ botId: 'bot-b' } as never, botACtx as never)
    ).rejects.toThrow(/own Composio apps/i)
    await expect(
      removeMethod.handler({ botId: 'bot-b' } as never, botACtx as never)
    ).rejects.toThrow(/own Composio apps/i)

    // setupBot refuses cross-bot botId and cross-bot callerSessionId for authenticated Bot A
    expect(() => setupBot({ botId: 'bot-b' }, botACtx as never)).toThrow(/own Composio apps/i)
    expect(() => setupBot({ callerSessionId: 'sess-bot-b' }, botACtx as never)).toThrow(
      /does not match/i
    )
    // setupBot allows Bot A for itself (with or without explicit botId)
    expect(setupBot({}, botACtx as never).id).toBe('bot-a')
    expect(setupBot({ botId: 'bot-a' }, botACtx as never).id).toBe('bot-a')

    // Shared tool process without bot identity cannot mutate any bot
    const sharedToolCtx = { runtime, caller: { kind: 'local-cli' as const } }
    attachBotCliAuthToContext(sharedToolCtx, { kind: 'shared-tool-process', sessionId: null })
    await expect(
      removeMethod.handler({ botId: 'bot-a' } as never, sharedToolCtx as never)
    ).rejects.toThrow(/Only the owner or the bot itself/i)
    expect(() => setupBot({ botId: 'bot-a' }, sharedToolCtx as never)).toThrow(
      /Only the owner or the bot itself/i
    )

    // Owner desktop caller can target any bot via setupBot
    const ownerCtx = { runtime, caller: { kind: 'desktop-renderer' as const } }
    expect(setupBot({ botId: 'bot-b' }, ownerCtx as never).id).toBe('bot-b')
  })
})
