// Permanent regression tests ensuring Google caller authorization fails closed when turn provenance cannot be read (D087).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { RpcContext } from './core'
import { attachBotCliAuthToContext } from './server/bot-cli-auth-tokens'

const mocks = vi.hoisted(() => ({
  readBotTurn: vi.fn()
}))

vi.mock('./methods/orchestration/messaging/bot-recipient', () => ({
  readBotTurn: (...args: unknown[]) => mocks.readBotTurn(...args)
}))

import { assertGoogleCallerAuthorized } from './google-caller-api'

function makeBotContext(): RpcContext {
  const bot = {
    id: 'bot-1',
    name: 'Assistant',
    chatSessionId: 'sess-bot-1',
    folderWorkspaceId: 'fw-bot-1',
    paused: false,
    google: true,
    members: []
  } as unknown as Bot
  const ctx = {
    caller: { kind: 'local-cli' },
    runtime: {
      bots: {
        enabled: () => true,
        list: () => [bot]
      },
      getOrchestrationDb: () => ({})
    }
  } as unknown as RpcContext
  attachBotCliAuthToContext(ctx, { kind: 'session', sessionId: 'sess-bot-1' })
  return ctx
}

beforeEach(() => {
  setStructuredAgentSessionHost({
    deps: {
      store: {
        getConversation: (sessionId: string) =>
          sessionId === 'sess-bot-1'
            ? { location: { workspaceId: folderWorkspaceKey('fw-bot-1') } }
            : null
      }
    }
  } as never)
})

afterEach(() => {
  setStructuredAgentSessionHost(null)
  vi.clearAllMocks()
})

describe('Google caller turn-provenance fail-closed check (D087)', () => {
  it('refuses Google access when reading the calling bot turn fails with an error', async () => {
    mocks.readBotTurn.mockRejectedValueOnce(new Error('SQLITE_IOERR: disk read failed'))

    await expect(assertGoogleCallerAuthorized({}, makeBotContext())).rejects.toThrow(
      /verify|owner|cannot use Google/i
    )
  })

  it('refuses Google access when the calling bot turn cannot be identified (null turn)', async () => {
    mocks.readBotTurn.mockResolvedValueOnce({ turn: null, conversation: null })

    await expect(assertGoogleCallerAuthorized({}, makeBotContext())).rejects.toThrow(
      /owner|cannot use Google/i
    )
  })

  it('refuses Google access on an external-trigger turn and allows an owner-acting turn', async () => {
    mocks.readBotTurn.mockResolvedValueOnce({
      turn: { askers: [{ kind: 'person', source: 'slack', userId: 'U-EXT', name: 'Guest' }] },
      conversation: null
    })
    await expect(assertGoogleCallerAuthorized({}, makeBotContext())).rejects.toThrow(
      /does not act for your owner/i
    )

    mocks.readBotTurn.mockResolvedValueOnce({
      turn: { askers: [{ kind: 'owner' }] },
      conversation: null
    })
    await expect(assertGoogleCallerAuthorized({}, makeBotContext())).resolves.toMatchObject({
      kind: 'bot',
      sessionId: 'sess-bot-1'
    })
  })
})
