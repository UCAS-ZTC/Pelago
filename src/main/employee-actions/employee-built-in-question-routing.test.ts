// Item 11 tests: built-in ask-user interception across Codex, Antigravity (ACP), and Pelago Direct.
// Verifies delegation/workflow prompts return delegator/owner answers in the EXACT same turn,
// while the employee's own chat with the owner remains untouched.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../shared/agent-session/journal/agent-session-journal-types'
import { acpFormElicitationPresentation, ACP_FORM_ELICITATION_METHOD } from '../acp/requests/acp-form-elicitation'
import { AcpEmployeeActions } from '../acp/requests/acp-employee-actions'
import { AcpStructuredPrompts } from '../acp/requests/acp-structured-prompts'
import { CodexEmployeeActions } from '../codex/structured/prompts/codex-employee-actions'
import { CODEX_USER_INPUT_METHOD } from '../codex/structured/prompts/codex-prompt-registry'
import { PelagoDirectPromptRegistry } from '../pelago-direct/pelago-direct-prompt-registry'
import { executeDirectAskUserQuestion } from '../pelago-direct/pelago-direct-tool-prompts'
import { PelagoDelegationSupervisor } from '../bots/pelago-org/pelago-delegation-supervisor'
import { routeBuiltInEmployeeQuestion } from '../bots/pelago-org/pelago-delegation-native-ask'
import { clearDelegationQuestionWaitersForTests } from '../bots/pelago-org/pelago-delegation-question-waiters'
import { inProcessPelagoOrg } from '../bots/pelago-org/pelago-org-ops'
import { PelagoOrgStore } from '../bots/pelago-org/pelago-org-store'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { EmployeeActionDesk } from './employee-action'

afterEach(() => {
  setStructuredAgentSessionHost(null)
  clearDelegationQuestionWaitersForTests()
})

function makeBot(id: string, name: string, org?: Bot['org']): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'pelago-direct',
    avatar: null,
    chatSessionId: `chat-${id}`,
    paused: false,
    members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null,
    linear: null,
    github: null,
    createdAt: 1,
    updatedAt: 1,
    ...(org ? { org } : {})
  }
}

