// Regression test for D110:
// Failed cold bot-chat sends must clear the pre-seeded routing cache so later turns do not inherit
// stale routing metadata.
import { describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import {
  clearSessionTurnRouting,
  readRememberedTurnRouting
} from '../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import { botChatSessions, type BotChatHost } from './bot-chat-session'

function makeBot(): Bot {
  return {
    id: 'bot-route-1',
    name: 'Router',
    hostId: 'local',
    folder: 'bot-route-1',
    folderWorkspaceId: 'fw-route-1',
    agent: 'codex',
    avatar: null,
    paused: false,
    chatSessionId: 'sess-route-1',
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    createdAt: 0,
    updatedAt: 0
  }
}

describe('botChatSessions clears cold-send routing cache when send fails (D110)', () => {
  it('removes pre-seeded turn routing entries when sendAgentTurn rejects', async () => {
    const sessionId = 'sess-route-1'
    const fence = 7
    clearSessionTurnRouting(sessionId)

    const host = {
      deps: {
        store: {
          getConversation: () => ({ sessionId, provider: 'codex' }),
          requireWritableRecord: () => ({
            sessionId,
            provider: 'codex',
            lease: { runtimeFence: fence }
          }),
          isSessionTabVisible: () => true
        }
      },
      agentRunning: () => false,
      send: vi.fn(async () => {
        throw new Error('simulated send failure')
      }),
      waitForSendSettlement: vi.fn()
    } as unknown as BotChatHost

    const chats = botChatSessions({
      bots: {
        list: () => [makeBot()],
        setChatSession: vi.fn(async () => makeBot())
      },
      host: async () => host,
      createChat: vi.fn(async () => {}),
      showTab: vi.fn(async () => {}),
      closeChat: vi.fn(async () => ({ stopped: true })),
      dropUnreadMail: vi.fn(async () => {})
    })

    await expect(
      chats.sendToSession('bot-route-1', sessionId, 'hello', undefined, undefined, {
        routingHint: {
          tier: 'frontier',
          routingSource: 'escalation',
          routingReason: 'cold route hint'
        }
      })
    ).rejects.toThrow(/simulated send failure/)

    expect(readRememberedTurnRouting(sessionId, fence, 'codex')).toBeUndefined()
    expect(readRememberedTurnRouting(sessionId, fence + 1, 'codex')).toBeUndefined()
  })
})
