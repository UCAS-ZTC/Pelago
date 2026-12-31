// Regression test for D113:
// BotGroupStore.patchTurn fallback path (without raw sqlite db) must skip messagePatch and avoid
// writing when no turn matches operationId, matching patchBotGroupMessageTurn semantics.
import { describe, expect, it, vi } from 'vitest'
import type { BotGroupMessage } from '../../shared/bots/bot-group'
import { BotGroupStore } from './bot-group-store'
import type { BotGroupStoreBackend } from './bot-group-store-backend'

describe('BotGroupStore.patchTurn fallback without raw sqlite db (D113)', () => {
  it('skips messagePatch and does not update message when operationId is not found', () => {
    const stored: BotGroupMessage = {
      id: 'msg-1',
      groupId: 'grp-1',
      sequence: 1,
      role: 'user',
      text: 'Hello',
      createdAt: 1_000,
      turns: [
        {
          operationId: 'op-existing',
          botId: 'bot-1',
          botName: 'Alpha',
          agent: 'codex',
          sessionId: 'sess-1'
        }
      ]
    } as unknown as BotGroupMessage

    const updateBotGroupMessage = vi.fn()
    const backend: BotGroupStoreBackend = {
      ensureBotGroupTables: () => true,
      listBotGroups: () => [],
      listBotGroupListing: () => [],
      setBotGroupSidebarOrder: () => {},
      storedBotGroupReplyOrder: () => 0,
      listBotGroupReplyIntents: () => [],
      deleteBotGroupReplyIntent: () => {},
      setBotGroupLatest: () => false,
      listLegacyBotGroups: () => [],
      getBotGroup: () => {
        throw new Error('unused')
      },
      putBotGroup: () => {},
      deleteBotGroup: () => {},
      listBotGroupMessages: () => [],
      listBotGroupRoomMessages: () => [],
      listBotGroupRootMessages: () => [],
      getBotGroupMessage: (id) => (id === 'msg-1' ? stored : null),
      getBotGroupRemoteAskMessage: () => null,
      getBotGroupOperationMessage: () => null,
      appendBotGroupMessage: () => stored,
      retargetBotGroupMessage: () => {},
      bindBotGroupWorker: () => {},
      getBotGroupWorkerOperation: () => null,
      listPendingBotGroupTurns: () => [],
      getBotGroupPendingContext: () => null,
      markBotGroupOperationsDelivered: () => {},
      runBotGroupTransaction: (work) => work(),
      updateBotGroupMessage,
      findBotGroupMailLine: () => null
    }

    const store = new BotGroupStore(backend)
    const messagePatch = vi.fn(() => ({ text: 'mutated' }))
    const result = store.patchTurn('msg-1', 'op-missing', (turn) => turn, messagePatch)

    expect(messagePatch).not.toHaveBeenCalled()
    expect(updateBotGroupMessage).not.toHaveBeenCalled()
    expect(result).toBe(stored)
  })
})
