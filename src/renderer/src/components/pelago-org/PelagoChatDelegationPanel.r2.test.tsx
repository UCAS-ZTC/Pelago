// @vitest-environment happy-dom
// Round 2 UI reproduction & regression tests for Items 13, 14, and 15.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  delegationBriefingCardId,
  type PelagoDelegationRecord
} from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDelegationQuestionRecord } from '../../../../shared/ztc-bots/pelago-delegation-question-contract'
import { PelagoHomeBentoSideStack } from '../ztc-dashboard/PelagoHomeBentoSideStack'
import { PelagoNeedsYouQuestionRow } from '../ztc-dashboard/PelagoNeedsYouQuestionRow'

const mocks = vi.hoisted(() => ({
  questions: [] as PelagoDelegationQuestionRecord[],
  delegations: [] as PelagoDelegationRecord[],
  pendingProposals: [] as unknown[],
  refresh: vi.fn(async () => undefined),
  answerRpc: vi.fn(),
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
  toastError: vi.fn()
}))

vi.mock('./pelago-org-client', () => ({
  usePelagoOrgState: () => ({
    state: {
      tree: [
        {
          botId: 'chief',
          name: 'Chief',
          children: [
            { botId: 'qa-lead', name: 'QA Lead', children: [] },
            { botId: 'analyst', name: 'Analyst', children: [] }
          ]
        }
      ],
      delegations: mocks.delegations,
      pendingDelegationQuestions: mocks.questions,
      pendingProposals: mocks.pendingProposals
    },
    refresh: mocks.refresh
  }),
  answerPelagoDelegationQuestionRpc: mocks.answerRpc
}))

vi.mock('./use-pelago-finops-preview', () => ({
  usePelagoFinopsPreview: () => ({ data: null, error: null }),
  computeFinopsTierShares: () => [],
  computeNormalizedBarWidths: () => [],
  FINOPS_TIER_FILL: {}
}))

vi.mock('sonner', () => ({
  toast: {
    success: mocks.toastSuccess,
    info: mocks.toastInfo,
    error: mocks.toastError
  }
}))

import { PelagoChatDelegationPanel } from './PelagoChatDelegationPanel'

function makeTask(idx: number, overrides: Partial<PelagoDelegationRecord> = {}): PelagoDelegationRecord {
  const now = Date.now()
  return {
    delegationId: `D-000000000000000${idx}`,
    batchId: null,
    parentDelegationId: null,
    issuerBotId: null,
    issuerSessionId: 'chat-owner-1',
    assigneeBotId: 'analyst',
    assigneeSessionId: `sess-analyst-${idx}`,
    title: `Task number ${idx}`,
    body: 'Work',
    acceptanceCriteria: null,
    notifyPolicy: 'each',
    grantScopes: [],
    status: 'in_progress',
    autoCaptured: false,
    depth: 1,
    revisionCount: 0,
    maxRevisions: 3,
    timeoutMs: 600_000,
    stallNotifiedAt: null,
    summary: null,
    resultJson: null,
    lastError: null,
    feedback: null,
    routing: null,
    lastActivityAt: now - 60_000,
    createdAt: now - 120_000,
    updatedAt: now - 60_000,
    settledAt: null,
    batchNotifiedAt: null,
    liveProgress: {
      note: `Editing file-${idx}.md`,
      updatedAt: now - 30_000,
      source: 'tool_activity',
      elapsedMs: 120_000
    },
    ...overrides
  }
}

function makeEscalatedQuestion(
  overrides: Partial<PelagoDelegationQuestionRecord> = {}
): PelagoDelegationQuestionRecord {
  const now = Date.now()
  return {
    questionId: 'Q-9988776655443322',
    direction: 'upward',
    sourceKind: 'delegation',
    delegationId: 'D-0000000000000001',
    pipelineRunId: null,
    pipelineStepId: null,
    taskTitle: 'Task number 1',
    askerBotId: 'analyst',
    askerSessionId: 'sess-analyst-1',
    questionText: 'Should we include archived SKUs?',
    questionNorm: 'shouldweincludedarchivedskus',
    options: ['Include', 'Exclude'],
    readExternalContent: false,
    status: 'open',
    currentTargetBotId: null,
    currentTargetSessionId: 'chat-owner-1',
    currentDelegationId: null,
    originOwnerSessionId: 'chat-owner-1',
    hopChain: [
      { botId: 'qa-lead', sessionId: 'sess-qa', delegationId: 'D-0000000000000001', askedAt: now - 12 * 60_000 },
      {
        botId: null,
        sessionId: 'chat-owner-1',
        delegationId: null,
        askedAt: now - 2 * 60_000,
        escalatedReason: 'timeout_10m'
      }
    ],
    targetAssignedAt: now - 2 * 60_000,
    ownerNotifiedAt: now - 2 * 60_000,
    answerText: null,
    answeredByBotId: null,
    answeredAt: null,
    answerReadExternalContent: false,
    closeReason: null,
    createdAt: now - 12 * 60_000,
    updatedAt: now - 2 * 60_000,
    ...overrides
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.questions = []
  mocks.delegations = []
  mocks.pendingProposals = []
})

afterEach(cleanup)

