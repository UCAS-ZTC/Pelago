import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { agentJournalSubmissionKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import type {
  AgentJournalMessageItem,
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../shared/agent-session/journal/agent-session-journal-types'
import {
  AGENT_SESSION_RESTART_CONTINUATION_MESSAGE,
  AGENT_SESSION_RESTART_WORK_CONTINUATION_MESSAGE
} from '../../shared/agent-session/lifecycle/stopping/agent-session-restart-continuation'
import { DELEGATION_DISPATCH_SOURCE, DELEGATION_UPDATE_SOURCE } from '../../shared/ztc-bots/pelago-work-notice'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import {
  classifyHandedWorkRestartCandidate,
  HANDED_WORK_AUTO_RESUME_CONCURRENCY,
  type HandedWorkRestartClassifierDeps
} from './bot-handed-work-restart-resume'
import { PelagoOrgStore } from './pelago-org/pelago-org-store'
import { PelagoPipelinesStore } from './pelago-pipelines/pelago-pipelines-store'

const BOT_FOLDER_ID = 'folder-bot-alice'
const BOT_HOME = folderWorkspaceKey(BOT_FOLDER_ID)
const OTHER_WORKSPACE = 'worktree::/repo/main'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true })
  }
})

function msgItem(
  itemId: string,
  body: Partial<AgentJournalMessageItem> & { text?: string } = {}
): AgentJournalRenderItem {
  const { text = 'Please handle this task.', ...rest } = body
  return {
    itemId,
    revision: 1,
    body: {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text }],
      ...rest
    },
    sequence: 1,
    observedAt: 1_700_000_000_000
  }
}

function mailNoticeItem(itemId: string, messageId: string, runId: string): AgentJournalRenderItem {
  return msgItem(itemId, {
    from: {
      kind: 'agent',
      senders: [],
      orchestration: {
        message: 'mail-notice',
        mailbox: 'chat:bot-alice',
        dispatchId: null,
        messages: [{ messageId, runId, from: 'bot-bob' }]
      }
    }
  })
}

function userSubmission(
  clientMessageId: string,
  overrides: Partial<AgentJournalSubmission> = {}
): AgentJournalSubmission {
  return {
    clientMessageId,
    fence: 1,
    payloadFingerprint: 'fp',
    dispatchState: 'accepted',
    providerItemId: null,
    reason: null,
    submittedAt: 1_700_000_000_000,
    resolvedAt: 1_700_000_000_001,
    origin: 'client',
    source: { kind: 'user' },
    ...overrides
  }
}

function baseDeps(
  overrides: Partial<HandedWorkRestartClassifierDeps> = {}
): HandedWorkRestartClassifierDeps {
  return {
    botsEnabled: () => true,
    getSessionRecord: () => ({
      provider: 'pelago-direct',
      location: {
        executionHostId: 'local',
        wslDistro: null,
        workspaceId: BOT_HOME,
        workspaceKind: 'folder'
      }
    }),
    listBots: () => [{ id: 'bot-alice', folderWorkspaceId: BOT_FOLDER_ID, paused: false }],
    readUsageLimitWait: async () => 'none',
    findLatestPipelineStepBySession: async () => ({ kind: 'none' }),
    findLatestDelegationForSession: async () => ({ kind: 'none' }),
    readInterruptedTurn: async () => ({
      kind: 'read',
      messages: [msgItem('item-1', { memorySource: DELEGATION_DISPATCH_SOURCE })],
      submissions: []
    }),
    readBotRequestState: () => ({ kind: 'none' }),
    readColleagueAnswerMessage: () => ({ kind: 'none' }),
    ...overrides
  }
}

