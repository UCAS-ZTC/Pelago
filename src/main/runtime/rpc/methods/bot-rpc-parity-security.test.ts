// Host RPC security fences added for bot CLI parity: dashboard cards, verified artifacts,
// agent list/show/read, orchestration worker/inbox/check scoping, and MV3 browser bot guard.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { setStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../orca-runtime'
import type { RpcContext } from '../core'
import { attachBotCliAuthToContext } from '../server/bot-cli-auth-tokens'
import { AGENT_CONVERSATION_METHODS } from './agent-conversations/agent-conversation-methods'
import { BROWSER_MV3_METHODS } from './browser/browser-mv3-rpc-methods'
import { ORCHESTRATION_CHECK_METHODS } from './orchestration/messaging/check-methods'
import { ORCHESTRATION_MESSAGE_METHODS } from './orchestration/messaging/message-methods'
import { ORCHESTRATION_WORKER_CONTROL_METHODS } from './orchestration/worker/worker-control'
import { ORCHESTRATION_WORKER_LIST_METHOD } from './orchestration/worker/worker-list-method'
import { ORCHESTRATION_WORKER_STOP_METHODS } from './orchestration/worker/worker-stop'
import { PELAGO_ARTIFACTS_METHODS } from './pelago-artifacts-methods'
import { ZTC_BOTS_CARDS_METHODS } from './ztc-bots-cards'

const SESS_A = 'sess_bot_a_main'
const SESS_B = 'sess_bot_b_main'
const WORKER_A = 'sess_worker_a_1'

const botA = {
  id: 'bot-a',
  name: 'Alice',
  agent: 'antigravity',
  folderWorkspaceId: 'fw-a',
  chatSessionId: SESS_A,
  paused: false
} as Bot

const botB = {
  id: 'bot-b',
  name: 'Bob',
  agent: 'antigravity',
  folderWorkspaceId: 'fw-b',
  chatSessionId: SESS_B,
  paused: false
} as Bot

const homeA = folderWorkspaceKey(botA.folderWorkspaceId)
const homeB = folderWorkspaceKey(botB.folderWorkspaceId)

function botCtx(runtime: unknown, sessionId = SESS_A): RpcContext {
  const ctx = { runtime, caller: { kind: 'local-cli' } } as unknown as RpcContext
  attachBotCliAuthToContext(ctx, { kind: 'session', sessionId })
  return ctx
}

beforeEach(() => {
  const records = new Map([
    [
      SESS_A,
      {
        sessionId: SESS_A,
        provider: 'antigravity',
        location: { executionHostId: LOCAL_EXECUTION_HOST_ID, workspaceKind: 'folder', workspaceId: homeA },
        currentFence: 1
      }
    ],
    [
      SESS_B,
      {
        sessionId: SESS_B,
        provider: 'antigravity',
        location: { executionHostId: LOCAL_EXECUTION_HOST_ID, workspaceKind: 'folder', workspaceId: homeB },
        currentFence: 1
      }
    ],
    [
      WORKER_A,
      {
        sessionId: WORKER_A,
        provider: 'pelago-direct',
        location: { executionHostId: LOCAL_EXECUTION_HOST_ID, workspaceKind: 'worktree', workspaceId: 'r1::wt-1' },
        currentFence: 1
      }
    ]
  ])
  setStructuredAgentSessionHost({
    journalReads: async () => ({
      operationWindow: async () => ({ snapshot: { items: [], submissions: [] }, complete: true })
    }),
    deps: {
      store: {
        getRecord: (id: string) => records.get(id) ?? null,
        getConversation: (id: string) => records.get(id) ?? null,
        listConversations: () => [...records.values()],
        getVisibleSessionTabIndex: () => ({ present: false, sessionIds: [] })
      }
    }
  } as never)
})

afterEach(() => {
  setStructuredAgentSessionHost(null)
  vi.restoreAllMocks()
})