describe('Built-in ask-user interception across all 3 engines (Item 11)', () => {
  it('Codex: intercepts item/tool/requestUserInput in a delegation and returns answer in the same turn, while own chat falls through to askInChat', async () => {
    const respond = vi.fn()
    const respondWithError = vi.fn()
    const askDelegator = vi.fn(async ({ sessionId }: { sessionId: string }) =>
      sessionId === 'sess-delegation'
        ? { handled: true as const, kind: 'answered' as const, answerText: 'Use RMB' }
        : { handled: false as const }
    )
    const desk: EmployeeActionDesk = {
      covers: () => true,
      answer: async () => ({ kind: 'ask-in-chat' }),
      ended: () => {},
      askDelegator
    }
    const codexActions = new CodexEmployeeActions(() => desk)
    const session = {
      ended: false,
      readOnly: false,
      acquisitionGeneration: 'gen-1',
      activeTurnIds: new Set(['turn-1']),
      connection: { closed: false, respond, respondWithError }
    } as unknown as Parameters<CodexEmployeeActions['takes']>[1]

    const request = {
      id: 42,
      method: CODEX_USER_INPUT_METHOD,
      params: {
        threadId: 'th-1',
        itemId: 'item-q1',
        questions: [
          {
            id: 'currency',
            header: 'Currency',
            question: 'Should totals be in USD or RMB?',
            options: [{ label: 'USD' }, { label: 'RMB' }]
          }
        ]
      }
    }

    // 1. Inside an active delegation -> intercepted and answered in the same turn.
    const askInChatDeleg = vi.fn()
    expect(codexActions.takes('sess-delegation', session, request, askInChatDeleg)).toBe(true)
    await vi.waitFor(() => expect(respond).toHaveBeenCalledTimes(1))
    expect(askInChatDeleg).not.toHaveBeenCalled()
    expect(respond).toHaveBeenCalledWith(42, {
      answers: { currency: { answers: ['Use RMB'] } }
    })

    // 2. Inside the employee's own chat with the owner -> falls through to askInChat unchanged!
    const askInChatOwn = vi.fn()
    expect(codexActions.takes('sess-own-chat', session, request, askInChatOwn)).toBe(true)
    await vi.waitFor(() => expect(askInChatOwn).toHaveBeenCalledTimes(1))
    expect(respond).toHaveBeenCalledTimes(1)
  })

  it('Antigravity / ACP: intercepts elicitation/create AND legacy interaction_* in a delegation and falls through in own chat', async () => {
    const formParams = {
      mode: 'form',
      message: 'Pick output format',
      requestedSchema: {
        properties: {
          format: { type: 'string', title: 'Format', enum: ['PDF', 'Excel'] }
        },
        required: ['format']
      }
    }
    const presentation = acpFormElicitationPresentation(formParams)
    const laneApply = vi.fn()
    const awaitRequests = vi.fn()
    const lane = {
      translator: {
        request: () => ({
          settled: null,
          presentation,
          events: [{ type: 'request.open', request: 'req-1' }]
        }),
        elicitations: { answered: () => [] }
      },
      apply: laneApply,
      agentTurn: { awaitRequests },
      isRequestRow: () => false
    }

    const askDelegator = vi.fn(async ({ sessionId }: { sessionId: string }) =>
      sessionId === 'sess-acp-delegation'
        ? { handled: true as const, kind: 'answered' as const, answerText: 'Excel' }
        : { handled: false as const }
    )
    const desk: EmployeeActionDesk = {
      covers: () => true,
      answer: async () => ({ kind: 'ask-in-chat' }),
      ended: () => {},
      askDelegator
    }

    // 1. Delegation session -> answered directly via elicitation reply without opening an in-chat card!
    const delegPrompts = new AcpStructuredPrompts(
      () => lane as unknown as NonNullable<ConstructorParameters<typeof AcpStructuredPrompts>[0] extends () => infer R ? R : never>,
      () => true,
      new AcpEmployeeActions(desk, 'sess-acp-delegation', '/work')
    )
    const ac = new AbortController()
    const delegReply = await delegPrompts.handle(ACP_FORM_ELICITATION_METHOD, formParams, {
      id: 7,
      signal: ac.signal
    })
    expect(delegReply).toEqual({ action: 'accept', content: { format: 'Excel' } })
    expect(laneApply).not.toHaveBeenCalled()

    // 2. Legacy interaction_* permission question -> matches option by label in same turn!
    const legacyPresentation = {
      body: {
        kind: 'question' as const,
        question: 'Include archived rows?',
        options: [
          { id: 'opt-yes', label: 'Yes' },
          { id: 'opt-no', label: 'No' }
        ],
        resolution: { kind: 'pending' as const }
      },
      reply: (resp: unknown) => resp
    }
    const legacyLane = {
      ...lane,
      translator: {
        ...lane.translator,
        request: () => ({
          settled: null,
          presentation: legacyPresentation,
          events: [{ type: 'request.open', request: 'req-legacy' }]
        })
      }
    }
    const legacyDesk: EmployeeActionDesk = {
      ...desk,
      askDelegator: async () => ({ handled: true, kind: 'answered', answerText: '是' })
    }
    const legacyPrompts = new AcpStructuredPrompts(
      () => legacyLane as unknown as NonNullable<ConstructorParameters<typeof AcpStructuredPrompts>[0] extends () => infer R ? R : never>,
      () => true,
      new AcpEmployeeActions(legacyDesk, 'sess-acp-delegation', '/work')
    )
    const legacyReply = await legacyPrompts.handle('session/request_permission', {}, {
      id: 8,
      signal: ac.signal
    })
    expect(legacyReply).toEqual({ kind: 'option', optionId: 'opt-yes' })

    // 3. Employee's own chat -> askDelegator returns { handled: false } -> opens normal in-chat card!
    const ownPrompts = new AcpStructuredPrompts(
      () => lane as unknown as NonNullable<ConstructorParameters<typeof AcpStructuredPrompts>[0] extends () => infer R ? R : never>,
      () => true,
      new AcpEmployeeActions(desk, 'sess-acp-own', '/work')
    )
    const ownAc = new AbortController()
    const ownPromise = ownPrompts.handle(ACP_FORM_ELICITATION_METHOD, formParams, {
      id: 9,
      signal: ownAc.signal
    })
    await vi.waitFor(() => expect(laneApply).toHaveBeenCalledTimes(1))
    ownAc.abort()
    await ownPromise
  })

  it('Pelago Direct: intercepts ask_user_question during a delegation and falls through in own chat', async () => {
    const prompts = new PelagoDirectPromptRegistry()
    const appendItem = vi.fn()
    const baseCtx = {
      agent: 'pelago-direct' as const,
      botId: 'analyst',
      initialBotId: 'analyst',
      turnScope: AGENT_JOURNAL_THREAD_SCOPE,
      alwaysAllowed: new Set<string>(),
      prompts,
      sink: { appendItem, appendTombstone: vi.fn(), publish: vi.fn() },
      signal: new AbortController().signal,
      secrets: [] as readonly string[],
      pelagoDirectCollab: {
        askDelegatorInTurn: vi.fn(async (caller: { sessionId: string }) =>
          caller.sessionId === 'sess-direct-deleg'
            ? { handled: true as const, kind: 'answered' as const, answerText: 'Keep Q4 only' }
            : { handled: false as const }
        )
      }
    }

    // 1. Active delegation -> returns answer immediately without emitting an in-chat question card!
    const delegRes = await executeDirectAskUserQuestion(
      { ...baseCtx, sessionId: 'sess-direct-deleg' } as unknown as Parameters<typeof executeDirectAskUserQuestion>[0],
      { question: 'Keep Q3 or Q4 only?', options: ['Q3', 'Q4'] }
    )
    expect(delegRes).toEqual({ kind: 'answered', text: 'Keep Q4 only' })
    expect(appendItem).not.toHaveBeenCalled()

    // 2. Own chat -> falls through and emits normal in-chat question card!
    const ownAc = new AbortController()
    const ownPromise = executeDirectAskUserQuestion(
      { ...baseCtx, sessionId: 'sess-direct-own', signal: ownAc.signal } as unknown as Parameters<typeof executeDirectAskUserQuestion>[0],
      { question: 'Keep Q3 or Q4 only?', options: ['Q3', 'Q4'] }
    )
    await vi.waitFor(() => expect(appendItem).toHaveBeenCalledTimes(1))
    ownAc.abort()
    const cancelled = await ownPromise
    expect(cancelled.kind).toBe('interrupted')
  })

  it('End-to-end routeBuiltInEmployeeQuestion delivers delegator answer into the exact same turn without double-waking the employee', async () => {
    const store = PelagoOrgStore.open(':memory:')
    try {
      const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
      const dev = makeBot('dev', 'Dev', { role: 'member', managerBotId: 'chief' })
      const delivered: { sessionId: string; prompt: string }[] = []
      let nextSess = 1
      const supervisor = new PelagoDelegationSupervisor({
        store: () => inProcessPelagoOrg(() => store),
        listBots: () => [chief, dev],
        readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 30 }),
        startSubordinateSession: async (bot) => `sess-${bot.id}-${nextSess++}`,
        sendToBotSession: async (bot, sessionId, prompt) => {
          const sid = sessionId ?? bot.chatSessionId ?? `chat-${bot.id}`
          delivered.push({ sessionId: sid, prompt })
          return sid
        },
        hasActiveWorkersForSession: () => false,
        emitEvent: async () => {},
        notifyChanged: () => {},
        now: () => 100_000
      })
      const del = await supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'chat-chief',
        toBot: 'Dev',
        title: 'Write pricing doc',
        body: 'Draft Q4 pricing.'
      })
      const convBySession = new Map<string, { location: { workspaceId: string } }>([
        ['chat-dev', { location: { workspaceId: folderWorkspaceKey('fw-dev') } }],
        ['chat-chief', { location: { workspaceId: folderWorkspaceKey('fw-chief') } }],
        [del.assigneeSessionId!, { location: { workspaceId: folderWorkspaceKey('fw-dev') } }]
      ])
      setStructuredAgentSessionHost({
        deps: {
          store: {
            getConversation: (sid: string) => convBySession.get(sid) ?? null
          }
        }
      } as unknown as StructuredAgentSessionHost)

      const runtime = {
        bots: {
          enabled: () => true,
          list: () => [chief, dev]
        },
        lookAround: {
          botOfTidyUp: () => null,
          botOfLook: () => null
        },
        pelagoOrg: {
          findActiveDelegationForSession: async (sid: string) => store.findActiveDelegationBySession(sid),
          listDelegations: async (filter: Parameters<PelagoOrgStore['listDelegations']>[0]) => store.listDelegations(filter),
          getDelegationQuestion: async (qid: string) => store.getDelegationQuestion(qid),
          supervisor
        },
        pelagoPipelines: {
          listRuns: async () => [],
          isIsolatedWorktreeSession: () => false
        },
        listAutomationRuns: () => []
      } as unknown as OrcaRuntimeService

      // Employee's own chat (`chat-dev`) is NOT intercepted!
      const ownRes = await routeBuiltInEmployeeQuestion(runtime, {
        sessionId: 'chat-dev',
        question: 'Can I format as PDF?'
      })
      expect(ownRes).toEqual({ handled: false })

      // A card in the chief's chat would hold back what Dev hands in meanwhile; once Dev is done, a card is fine again.
      const ofChief = { sessionId: 'chat-chief', question: 'Which budget?', options: ['800', '950'] }
      expect(await routeBuiltInEmployeeQuestion(runtime, ofChief)).toMatchObject({
        handled: true,
        kind: 'refused',
        message: expect.stringContaining('in your message')
      })
      store.updateDelegation(del.delegationId, { status: 'submitted' })
      expect(await routeBuiltInEmployeeQuestion(runtime, ofChief)).toEqual({ handled: false })
      store.updateDelegation(del.delegationId, { status: 'in_progress' })

      // Delegation session (`del.assigneeSessionId`) IS intercepted, asks Chief, and resolves in-turn when Chief answers!
      const beforeDeliveries = delivered.length
      const pendingTurn = routeBuiltInEmployeeQuestion(runtime, {
        sessionId: del.assigneeSessionId!,
        question: 'Use tax-inclusive prices?',
        options: ['Tax-inclusive', 'Tax-exclusive']
      })

      await vi.waitFor(() => {
        expect(store.listDelegationQuestions({ openOnly: true })).toHaveLength(1)
      })
      const openQ = store.listDelegationQuestions({ openOnly: true })[0]!
      expect(openQ.currentTargetBotId).toBe('chief')

      const deliveriesAfterAsk = delivered.length
      expect(deliveriesAfterAsk).toBe(beforeDeliveries + 1) // Woke Chief to answer.

      await supervisor.answerQuestion({
        callerBot: chief,
        questionId: openQ.questionId,
        text: 'Tax-inclusive'
      })

      const turnOutcome = await pendingTurn
      expect(turnOutcome).toEqual({ handled: true, kind: 'answered', answerText: 'Tax-inclusive' })
      // Answer went directly into the waiting turn; NO extra follow-up wake was sent to Dev!
      expect(delivered.length).toBe(deliveriesAfterAsk)
    } finally {
      store.dispose()
    }
  })
})