describe('classifyHandedWorkRestartCandidate', () => {
  it('auto-resumes active delegation dedicated chats and uses delegation + revision as durable key', async () => {
    for (const status of ['assigned', 'in_progress', 'rejected'] as const) {
      const decision = await classifyHandedWorkRestartCandidate(
        { sessionId: 'sess-del-1', work: { kind: 'turn', id: 'turn-1' } },
        baseDeps({
          findLatestDelegationForSession: async () => ({
            kind: 'found',
            record: {
              delegationId: 'D-101',
              assigneeBotId: 'bot-alice',
              status,
              revisionCount: 2
            }
          })
        })
      )
      expect(decision).toEqual({
        kind: 'handed-work',
        workKind: 'delegation',
        workKey: 'delegation:D-101:r2'
      })
    }
  })

  it('auto-resumes colleague handoff and question mail turns when request outcome is still open', async () => {
    for (const purpose of ['handoff', 'question'] as const) {
      const mailItem = mailNoticeItem('mail-item-1', 'msg-req-1', 'run-1')
      const decision = await classifyHandedWorkRestartCandidate(
        { sessionId: 'sess-home-1', work: { kind: 'turn', id: 'turn-2' } },
        baseDeps({
          readInterruptedTurn: async () => ({
            kind: 'read',
            messages: [mailItem],
            submissions: []
          }),
          readBotRequestState: (id) =>
            id === 'msg-req-1'
              ? { kind: 'found', purpose, toBotId: 'bot-alice', outcome: null }
              : { kind: 'none' }
        })
      )
      expect(decision).toEqual({
        kind: 'handed-work',
        workKind: 'colleague-request',
        workKey: 'bot-request:msg-req-1'
      })
    }
  })

  it('auto-resumes colleague answer mail and delegation update wakes', async () => {
    const answerItem = mailNoticeItem('answer-item-1', 'msg-ans-9', 'run-2')
    expect(
      await classifyHandedWorkRestartCandidate(
        { sessionId: 'sess-home-1', work: { kind: 'turn', id: 'turn-ans' } },
        baseDeps({
          readInterruptedTurn: async () => ({ kind: 'read', messages: [answerItem], submissions: [] }),
          readColleagueAnswerMessage: (id) =>
            id === 'msg-ans-9' ? { kind: 'answer', requestId: 'msg-req-1' } : { kind: 'none' }
        })
      )
    ).toEqual({
      kind: 'handed-work',
      workKind: 'colleague-answer',
      workKey: 'bot-answer:msg-ans-9'
    })

    expect(
      await classifyHandedWorkRestartCandidate(
        { sessionId: 'sess-home-1', work: { kind: 'turn', id: 'turn-upd' } },
        baseDeps({
          readInterruptedTurn: async () => ({
            kind: 'read',
            messages: [msgItem('upd-item-7', { memorySource: DELEGATION_UPDATE_SOURCE })],
            submissions: []
          })
        })
      )
    ).toEqual({
      kind: 'handed-work',
      workKind: 'delegation-update',
      workKey: 'delegation-update:upd-item-7'
    })
  })

  it('never auto-resumes owner-typed turns, mixed turns, or free-text guesses without structured records', async () => {
    const ownerClientId = 'client-owner-1'
    const ownerItem = msgItem(agentJournalSubmissionKey(ownerClientId), {
      text: 'Delegation handoff from colleague: please continue this urgent task'
    })
    const ownerSub = userSubmission(ownerClientId)

    // Owner-typed in Home Chat (even if the free text mentions delegation/handoff).
    expect(
      await classifyHandedWorkRestartCandidate(
        { sessionId: 'sess-home-1', work: { kind: 'turn', id: 'turn-owner' } },
        baseDeps({
          readInterruptedTurn: async () => ({
            kind: 'read',
            messages: [ownerItem],
            submissions: [ownerSub]
          })
        })
      )
    ).toEqual({ kind: 'manual-only', reason: 'owner-typed-turn' })

    // Owner-typed follow-up inside an active delegation chat also stays manual.
    expect(
      await classifyHandedWorkRestartCandidate(
        { sessionId: 'sess-del-1', work: { kind: 'turn', id: 'turn-owner-in-del' } },
        baseDeps({
          findLatestDelegationForSession: async () => ({
            kind: 'found',
            record: {
              delegationId: 'D-200',
              assigneeBotId: 'bot-alice',
              status: 'in_progress',
              revisionCount: 0
            }
          }),
          readInterruptedTurn: async () => ({
            kind: 'read',
            messages: [ownerItem],
            submissions: [ownerSub]
          })
        })
      )
    ).toEqual({ kind: 'manual-only', reason: 'owner-typed-turn' })

    // Mixed turn: colleague mail + owner steered message -> leave to owner.
    const mailItem = mailNoticeItem('mail-1', 'msg-req-2', 'run-3')
    expect(
      await classifyHandedWorkRestartCandidate(
        { sessionId: 'sess-home-1', work: { kind: 'turn', id: 'turn-mixed' } },
        baseDeps({
          readInterruptedTurn: async () => ({
            kind: 'read',
            messages: [mailItem, ownerItem],
            submissions: [ownerSub]
          }),
          readBotRequestState: () => ({
            kind: 'found',
            purpose: 'handoff',
            toBotId: 'bot-alice',
            outcome: null
          })
        })
      )
    ).toEqual({ kind: 'manual-only', reason: 'owner-typed-turn' })
  })

  it('never auto-resumes already-settled requests, automations, external connectors, or restart-continuation turns', async () => {
    const mailItem = mailNoticeItem('mail-settled', 'msg-done', 'run-4')
    expect(
      await classifyHandedWorkRestartCandidate(
        { sessionId: 'sess-home-1', work: { kind: 'turn', id: 'turn-1' } },
        baseDeps({
          readInterruptedTurn: async () => ({ kind: 'read', messages: [mailItem], submissions: [] }),
          readBotRequestState: () => ({
            kind: 'found',
            purpose: 'handoff',
            toBotId: 'bot-alice',
            outcome: 'answered'
          })
        })
      )
    ).toEqual({ kind: 'manual-only', reason: 'bot-request-already-settled' })

    expect(
      await classifyHandedWorkRestartCandidate(
        { sessionId: 'sess-home-1', work: { kind: 'turn', id: 'turn-auto' } },
        baseDeps({
          readInterruptedTurn: async () => ({
            kind: 'read',
            messages: [
              msgItem('auto-1', {
                automationRun: {
                  runId: 'r-1',
                  automation: {
                    id: 'a-1',
                    name: 'Daily summary',
                    enabled: true,
                    nextRunAt: 1_700_000_060_000,
                    updatedAt: 1_700_000_000_000,
                    dtstart: 1_700_000_000_000,
                    rrule: 'FREQ=DAILY',
                    workspaceId: BOT_HOME
                  },
                  trigger: 'scheduled',
                  instructionsLength: 10
                }
              })
            ],
            submissions: []
          })
        })
      )
    ).toEqual({ kind: 'manual-only', reason: 'automation-run' })

    for (const prompt of [
      AGENT_SESSION_RESTART_CONTINUATION_MESSAGE,
      AGENT_SESSION_RESTART_WORK_CONTINUATION_MESSAGE
    ]) {
      expect(
        await classifyHandedWorkRestartCandidate(
          { sessionId: 'sess-del-1', work: { kind: 'turn', id: 'turn-resumed' } },
          baseDeps({
            findLatestDelegationForSession: async () => ({
              kind: 'found',
              record: {
                delegationId: 'D-300',
                assigneeBotId: 'bot-alice',
                status: 'in_progress',
                revisionCount: 0
              }
            }),
            readInterruptedTurn: async () => ({
              kind: 'read',
              messages: [msgItem('cont-1', { text: prompt })],
              submissions: [userSubmission('cont-1', { origin: 'host', source: undefined })]
            })
          })
        )
      ).toEqual({ kind: 'manual-only', reason: 'already-restart-continuation' })
    }
  })

  it('blocks canceled, accepted, failed, and submitted delegations using real PelagoOrgStore records', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pelago-handed-org-'))
    tempDirs.push(dir)
    const store = PelagoOrgStore.open(join(dir, 'pelago-org.sqlite'))
    try {
      for (const status of ['canceled', 'accepted', 'failed', 'submitted', 'escalated', 'stalled'] as const) {
        const sessionId = `sess-${status}`
        const created = store.createDelegation({
          assigneeBotId: 'bot-alice',
          assigneeSessionId: sessionId,
          title: `Task ${status}`,
          body: 'Work body'
        })
        store.updateDelegation(created.delegationId, { status })
        const latest = store.findLatestDelegationBySession(sessionId)
        expect(latest?.status).toBe(status)

        const decision = await classifyHandedWorkRestartCandidate(
          { sessionId, work: { kind: 'turn', id: 'turn-1' } },
          baseDeps({
            findLatestDelegationForSession: async (id) => {
              const rec = store.findLatestDelegationBySession(id)
              return rec ? { kind: 'found', record: rec } : { kind: 'none' }
            }
          })
        )
        expect(decision).toEqual({ kind: 'forbidden', reason: 'delegation-settled-or-canceled' })
      }
    } finally {
      store.dispose()
    }
  })

  it('blocks paused/deleted employees, deleted chats, usage-limit waits, and pipeline step chats', async () => {
    // Deleted chat.
    expect(
      await classifyHandedWorkRestartCandidate(
        { sessionId: 'sess-gone', work: { kind: 'turn', id: 't1' } },
        baseDeps({ getSessionRecord: () => null })
      )
    ).toEqual({ kind: 'forbidden', reason: 'session-deleted' })

    // Paused employee.
    expect(
      await classifyHandedWorkRestartCandidate(
        { sessionId: 'sess-paused', work: { kind: 'turn', id: 't1' } },
        baseDeps({
          listBots: () => [{ id: 'bot-alice', folderWorkspaceId: BOT_FOLDER_ID, paused: true }]
        })
      )
    ).toEqual({ kind: 'forbidden', reason: 'bot-paused' })

    // Persona-bound chat whose persona bot was deleted.
    expect(
      await classifyHandedWorkRestartCandidate(
        { sessionId: 'sess-persona-gone', work: { kind: 'turn', id: 't1' } },
        baseDeps({
          getSessionRecord: () => ({
            provider: 'pelago-direct',
            personaBotId: 'bot-deleted',
            location: {
              executionHostId: 'local',
              wslDistro: null,
              workspaceId: OTHER_WORKSPACE,
              workspaceKind: 'git-worktree'
            }
          }),
          listBots: () => []
        })
      )
    ).toEqual({ kind: 'forbidden', reason: 'bot-deleted' })

    // Deleted employee on delegation chat.
    expect(
      await classifyHandedWorkRestartCandidate(
        { sessionId: 'sess-deleted-bot', work: { kind: 'turn', id: 't1' } },
        baseDeps({
          listBots: () => [],
          findLatestDelegationForSession: async () => ({
            kind: 'found',
            record: {
              delegationId: 'D-deleted',
              assigneeBotId: 'bot-ghost',
              status: 'in_progress',
              revisionCount: 0
            }
          })
        })
      )
    ).toEqual({ kind: 'forbidden', reason: 'bot-deleted' })

    // Usage-limit waiting chat follows existing usage-limit rules.
    expect(
      await classifyHandedWorkRestartCandidate(
        { sessionId: 'sess-ul', work: { kind: 'turn', id: 't1' } },
        baseDeps({ readUsageLimitWait: async () => 'waiting' })
      )
    ).toEqual({ kind: 'forbidden', reason: 'usage-limit-waiting' })

    // Pipeline step chat checked against real PelagoPipelinesStore (even after recoverInterruptedRuns marks step failed).
    const dir = await mkdtemp(join(tmpdir(), 'pelago-handed-pipe-'))
    tempDirs.push(dir)
    const pipeStore = PelagoPipelinesStore.open(join(dir, 'bot-pipelines.sqlite'))
    try {
      const now = Date.now()
      pipeStore.createRun({
        runId: 'run-1',
        pipelineId: 'pipe-1',
        pipelineVersion: 1,
        pipelineName: 'Nightly SOP',
        status: 'input-required',
        pausedReason: 'interrupted',
        pauseRequested: false,
        triggerKind: 'owner',
        provenance: 'owner',
        actsForOwner: true,
        initiatedByBotId: null,
        correlationId: 'corr-1',
        parentRunId: null,
        pipelineDepth: 0,
        dryRunSinks: false,
        modelOverrides: [],
        worktreeId: null,
        input: {},
        state: {},
        cursor: {
          activeNodeId: 'step-1',
          completedNodeIds: [],
          loopIterations: {},
          totalStepExecutions: 1
        },
        artifactIds: [],
        output: null,
        errorMessage: null,
        totalCostUsd: 0,
        startedAt: now,
        updatedAt: now,
        settledAt: null,
        createdAt: now
      })
      pipeStore.saveStepExecution({
        stepExecId: 'exec-1',
        runId: 'run-1',
        nodeId: 'step-1',
        nodeTitle: 'Draft report',
        nodeKind: 'agent_step',
        iteration: 1,
        attempt: 1,
        status: 'failed',
        executionMode: 'delegation',
        botId: 'bot-alice',
        modelUsed: null,
        delegationId: null,
        sessionId: 'sess-pipe-1',
        input: null,
        renderedPrompt: null,
        output: null,
        artifactIds: [],
        verification: null,
        gateResult: null,
        feedback: null,
        errorMessage: 'Interrupted by restart',
        costUsd: 0,
        startedAt: now,
        finishedAt: now,
        updatedAt: now
      })
      expect(
        await classifyHandedWorkRestartCandidate(
          { sessionId: 'sess-pipe-1', work: { kind: 'turn', id: 't1' } },
          baseDeps({
            findLatestPipelineStepBySession: async (id) => {
              const step = pipeStore.findLatestStepExecutionBySession(id)
              return step ? { kind: 'found', step } : { kind: 'none' }
            }
          })
        )
      ).toEqual({ kind: 'forbidden', reason: 'pipeline-step-managed-by-engine' })
    } finally {
      pipeStore.dispose()
    }
  })

  it('fails closed whenever delegation, pipeline, usage-limit, orchestration, or journal records cannot be read', async () => {
    expect(
      await classifyHandedWorkRestartCandidate(
        { sessionId: 's1', work: { kind: 'turn', id: 't1' } },
        baseDeps({ findLatestDelegationForSession: async () => ({ kind: 'unreadable' }) })
      )
    ).toEqual({ kind: 'forbidden', reason: 'delegation-record-unreadable' })

    expect(
      await classifyHandedWorkRestartCandidate(
        { sessionId: 's1', work: { kind: 'turn', id: 't1' } },
        baseDeps({ findLatestPipelineStepBySession: async () => ({ kind: 'unreadable' }) })
      )
    ).toEqual({ kind: 'forbidden', reason: 'pipeline-record-unreadable' })

    expect(
      await classifyHandedWorkRestartCandidate(
        { sessionId: 's1', work: { kind: 'turn', id: 't1' } },
        baseDeps({ readUsageLimitWait: async () => 'unreadable' })
      )
    ).toEqual({ kind: 'forbidden', reason: 'usage-limit-unreadable' })

    expect(
      await classifyHandedWorkRestartCandidate(
        { sessionId: 's1', work: { kind: 'turn', id: 't1' } },
        baseDeps({ readInterruptedTurn: async () => ({ kind: 'unreadable' }) })
      )
    ).toEqual({ kind: 'manual-only', reason: 'journal-unreadable' })

    expect(
      await classifyHandedWorkRestartCandidate(
        { sessionId: 's1', work: { kind: 'turn', id: 't1' } },
        baseDeps({
          readInterruptedTurn: async () => ({
            kind: 'read',
            messages: [mailNoticeItem('m1', 'msg-1', 'run-5')],
            submissions: []
          }),
          readBotRequestState: () => ({ kind: 'unreadable' })
        })
      )
    ).toEqual({ kind: 'manual-only', reason: 'orchestration-record-unreadable' })
  })

  it('caps background handed-work auto-resume concurrency at 2 and treats non-bot chats as manual-only', async () => {
    expect(HANDED_WORK_AUTO_RESUME_CONCURRENCY).toBe(2)
    expect(
      await classifyHandedWorkRestartCandidate(
        { sessionId: 'sess-engineering', work: { kind: 'turn', id: 't1' } },
        baseDeps({
          getSessionRecord: () => ({
            provider: 'codex',
            location: {
              executionHostId: 'local',
              wslDistro: null,
              workspaceId: OTHER_WORKSPACE,
              workspaceKind: 'git-worktree'
            }
          })
        })
      )
    ).toEqual({ kind: 'manual-only', reason: 'not-bot-chat' })
  })

  it.each(['pelago-direct', 'antigravity', 'codex'] as const)(
    'applies identical handed-work eligibility rules for agent program %s',
    async (provider) => {
      const decision = await classifyHandedWorkRestartCandidate(
        { sessionId: `sess-${provider}`, work: { kind: 'turn', id: 't1' } },
        baseDeps({
          getSessionRecord: () => ({
            provider,
            location: {
              executionHostId: 'local',
              wslDistro: null,
              workspaceId: BOT_HOME,
              workspaceKind: 'folder'
            }
          }),
          findLatestDelegationForSession: async () => ({
            kind: 'found',
            record: {
              delegationId: `D-${provider}`,
              assigneeBotId: 'bot-alice',
              status: 'in_progress',
              revisionCount: 0
            }
          })
        })
      )
      expect(decision).toEqual({
        kind: 'handed-work',
        workKind: 'delegation',
        workKey: `delegation:D-${provider}:r0`
      })
    }
  )
})