describe('Task K Round 2 UI reproductions (Items 13, 14, 15)', () => {
  it('Item 13: collapses active tasks into 1 summary line by default, keeps owner questions expanded, avoids duplicating tasks already shown as questions, and paginates at 5', () => {
    mocks.questions = [makeEscalatedQuestion()]
    mocks.delegations = [1, 2, 3, 4, 5, 6, 7].map((n) => makeTask(n))

    const { container } = render(
      <PelagoChatDelegationPanel sessionId="chat-owner-1" target={{ kind: 'local' }} />
    )

    // Owner question is ALWAYS expanded immediately.
    expect(container.querySelector('[data-pelago-chat-question="Q-9988776655443322"]')).toBeTruthy()

    // Active tasks are collapsed by default (0 task cards rendered until summary row is clicked!).
    expect(container.querySelectorAll('[data-pelago-chat-task-card]')).toHaveLength(0)

    // Summary row shows total count + waiting count + in-progress count.
    const toggle = container.querySelector('[data-pelago-chat-tasks-toggle]')
    expect(toggle).toBeTruthy()
    expect(toggle?.textContent).toContain('7')

    // Clicking toggle expands at most 5 tasks (and NEVER duplicates Task 1 already shown in the question card!).
    fireEvent.click(toggle!)
    const cards = container.querySelectorAll('[data-pelago-chat-task-card]')
    expect(cards).toHaveLength(5)
    expect(container.querySelector('[data-pelago-chat-task-card="D-0000000000000001"]')).toBeNull()

    // Clicking "Show all" reveals the remaining 6th non-duplicated task.
    fireEvent.click(screen.getByRole('button', { name: /show all/i }))
    expect(container.querySelectorAll('[data-pelago-chat-task-card]')).toHaveLength(6)
  })

  it('Item 14: when a question was already answered by someone else, shows an info toast with the existing answer instead of success', async () => {
    mocks.questions = [makeEscalatedQuestion()]
    mocks.answerRpc.mockResolvedValue({
      ok: false,
      alreadyAnswered: true,
      existingAnswerText: 'Exclude archived SKUs',
      question: makeEscalatedQuestion({ status: 'answered', answerText: 'Exclude archived SKUs' }),
      message: 'Already answered'
    })

    render(<PelagoChatDelegationPanel sessionId="chat-owner-1" target={{ kind: 'local' }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Include' }))

    await waitFor(() => expect(mocks.toastInfo).toHaveBeenCalled())
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(String(mocks.toastInfo.mock.calls[0]?.[0] ?? '')).toContain('Exclude archived SKUs')
  })

  it('Item 15: Needs-You question row displays who asked, which task, how long ago, and why it reached the owner', () => {
    const q = makeEscalatedQuestion()
    const { container } = render(
      <ul>
        <PelagoNeedsYouQuestionRow
          question={q}
          title="Task number 1"
          subtitle="Analyst · Should we include archived SKUs?"
          selected={false}
          busy={false}
          onFocusRow={vi.fn()}
          onActivate={vi.fn()}
          onAnswer={vi.fn(async () => true)}
        />
      </ul>
    )

    expect(container.textContent).toContain('Analyst')
    expect(container.textContent).toContain('Task number 1')
    expect(container.textContent).toMatch(/12\s*min/i)
    expect(container.textContent).toContain('did not reply within 10 minutes')
  })

  it('Item 13 (Home): PelagoHomeBentoSideStack skips delegations already rendered as directive-* briefing cards', () => {
    const t1 = makeTask(1)
    const t2 = makeTask(2)
    const briefingIds = new Set([delegationBriefingCardId(t1.delegationId)])
    const { container } = render(
      <PelagoHomeBentoSideStack
        hostId="local"
        target={{ kind: 'local' }}
        offline={false}
        bots={[
          {
            id: 'analyst',
            name: 'Analyst',
            hostId: 'local',
            folder: 'analyst',
            folderWorkspaceId: 'fw-analyst',
            agent: 'pelago-direct',
            avatar: null,
            chatSessionId: 'chat-analyst',
            paused: false,
            members: [],
            createdAt: 1,
            updatedAt: 1
          } as unknown as Parameters<typeof PelagoHomeBentoSideStack>[0]['bots'][number]
        ]}
        chiefBot={null}
        orgState={{
          tree: [],
          departments: [],
          delegations: [t1, t2],
          pendingProposals: [],
          pendingDelegationQuestions: []
        } as unknown as Parameters<typeof PelagoHomeBentoSideStack>[0]['orgState']}
        briefingCardIds={briefingIds}
        refreshSeq={0}
        layout="stack"
        onOpenOrg={vi.fn()}
        onOpenModelRegistry={vi.fn()}
      />
    )
    expect(container.querySelector(`[data-pelago-home-active-task="${t1.delegationId}"]`)).toBeNull()
    expect(container.querySelector(`[data-pelago-home-active-task="${t2.delegationId}"]`)).toBeTruthy()
  })

  it('Item 14 (deliveryFailed & deferredUntilResumed): shows truthful error or deferred info toast instead of success', async () => {
    mocks.questions = [makeEscalatedQuestion()]
    mocks.answerRpc.mockResolvedValueOnce({
      ok: false,
      deliveryFailed: true,
      question: makeEscalatedQuestion(),
      message: 'Session missing.'
    })

    render(<PelagoChatDelegationPanel sessionId="chat-owner-1" target={{ kind: 'local' }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Include' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled())
    expect(mocks.toastSuccess).not.toHaveBeenCalled()

    vi.clearAllMocks()
    mocks.answerRpc.mockResolvedValueOnce({
      ok: true,
      deferredUntilResumed: true,
      question: makeEscalatedQuestion({ status: 'answered', answerDeliveredAt: null }),
      message: 'Saved until resumed.'
    })
    fireEvent.click(screen.getByRole('button', { name: 'Exclude' }))
    await waitFor(() => expect(mocks.toastInfo).toHaveBeenCalled())
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })
})
