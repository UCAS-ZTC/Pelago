// Transport-layer bot-cli cross-bot & Home Chat isolation tests for `bots.chat.reset` (`newHomeChat`).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type * as BotChatSessionModule from '../../../bots/bot-chat-session'
import {
  getStructuredAgentSessionHost,
  setStructuredAgentSessionHost
} from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'

const mocks = vi.hoisted(() => ({
  resetBotChat: vi.fn<(botId: string) => Promise<string>>(async (botId) => `new-home-${botId}`)
}))

vi.mock('../../../bots/bot-chat-session', async () => {
  const actual = await vi.importActual<typeof BotChatSessionModule>(
    '../../../bots/bot-chat-session'
  )
  return {
    ...actual,
    runtimeBotChats: () => ({
      reset: (botId: string) => mocks.resetBotChat(botId)
    })
  }
})

import { InvalidArgumentError, type RpcContext } from '../core'
import { attachBotCliAuthToContext } from '../server/bot-cli-auth-tokens'
import { BOT_METHODS } from './bots'

function makeBot(id: string, chatSessionId: string): Bot {
  return {
    id,
    name: id.toUpperCase(),
    hostId: LOCAL_EXECUTION_HOST_ID,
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

function makeRuntime(bots: Bot[], sessionTabToWorkspace: Record<string, string>) {
  return {
    bots: {
      assertEnabled: () => undefined,
      enabled: () => true,
      list: () => bots
    },
    lookAround: {
      botOfLook: () => null,
      botOfTidyUp: () => null
    },
    getSessionTabBySessionId: (sessionId: string) =>
      sessionTabToWorkspace[sessionId]
        ? { workspaceId: sessionTabToWorkspace[sessionId], sessionId }
        : undefined,
    getSession: () => undefined,
    getBotGroupRooms: () => []
  }
}

const resetMethod = BOT_METHODS.find((m) => m.name === 'bots.chat.reset')!

let prevHost: ReturnType<typeof getStructuredAgentSessionHost> = null

beforeEach(() => {
  vi.clearAllMocks()
  prevHost = getStructuredAgentSessionHost()
})

afterEach(() => {
  setStructuredAgentSessionHost(prevHost)
})

describe('bots.chat.reset transport-layer bot-cli isolation', () => {
  it('blocks Bot A from resetting Bot B Home Chat even when ORCA_AGENT_SESSION_ID (callerSessionId) is cleared or spoofed', async () => {
    const botA = makeBot('bot-a', 'sess-home-a')
    const botB = makeBot('bot-b', 'sess-home-b')
    const sessionWorkspaces: Record<string, string> = {
      'sess-home-a': folderWorkspaceKey(botA.folderWorkspaceId),
      'sess-thread-a': folderWorkspaceKey(botA.folderWorkspaceId),
      'sess-home-b': folderWorkspaceKey(botB.folderWorkspaceId)
    }
    setStructuredAgentSessionHost({
      deps: {
        store: {
          getConversation: (sessionId: string) =>
            sessionWorkspaces[sessionId]
              ? { location: { workspaceId: sessionWorkspaces[sessionId] } }
              : null
        }
      }
    } as never)
    const runtime = makeRuntime([botA, botB], sessionWorkspaces)

    // 1. Bot A clears ORCA_AGENT_SESSION_ID (callerSessionId omitted) and targets Bot B -> MUST REJECT!
    const ctxBotACleared = { runtime, caller: { kind: 'local-cli' as const } } as unknown as RpcContext
    attachBotCliAuthToContext(ctxBotACleared, { kind: 'session', sessionId: 'sess-home-a' })
    await expect(resetMethod.handler({ botId: botB.id }, ctxBotACleared)).rejects.toThrow(
      InvalidArgumentError
    )
    expect(mocks.resetBotChat).not.toHaveBeenCalled()

    // 2. Bot A spoofs params.callerSessionId as Bot B's Home Chat -> MUST REJECT!
    const ctxBotASpoof = { runtime, caller: { kind: 'local-cli' as const } } as unknown as RpcContext
    attachBotCliAuthToContext(ctxBotASpoof, { kind: 'session', sessionId: 'sess-home-a' })
    await expect(
      resetMethod.handler({ botId: botB.id, callerSessionId: botB.chatSessionId! }, ctxBotASpoof)
    ).rejects.toThrow(InvalidArgumentError)
    await expect(
      resetMethod.handler({ callerSessionId: botB.chatSessionId! }, ctxBotASpoof)
    ).rejects.toThrow(InvalidArgumentError)
    expect(mocks.resetBotChat).not.toHaveBeenCalled()

    // 3. Bot A's non-Home thread session clears callerSessionId and targets Bot A -> MUST REJECT!
    const ctxBotAThread = { runtime, caller: { kind: 'local-cli' as const } } as unknown as RpcContext
    attachBotCliAuthToContext(ctxBotAThread, { kind: 'session', sessionId: 'sess-thread-a' })
    await expect(resetMethod.handler({ botId: botA.id }, ctxBotAThread)).rejects.toThrow(
      InvalidArgumentError
    )
    expect(mocks.resetBotChat).not.toHaveBeenCalled()

    // 4. Non-session bot-cli auth kind -> MUST REJECT!
    const ctxNonSession = { runtime, caller: { kind: 'local-cli' as const } } as unknown as RpcContext
    attachBotCliAuthToContext(ctxNonSession, { kind: 'bot', botId: botA.id } as never)
    await expect(resetMethod.handler({ botId: botA.id }, ctxNonSession)).rejects.toThrow(
      InvalidArgumentError
    )
    expect(mocks.resetBotChat).not.toHaveBeenCalled()

    // 5. Bot A's own Home Chat resetting itself (with or without explicit botId/callerSessionId) -> ALLOWED!
    const ctxSelf = { runtime, caller: { kind: 'local-cli' as const } } as unknown as RpcContext
    attachBotCliAuthToContext(ctxSelf, { kind: 'session', sessionId: 'sess-home-a' })
    await expect(resetMethod.handler({ botId: botA.id }, ctxSelf)).resolves.toEqual({
      sessionId: 'new-home-bot-a'
    })
    await expect(
      resetMethod.handler({ botId: botA.id, callerSessionId: 'sess-home-a' }, ctxSelf)
    ).resolves.toEqual({ sessionId: 'new-home-bot-a' })
    expect(mocks.resetBotChat).toHaveBeenCalledTimes(2)
    expect(mocks.resetBotChat).toHaveBeenCalledWith(botA.id)

    // 6. Owner Desktop (no botCliAuth) can still reset Bot B's Home Chat -> ALLOWED!
    const ctxOwner = { runtime, caller: { kind: 'desktop' as const } } as unknown as RpcContext
    await expect(resetMethod.handler({ botId: botB.id }, ctxOwner)).resolves.toEqual({
      sessionId: 'new-home-bot-b'
    })
  })
})
