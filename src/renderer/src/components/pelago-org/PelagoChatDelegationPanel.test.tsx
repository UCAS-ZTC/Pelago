// @vitest-environment happy-dom
// UI tests for chat delegation Q&A / active progress cards and Needs-You question rows.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDelegationQuestionRecord } from '../../../../shared/ztc-bots/pelago-delegation-question-contract'
import { buildDelegationQuestionInboxItems } from '../ztc-dashboard/pelago-needs-you-inbox-filter'
import { PelagoNeedsYouQuestionRow } from '../ztc-dashboard/PelagoNeedsYouQuestionRow'

const mocks = vi.hoisted(() => ({
  questions: [] as PelagoDelegationQuestionRecord[],
  delegations: [] as PelagoDelegationRecord[],
  refresh: vi.fn(async () => undefined),
  answerRpc: vi.fn(async () => ({
    ok: true,
    taskEnded: false,
    question: {} as PelagoDelegationQuestionRecord,
    message: 'Answer delivered.'
  }))
}))

vi.mock('./pelago-org-client', () => ({
  usePelagoOrgState: () => ({
    state: {
      tree: [
        {
          botId: 'chief',
          name: 'Chief',
          children: [{ botId: 'analyst', name: 'Analyst', children: [] }]
        }
      ],
      delegations: mocks.delegations,
      pendingDelegationQuestions: mocks.questions
    },
    refresh: mocks.refresh
  }),
  answerPelagoDelegationQuestionRpc: mocks.answerRpc
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() }
}))

import { PelagoChatDelegationPanel } from './PelagoChatDelegationPanel'

function sampleQuestion(
  overrides: Partial<PelagoDelegationQuestionRecord> = {}
): PelagoDelegationQuestionRecord {
  return {
    questionId: 'Q-1122334455667788',
    direction: 'upward',
    sourceKind: 'delegation',
    delegationId: 'D-aabbccdd11223344',
    pipelineRunId: null,
    pipelineStepId: null,
    taskTitle: 'Quarterly pricing summary',
    askerBotId: 'analyst',
    askerSessionId: 'sess-analyst-1',
    questionText: 'Should the sheet show USD or RMB?',
    questionNorm: 'shouldthesheetshowusdormb',
    options: ['USD', 'RMB'],
    readExternalContent: false,
    status: 'open',
    currentTargetBotId: null,
    currentTargetSessionId: 'chat-owner-1',
    currentDelegationId: null,
    originOwnerSessionId: 'chat-owner-1',
    hopChain: [{ botId: null, sessionId: 'chat-owner-1', delegationId: null, askedAt: 1_000 }],
    targetAssignedAt: 1_000,
    ownerNotifiedAt: 1_000,
    answerText: null,
    answeredByBotId: null,
    answeredAt: null,
    answerReadExternalContent: false,
    closeReason: null,
    createdAt: 1_000,
    updatedAt: 1_000,
    ...overrides
  }
}

function sampleDelegation(
  overrides: Partial<PelagoDelegationRecord> = {}
): PelagoDelegationRecord {
  const now = Date.now()
  return {
    delegationId: 'D-aabbccdd11223344',
    batchId: null,
    parentDelegationId: null,
    issuerBotId: null,
    issuerSessionId: 'chat-owner-1',
    assigneeBotId: 'analyst',
    assigneeSessionId: 'sess-analyst-1',
    title: 'Quarterly pricing summary',
    body: 'Compare Q3 and Q4 prices.',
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
    lastActivityAt: now - 120_000,
    createdAt: now - 180_000,
    updatedAt: now - 120_000,
    settledAt: null,
    batchNotifiedAt: null,
    liveProgress: {
      note: 'Writing pricing-summary.xlsx',
      updatedAt: now - 60_000,
      source: 'tool_activity',
      elapsedMs: 180_000
    },
    ...overrides
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.questions = []
  mocks.delegations = []
})

afterEach(cleanup)

describe('PelagoChatDelegationPanel & PelagoNeedsYouQuestionRow', () => {
  it('renders owner questions with clickable options, external-content badge, and expandable task progress card without leaking raw IDs in main text', async () => {
    mocks.questions = [sampleQuestion({ readExternalContent: true })]
    // Distinct delegationId so the active task card is not deduplicated with the expanded question card.
    mocks.delegations = [sampleDelegation({ delegationId: 'D-2233445566778899' })]

    const { container } = render(
      <PelagoChatDelegationPanel sessionId="chat-owner-1" target={{ kind: 'local' }} />
    )

    expect(container.textContent).toContain('Analyst asks')
    expect(container.textContent).toContain('Should the sheet show USD or RMB?')
    expect(container.textContent).toContain('Includes external content')

    // Expand the collapsed tasks summary row to verify active task progress details.
    const toggle = container.querySelector('[data-pelago-chat-tasks-toggle]')
    expect(toggle).toBeTruthy()
    fireEvent.click(toggle!)

    expect(container.textContent).toContain('Writing pricing-summary.xlsx')
    expect(container.textContent).not.toContain('escalated')
    expect(container.textContent).not.toContain('stalled')
    expect(container.textContent).not.toContain('dlg_')

    // Main visible text outside <details> must not show raw Q-/D- IDs.
    const clone = container.cloneNode(true) as HTMLElement
    clone.querySelectorAll('details').forEach((el) => el.remove())
    expect(clone.textContent).not.toContain('Q-1122334455667788')
    expect(clone.textContent).not.toContain('D-2233445566778899')

    // Clicking an option button submits the answer immediately.
    fireEvent.click(screen.getByRole('button', { name: 'RMB' }))
    await waitFor(() => expect(mocks.answerRpc).toHaveBeenCalled())
    expect(mocks.answerRpc).toHaveBeenCalledWith(
      { questionId: 'Q-1122334455667788', text: 'RMB' },
      { kind: 'local' }
    )
    expect(mocks.refresh).toHaveBeenCalled()
  })

  it('builds Needs-You question items and lets the owner submit a custom text answer inline', async () => {
    const q = sampleQuestion({ options: [] })
    const items = buildDelegationQuestionInboxItems(
      [q],
      new Map([['analyst', 'Analyst']]),
      (_key, def) => def
    )
    expect(items).toHaveLength(1)
    expect(items[0]?.kind).toBe('delegation-question')
    expect(items[0]?.subtitle).toBe('Analyst · Should the sheet show USD or RMB?')

    const onAnswer = vi.fn(async () => true)
    render(
      <ul>
        <PelagoNeedsYouQuestionRow
          question={q}
          title={items[0]!.title}
          subtitle={items[0]!.subtitle}
          selected={false}
          busy={false}
          onFocusRow={vi.fn()}
          onActivate={vi.fn()}
          onAnswer={onAnswer}
        />
      </ul>
    )

    const input = screen.getByLabelText('Answer this question')
    fireEvent.change(input, { target: { value: 'Use USD for all rows' } })
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }))

    await waitFor(() =>
      expect(onAnswer).toHaveBeenCalledWith('Q-1122334455667788', 'Use USD for all rows')
    )
  })
})
