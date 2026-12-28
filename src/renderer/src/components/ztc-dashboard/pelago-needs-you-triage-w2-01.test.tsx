// @vitest-environment happy-dom
// UI tests for W2-01 3-tier Needs-You inbox: HEARTBEAT_OK fold, Ctrl/Cmd+Shift+S Settle-All preserving attention, and Snooze.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import { resetPelagoTriageStoreForTests } from './pelago-triage-snooze-store'

const toastSuccess = vi.fn()
const toastError = vi.fn()

vi.mock('sonner', () => ({
  toast: { success: (...args: unknown[]) => toastSuccess(...args), error: (...args: unknown[]) => toastError(...args) }
}))
vi.mock('@/components/dashboard/snapshot/useLiveDashboardSnapshot', () => ({
  useLiveDashboardSnapshot: () => ({ cards: [] })
}))
vi.mock('@/components/activity/inbox/use-live-access-requests', () => ({
  useLiveAccessRequests: () => []
}))
vi.mock('@/lib/bots-changed-window-event', () => ({
  onBotsChanged: () => () => {}
}))
vi.mock('@/lib/bot-catalog', () => ({
  openBotHomeTab: vi.fn()
}))
vi.mock('@/lib/bot-access-requests', () => ({
  reviewAccessRequest: vi.fn()
}))
vi.mock('@/components/dashboard/navigation/reveal-dashboard-agent', () => ({
  revealDashboardAgent: vi.fn(() => true)
}))
vi.mock('../pelago-org/pelago-org-client', () => ({
  actOnPelagoDelegationRpc: vi.fn(),
  decidePelagoProposal: vi.fn(),
  resolveExternalCliAskRpc: vi.fn()
}))

import { PelagoNeedsYouInbox } from './PelagoNeedsYouInbox'
import {
  filterPelagoCards,
  isQuietHeartbeatBriefingCard,
  readerCardTags
} from './pelago-dashboard-card-filter'
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'

function makeOrgState(): PelagoOrgStateSnapshot {
  return {
    pendingProposals: [
      {
        proposalId: 'prop-1',
        actorBotId: 'chief-1',
        actorBotName: 'Chief',
        authorizedByBotId: null,
        delegationId: null,
        action: 'shared_soul.set',
        targetId: 'global',
        summary: 'Approve production deploy policy',
        reason: null,
        payloadJson: JSON.stringify({ text: 'policy' }),
        status: 'pending',
        decisionNote: null,
        decidedAt: null,
        createdAt: 500,
        updatedAt: 500
      }
    ],
    delegations: [
      {
        delegationId: 'del-update',
        batchId: null,
        parentDelegationId: null,
        issuerBotId: null,
        issuerSessionId: null,
        assigneeBotId: 'bot-1',
        assigneeSessionId: null,
        title: 'Weekly growth brief',
        body: 'Summarize metrics',
        acceptanceCriteria: null,
        notifyPolicy: 'each',
        grantScopes: [],
        status: 'submitted',
        autoCaptured: false,
        depth: 1,
        revisionCount: 0,
        maxRevisions: 3,
        timeoutMs: 600_000,
        stallNotifiedAt: null,
        summary: 'Heads up: Conversion rose 12% after onboarding polish...',
        resultJson: null,
        lastError: null,
        feedback: null,
        lastActivityAt: 400,
        createdAt: 400,
        updatedAt: 400,
        settledAt: null
      },
      {
        delegationId: 'del-heartbeat',
        batchId: null,
        parentDelegationId: null,
        issuerBotId: null,
        issuerSessionId: null,
        assigneeBotId: 'bot-1',
        assigneeSessionId: null,
        title: 'Hourly health patrol',
        body: 'Check uptime',
        acceptanceCriteria: null,
        notifyPolicy: 'each',
        grantScopes: [],
        status: 'submitted',
        autoCaptured: false,
        depth: 1,
        revisionCount: 0,
        maxRevisions: 3,
        timeoutMs: 600_000,
        stallNotifiedAt: null,
        summary: 'HEARTBEAT_OK',
        resultJson: null,
        lastError: null,
        feedback: null,
        lastActivityAt: 300,
        createdAt: 300,
        updatedAt: 300,
        settledAt: null
      }
    ]
  } as unknown as PelagoOrgStateSnapshot
}

const bots: Bot[] = [
  {
    id: 'bot-1',
    hostId: LOCAL_EXECUTION_HOST_ID,
    name: 'OpsBot',
    agent: 'pelago-direct',
    paused: false
  } as unknown as Bot
]

beforeEach(() => {
  vi.clearAllMocks()
  resetPelagoTriageStoreForTests()
})

afterEach(() => {
  cleanup()
  resetPelagoTriageStoreForTests()
})

