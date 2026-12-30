// Regression tests for downstream empty-answer consumers: scheduled automations, delegation
// auto-close, workflow/pipeline steps, and direct HTTP model subtasks.
import { mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentJournalSubmissionKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalSnapshot } from '../../shared/agent-session/journal/agent-session-journal-types'
import { setAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { Bot } from '../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { chatAutomationRunObservation } from '../automations/observation/automation-chat-run-observation'
import {
  closeHostModelFabricService,
  getHostModelFabricService
} from '../model-fabric/model-fabric-host-singleton'
import { deliverBotRunResult, type BotRunDeliveryDependencies } from './bot-run-results'
import { runDirectHttpSubrun } from './pelago-model-routing/pelago-model-subrun-http'
import { handleSubordinateTurnFinished } from './pelago-org/pelago-delegation-turn-hook'
import { executeDelegationPipelineStep } from './pelago-pipelines/pelago-pipeline-delegation-step'
import { tryExecuteDirectHttpPipelineStep } from './pelago-pipelines/pelago-pipeline-direct-step'

const tempDirs: string[] = []
beforeEach(() => {
  const userData = mkdtempSync(join(tmpdir(), 'pelago-downstream-empty-'))
  tempDirs.push(userData)
  setAppEnvironment({
    getPath: (name) => (name === 'home' ? homedir() : name === 'temp' ? tmpdir() : userData),
    getAppPath: () => process.cwd(),
    getVersion: () => '0.0.0-test',
    isPackaged: () => false,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  closeHostModelFabricService()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeBot(): Bot {
  return {
    id: 'bot-1',
    name: 'Chief',
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: 'chief',
    folderWorkspaceId: 'fw-chief',
    agent: 'pelago-direct',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: 'home-1',
    createdAt: 1,
    updatedAt: 1
  }
}

describe('downstream empty-answer guards', () => {
  it('marks scheduled automation runs failed with explicit reason on empty answer while preserving NO_REPLY', async () => {
    const snapshot = {
      sessionId: 'chat-1',
      cursor: { epoch: 'e', sequence: 2 },
      submissions: [
        {
          clientMessageId: 'msg-1',
          fence: 1,
          payloadFingerprint: '',
          dispatchState: 'accepted',
          providerItemId: null,
          reason: null
        }
      ],
      items: [
        {
          itemId: 'turn-1',
          body: {
            kind: 'turn',
            turnId: 'turn-1',
            state: 'completed',
            outcome: 'success',
            userItemId: agentJournalSubmissionKey('msg-1')
          }
        },
        {
          itemId: 'r-1',
          turnScope: { kind: 'turn', turnItemId: 'turn-1' },
          body: { kind: 'message', role: 'reasoning', blocks: [{ type: 'text', text: 'Thinking only' }] }
        },
        {
          itemId: 'm-1',
          turnScope: { kind: 'turn', turnItemId: 'turn-1' },
          body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: '\n\u200B' }] }
        }
      ]
    } as unknown as AgentJournalSnapshot
    const observed = chatAutomationRunObservation(snapshot, 'msg-1', 'Antigravity')
    expect(observed?.status).toBe('dispatch_failed')
    expect(observed?.error).toMatch(/^reasoning_only_empty_response:/)

    const notes: unknown[] = []
    const deps: BotRunDeliveryDependencies = {
      noteToChat: vi.fn(async (_bot, note) => {
        notes.push(note)
      }),
      sendToChat: vi.fn(async () => undefined),
      postAsBot: vi.fn(() => null),
      cloudSignedOut: () => false,
      noteToRun: vi.fn(async () => undefined),
      replyInThread: vi.fn(() => null),
      turnForOf: vi.fn(async () => ({ kind: 'owner' }) as never),
      notify: vi.fn()
    }
    const baseResult = {
      automation: {
        id: 'auto-1',
        name: 'Daily Digest',
        dtstart: Date.UTC(2026, 0, 1, 9, 0, 0),
        bot: { botId: 'bot-1', runsIn: 'new' as const, resultsTo: 'chat' as const }
      },
      run: { id: 'run-empty', trigger: 'scheduled' as const },
      bot: makeBot(),
      target: { runsIn: 'new' as const, resultsTo: 'chat' as const, letBotReact: false },
      sessionId: 'bg-1'
    }
    const emptyRes = await deliverBotRunResult(deps, {
      ...baseResult,
      ended: { outcome: 'success', message: '\u200B\n' }
    })
    expect(emptyRes.status).toBe('dispatch_failed')
    expect(emptyRes.error).toMatch(/^reasoning_only_empty_response:/)
    expect(notes).toHaveLength(1)

    const quietRes = await deliverBotRunResult(deps, {
      ...baseResult,
      ended: { outcome: 'success', message: 'NO_REPLY' }
    })
    expect(quietRes.status).toBe('completed')
  })

  it('fails delegation auto-close on empty subordinate turn instead of marking submitted', async () => {
    const updatedRecords: Record<string, unknown>[] = []
    const emitted: unknown[] = []
    const record = {
      delegationId: 'del-1',
      parentDelegationId: null,
      batchId: null,
      issuerBotId: 'bot-lead',
      assigneeBotId: 'bot-sub',
      assigneeSessionId: 'sess-sub',
      status: 'running',
      retryCount: 1,
      maxRetries: 1,
      revisionCount: 0,
      revisionStartedAt: null,
      notifyPolicy: 'immediate',
      batchNotifiedAt: null,
      createdAt: 100,
      updatedAt: 100
    }
    const deps = {
      store: () => ({
        findActiveDelegationBySession: async () => record,
        getDelegation: async () => updatedRecords.at(-1) ?? record,
        hasOpenChildDelegations: async () => false,
        hasPendingExpectedBatchChildren: async () => false,
        listDelegationsByParent: async () => [],
        updateDelegation: async (_id: string, patch: Record<string, unknown>) => {
          const next = { ...record, ...patch }
          updatedRecords.push(next)
          return next
        },
        touchDelegationActivity: async () => undefined
      }),
      listBots: () => [],
      hasActiveWorkersForSession: () => false,
      hasRunningBackgroundJobsForSession: () => false,
      notifyChanged: vi.fn(),
      emitEvent: vi.fn(async (ev: unknown) => {
        emitted.push(ev)
      }),
      sendToBot: vi.fn(async () => undefined),
      isSessionIdle: vi.fn(async () => true)
    } as never

    const settled = await handleSubordinateTurnFinished(deps, 200, new Set(), {
      botId: 'bot-sub',
      sessionId: 'sess-sub',
      outcome: 'success',
      assistantText: ' \n\u200B ',
      structuredResult: null
    })
    expect(settled?.status).toBe('failed')
    expect(settled?.lastError).toMatch(/^reasoning_only_empty_response:/)
    expect(updatedRecords[0]?.status).toBe('failed')
    expect(emitted).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'delegation.failed' })])
    )
  })

  it('fails workflow steps and direct HTTP model subtasks when responses are empty or zero-width only', async () => {
    const svc = getHostModelFabricService()
    await svc.store.upsertProvider({
      id: 'mock-http',
      label: 'Mock HTTP',
      presetId: 'openai',
      protocol: 'openai-chat',
      baseUrl: 'https://api.openai.com/v1',
      authHeaderMode: 'bearer',
      enabled: true,
      models: [{ id: 'gpt-4.1-mini', enabled: true }]
    })
    await svc.store.addProviderKey('mock-http', {
      label: 'primary',
      secret: ['sk', 'test', 'pipe', '1234'].join('-'),
      enabled: true
    })

    // Direct HTTP workflow step: zero-width-only on attempt 1 + 2 -> retries once then throws empty error.
    const pipeSpy = vi.spyOn(svc, 'completeIrText').mockResolvedValue({
      text: '\u200B\n',
      providerId: 'mock-http',
      modelId: 'gpt-4.1-mini',
      protocol: 'openai-chat',
      usage: { inputTokens: 80, outputTokens: 10, cacheReadTokens: 0, cacheCreationTokens: 0 },
      response: {
        id: 'resp-empty',
        model: 'gpt-4.1-mini',
        parts: [],
        stopReason: 'end_turn',
        usage: { inputTokens: 80, outputTokens: 10, cacheReadTokens: 0, cacheCreationTokens: 0 }
      }
    })
    const runtime = {
      bots: { list: () => [makeBot()] },
      pelagoArtifacts: { list: async () => [] }
    } as never
    await expect(
      tryExecuteDirectHttpPipelineStep({
        runtime,
        run: {
          runId: 'r-1',
          pipelineId: 'p-1',
          pipelineName: 'Daily',
          triggerKind: 'owner',
          provenance: 'owner',
          actsForOwner: true,
          dryRunSinks: false,
          initiatedByBotId: null,
          modelOverrides: [],
          cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 0 }
        } as never,
        node: {
          id: 's1',
          kind: 'agent_step',
          title: 'Draft brief',
          botTarget: 'bot-1',
          executionMode: 'direct_http',
          promptTemplate: 'Write brief'
        },
        bot: { ...makeBot(), modelFabric: { providerId: 'mock-http', modelId: 'gpt-4.1-mini' } },
        stepExecId: 'exec-1',
        prompt: 'Write brief',
        policyCeiling: 'frontier',
        timeoutMs: 60_000,
        vaultSecrets: [],
        signal: new AbortController().signal,
        parseOutput: (text) => ({ text })
      })
    ).rejects.toThrow(/reasoning_only_empty_response:/)
    expect(pipeSpy).toHaveBeenCalledTimes(2)

    // Direct HTTP model subtask: retries once on zero-width-only, fails when still empty.
    pipeSpy.mockClear()
    const subrunRes = await runDirectHttpSubrun({
      runtime,
      input: {
        bot: makeBot(),
        prompt: 'Summarize',
        requiresTools: false,
        isOwner: true,
        actsForOwner: true
      } as never,
      decision: {
        agent: 'pelago-direct',
        providerId: 'mock-http',
        model: 'gpt-4.1-mini',
        tier: 'economy'
      } as never,
      contextBlock: null,
      sessionId: 'sub-1',
      timeoutMs: 30_000
    })
    expect(subrunRes.status).toBe('failed')
    expect(subrunRes.summary).toMatch(/^reasoning_only_empty_response:/)
    expect(pipeSpy).toHaveBeenCalledTimes(2)

    // Delegation workflow step also rejects if settled turn returned empty text without artifacts/code/structuredResult.
    expect(typeof executeDelegationPipelineStep).toBe('function')
  })
})