describe('Host RPC security fences for governed bot CLI commands', () => {
  it('blocks bots.cards.upsert/patchPoint for paused bots, external turns, and --pin', async () => {
    const upsert = ZTC_BOTS_CARDS_METHODS.find((m) => m.name === 'bots.cards.upsert')!
    const patch = ZTC_BOTS_CARDS_METHODS.find((m) => m.name === 'bots.cards.patchPoint')!

    const externalRt = {
      bots: { enabled: () => true, list: () => [botA] },
      lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
      getExternalConversationSeam: () => ({ replyTarget: () => null }),
      ensureStructuredAgentSessionHost: async () => {},
      getOrchestrationDb: () => ({
        getBotConversationActsFor: () => ({ actsFor: [{ kind: 'unknown' }] }),
        getBotRequest: () => undefined
      }),
      botCards: { upsert: vi.fn(), patchPoint: vi.fn() }
    }
    await expect(
      upsert.handler(
        { cardId: 'c1', ownerBotId: 'bot-a', title: 'Hi', blocks: [] } as never,
        botCtx(externalRt)
      )
    ).rejects.toThrow(/acting for the owner/i)
    await expect(
      patch.handler(
        { cardId: 'c1', ownerBotId: 'bot-a', seriesId: 's1', x: '1', y: 2 } as never,
        botCtx(externalRt)
      )
    ).rejects.toThrow(/acting for the owner/i)

    const pausedRt = {
      ...externalRt,
      bots: { enabled: () => true, list: () => [{ ...botA, paused: true }] },
      getOrchestrationDb: () => ({
        getBotConversationActsFor: () => ({ actsFor: [{ kind: 'owner' }] }),
        getBotRequest: () => undefined
      })
    }
    await expect(
      upsert.handler(
        { cardId: 'c1', ownerBotId: 'bot-a', title: 'Hi', blocks: [] } as never,
        botCtx(pausedRt)
      )
    ).rejects.toThrow(/paused/i)

    const ownerTurnRt = {
      ...externalRt,
      getOrchestrationDb: () => ({
        getBotConversationActsFor: () => ({ actsFor: [{ kind: 'owner' }] }),
        getBotRequest: () => undefined
      })
    }
    await expect(
      upsert.handler(
        { cardId: 'c1', ownerBotId: 'bot-a', title: 'Hi', pinned: true, blocks: [] } as never,
        botCtx(ownerTurnRt)
      )
    ).rejects.toThrow(/only the owner can pin/i)
  })

  it('blocks pelago.artifacts.verify and extract for external turns and paused bots', async () => {
    const verify = PELAGO_ARTIFACTS_METHODS.find((m) => m.name === 'pelago.artifacts.verify')!
    const extract = PELAGO_ARTIFACTS_METHODS.find((m) => m.name === 'pelago.artifacts.extract')!
    const externalRt = {
      bots: { enabled: () => true, list: () => [botA] },
      lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
      getExternalConversationSeam: () => ({ replyTarget: () => null }),
      ensureStructuredAgentSessionHost: async () => {},
      getOrchestrationDb: () => ({
        getBotConversationActsFor: () => ({ actsFor: [{ kind: 'unknown' }] }),
        getBotRequest: () => undefined
      }),
      pelagoOrg: { listDepartments: async () => [] },
      pelagoArtifacts: { save: vi.fn() }
    }
    await expect(
      verify.handler(
        { title: 'Check', text: 'Revenue is $5M', claims: [{ extractionText: '$5M' }] } as never,
        botCtx(externalRt)
      )
    ).rejects.toThrow(/acting for the owner/i)
    await expect(
      extract.handler(
        { title: 'Check', text: 'Revenue is $5M', instructions: 'Extract revenue' } as never,
        botCtx(externalRt)
      )
    ).rejects.toThrow(/acting for the owner/i)
  })

  it('scopes agent.list and blocks agent.show/read on other bots or external turns', async () => {
    const db = {
      getBotConversationActsFor: () => ({ actsFor: [{ kind: 'owner' }] }),
      getBotRequest: () => undefined,
      listDispatchLinksCreatedByAny: ({ orcaSessionIds }: { orcaSessionIds: string[] }) =>
        orcaSessionIds.includes(SESS_A)
          ? [{ id: 'D-own', creatorOrcaSessionId: SESS_A, assigneeOrcaSessionId: WORKER_A }]
          : []
    }
    const runtime = {
      bots: { enabled: () => true, list: () => [botA, botB] },
      lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
      getExternalConversationSeam: () => ({ replyTarget: () => null }),
      ensureStructuredAgentSessionHost: async () => {},
      getOrchestrationDb: () => db,
      getExistingOrchestrationDb: () => db,
      getWorktreePs: async () => ({
        truncated: false,
        worktrees: [
          {
            worktreeId: homeA,
            displayName: 'Alice',
            workspaceKind: 'folder-workspace',
            agents: [
              {
                orcaSessionId: SESS_A,
                paneKey: `structured-agent-session-${SESS_A}`,
                agentType: 'antigravity',
                state: 'working',
                title: 'Alice chat',
                lastAssistantMessage: null,
                updatedAt: 1
              }
            ]
          },
          {
            worktreeId: homeB,
            displayName: 'Bob',
            workspaceKind: 'folder-workspace',
            agents: [
              {
                orcaSessionId: SESS_B,
                paneKey: `structured-agent-session-${SESS_B}`,
                agentType: 'antigravity',
                state: 'working',
                title: 'Bob chat',
                lastAssistantMessage: null,
                updatedAt: 1
              }
            ]
          },
          {
            worktreeId: 'r1::wt-1',
            displayName: 'demo',
            agents: [
              {
                orcaSessionId: WORKER_A,
                paneKey: `structured-agent-session-${WORKER_A}`,
                agentType: 'pelago-direct',
                state: 'working',
                title: 'Worker',
                lastAssistantMessage: null,
                updatedAt: 1
              }
            ]
          }
        ]
      })
    } as unknown as OrcaRuntimeService

    const listMethod = AGENT_CONVERSATION_METHODS.find((m) => m.name === 'agent.list')!
    const showMethod = AGENT_CONVERSATION_METHODS.find((m) => m.name === 'agent.show')!
    const listed = await listMethod.handler({} as never, botCtx(runtime))
    expect(listed.agents.map((a) => a.orcaSessionId).sort()).toEqual([SESS_A, WORKER_A].sort())
    expect(listed.hostScope).toBeUndefined()

    await expect(
      showMethod.handler({ id: SESS_B } as never, botCtx(runtime))
    ).rejects.toThrow(/only inspect their own sessions/i)
  })

  it('fences orchestration worker-show/read/list/stop, inbox, and check to the caller bot', async () => {
    const workerShow = ORCHESTRATION_WORKER_CONTROL_METHODS.find((m) => m.name === 'orchestration.workerShow')!
    const workerRead = ORCHESTRATION_WORKER_CONTROL_METHODS.find((m) => m.name === 'orchestration.workerRead')!
    const workerStop = ORCHESTRATION_WORKER_STOP_METHODS.find((m) => m.name === 'orchestration.workerStop')!
    const inbox = ORCHESTRATION_MESSAGE_METHODS.find((m) => m.name === 'orchestration.inbox')!
    const check = ORCHESTRATION_CHECK_METHODS.find((m) => m.name === 'orchestration.check')!

    const db = {
      getBotConversationActsFor: () => ({ actsFor: [{ kind: 'owner' }] }),
      getBotRequest: () => undefined,
      listDispatchLinksCreatedByAny: ({ orcaSessionIds }: { orcaSessionIds: string[] }) =>
        orcaSessionIds.includes(SESS_A)
          ? [{ id: 'D-own', creatorOrcaSessionId: SESS_A, assigneeOrcaSessionId: WORKER_A }]
          : [],
      getDispatchContextById: (id: string) =>
        id === 'D-other' ? { id: 'D-other', creator_orca_session_id: SESS_B } : null,
      getRun: (runId: string) =>
        runId === 'run-other' ? { id: 'run-other', coordinator_orca_session_id: SESS_B } : null,
      getAllMessagesForHandle: vi.fn(() => []),
      getInbox: vi.fn(() => [{ id: 'secret-owner-msg' }]),
      hasRecordedStructuredWorkerSession: () => false
    }
    const runtime = {
      bots: { enabled: () => true, list: () => [botA, botB] },
      lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
      getExternalConversationSeam: () => ({ replyTarget: () => null }),
      ensureStructuredAgentSessionHost: async () => {},
      getOrchestrationDb: () => db,
      pelagoOrg: { listDelegations: async () => [], listDepartments: async () => [] }
    } as unknown as OrcaRuntimeService

    await expect(
      workerShow.handler({ dispatch: 'D-other' } as never, botCtx(runtime))
    ).rejects.toThrow(/not authorized/i)
    await expect(
      workerRead.handler({ dispatch: 'D-other' } as never, botCtx(runtime))
    ).rejects.toThrow(/not authorized/i)
    await expect(
      workerStop.handler({ dispatch: 'D-other' } as never, botCtx(runtime))
    ).rejects.toThrow(/not authorized/i)
    await expect(
      ORCHESTRATION_WORKER_LIST_METHOD.handler({ includeRemote: true } as never, botCtx(runtime))
    ).rejects.toThrow(/cannot list remote server workers/i)

    // `orchestration.inbox` without --terminal scopes to the bot's own mailbox, never calling `db.getInbox()`.
    const inboxRes = inbox.handler({ limit: 10 } as never, botCtx(runtime))
    expect(inboxRes).toEqual({ messages: [], count: 0 })
    expect(db.getInbox).not.toHaveBeenCalled()
    expect(db.getAllMessagesForHandle).toHaveBeenCalledWith(
      `orca_session_id:${SESS_A}`,
      10,
      undefined,
      undefined
    )
    expect(() =>
      inbox.handler({ terminal: 'bot:Bob', limit: 10 } as never, botCtx(runtime))
    ).toThrow(/not authorized/i)
    await expect(
      check.handler({ terminal: `orca_session_id:${SESS_B}` } as never, botCtx(runtime))
    ).rejects.toThrow(/not authorized/i)
    const taskList = ORCHESTRATION_MESSAGE_METHODS.find((m) => m.name === 'orchestration.taskList')!
    await expect(
      Promise.resolve().then(() => taskList.handler({ run: 'run-other' } as never, botCtx(runtime)))
    ).rejects.toThrow()
  })

  it('blocks browser.mv3.* RPCs for externally triggered or paused bot sessions', async () => {
    const open = BROWSER_MV3_METHODS.find((m) => m.name === 'browser.mv3.open')!
    const externalRt = {
      bots: { enabled: () => true, list: () => [botA] },
      lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
      getExternalConversationSeam: () => ({ replyTarget: () => null }),
      ensureStructuredAgentSessionHost: async () => {},
      getOrchestrationDb: () => ({
        getBotConversationActsFor: () => ({ actsFor: [{ kind: 'unknown' }] }),
        getBotRequest: () => undefined
      })
    }
    await expect(
      open.handler({ url: 'https://example.com' } as never, botCtx(externalRt))
    ).rejects.toThrow(/externally triggered/i)
  })
})