describe('PelagoNeedsYouInbox W2-01 3-tier triage', () => {
  it('suppresses HEARTBEAT_OK into the auto-archived quiet fold and renders tidyGist on updates', () => {
    const { container } = render(
      <PelagoNeedsYouInbox
        hostId={LOCAL_EXECUTION_HOST_ID}
        bots={bots}
        orgState={makeOrgState()}
        target={{ kind: 'local' }}
        refreshSeq={0}
        onNavigateSection={vi.fn()}
        onRefreshOrg={vi.fn(async () => {})}
      />
    )

    // Attention approval + non-quiet update are visible; HEARTBEAT_OK is archived into quiet fold.
    expect(container.querySelectorAll('[data-pelago-needs-you-tier="attention"]')).toHaveLength(1)
    expect(container.querySelectorAll('[data-pelago-needs-you-tier="items"]')).toHaveLength(1)
    expect(screen.getByText('Weekly growth brief')).toBeTruthy()
    expect(screen.getByText(/Conversion rose 12% after onboarding polish/)).toBeTruthy()
    expect(screen.queryByText('Hourly health patrol')).toBeNull()
    expect(container.querySelector('[data-pelago-triage-quiet-fold]')).toBeTruthy()

    // Expanding quiet fold lets founder inspect archived heartbeat patrols on demand.
    fireEvent.click(container.querySelector('[data-pelago-triage-quiet-toggle]')!)
    expect(screen.getByText(/Hourly health patrol/)).toBeTruthy()
  })

  it('Ctrl+Shift+S Settle-All clears non-blocking items while strictly preserving attention decisions', () => {
    const { container } = render(
      <PelagoNeedsYouInbox
        hostId={LOCAL_EXECUTION_HOST_ID}
        bots={bots}
        orgState={makeOrgState()}
        target={{ kind: 'local' }}
        refreshSeq={0}
        onNavigateSection={vi.fn()}
        onRefreshOrg={vi.fn(async () => {})}
      />
    )

    expect(container.querySelectorAll('[data-pelago-needs-you-tier="items"]')).toHaveLength(1)
    fireEvent.keyDown(window, { key: 'S', ctrlKey: true, shiftKey: true })

    // Updates settled, attention decision untouched!
    expect(container.querySelectorAll('[data-pelago-needs-you-tier="items"]')).toHaveLength(0)
    expect(container.querySelectorAll('[data-pelago-needs-you-tier="attention"]')).toHaveLength(1)
    expect(toastSuccess).toHaveBeenCalled()
  })

  it('snoozes a regular deliverable update cleanly out of active attention', () => {
    const { container } = render(
      <PelagoNeedsYouInbox
        hostId={LOCAL_EXECUTION_HOST_ID}
        bots={bots}
        orgState={makeOrgState()}
        target={{ kind: 'local' }}
        refreshSeq={0}
        onNavigateSection={vi.fn()}
        onRefreshOrg={vi.fn(async () => {})}
      />
    )

    const snoozeBtn = container.querySelector('[data-pelago-triage-snooze="delegation:del-update"]')
    expect(snoozeBtn).toBeTruthy()
    fireEvent.click(snoozeBtn!)

    expect(screen.queryByText('Weekly growth brief')).toBeNull()
    expect(container.querySelectorAll('[data-pelago-needs-you-tier="attention"]')).toHaveLength(1)
  })

  it('hides unpinned HEARTBEAT_OK quiet briefing cards from the default briefing card list while keeping actionable and pinned cards', () => {
    const baseCard: ZtcCardRecord = {
      cardId: 'card-patrol',
      ownerBotId: 'bot-ops',
      title: '每小时例行巡检',
      subtitle: '待验收 · 巡检专员 已提交结论',
      status: 'ok',
      span: 1,
      tags: ['directive', 'briefing'],
      pinned: false,
      sortOrder: 0,
      version: 2,
      blocks: [{ type: 'markdown', content: 'HEARTBEAT_OK' }],
      actions: [],
      updatedByBotId: 'bot-ops',
      createdAt: 1,
      updatedAt: 2,
      expiresAt: null
    }
    const realCard: ZtcCardRecord = {
      ...baseCard,
      cardId: 'card-q3',
      title: 'Q3 竞品价格追踪汇报',
      blocks: [{ type: 'markdown', content: '已完成 Q3 竞品价格追踪对比表并同步至共享大脑。' }]
    }
    const pinnedPatrolCard: ZtcCardRecord = {
      ...baseCard,
      cardId: 'card-patrol-pinned',
      pinned: true
    }

    expect(isQuietHeartbeatBriefingCard(baseCard)).toBe(true)
    expect(isQuietHeartbeatBriefingCard(realCard)).toBe(false)
    expect(isQuietHeartbeatBriefingCard(pinnedPatrolCard)).toBe(false)

    const filtered = filterPelagoCards([baseCard, realCard, pinnedPatrolCard], 'all', null, '')
    expect(filtered.map((c) => c.cardId)).toEqual(['card-q3', 'card-patrol-pinned'])
  })
})

describe('card tags shown to the reader', () => {
  it('leaves out the tags Pelago writes for itself', () => {
    expect(readerCardTags(['directive', 'briefing', 'zero-token', 'sales'])).toEqual(['sales'])
  })
})
