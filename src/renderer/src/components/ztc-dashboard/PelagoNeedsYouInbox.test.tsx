// @vitest-environment happy-dom
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import {
  consumePelagoOrgRailNavigation,
  usePendingPelagoOrgRailNavigation
} from '../pelago-org/pelago-org-rail-navigation'

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() }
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
  decidePelagoProposal: vi.fn()
}))

import { sensitiveReadProposal } from '../pelago-org/pelago-approval-fixture'
import { decidePelagoProposal } from '../pelago-org/pelago-org-client'
import { PelagoNeedsYouInbox } from './PelagoNeedsYouInbox'

beforeEach(() => {
  vi.clearAllMocks()
  const { result } = renderHook(() => usePendingPelagoOrgRailNavigation())
  if (result.current) {
    consumePelagoOrgRailNavigation(result.current.nonce)
  }
})

afterEach(() => {
  cleanup()
})

describe('PelagoNeedsYouInbox approvals rail navigation & localized proposal display (G-01 & G-05)', () => {
  it('renders distinct localized proposal titles without raw action keys and routes Inspect straight to Org approvals tab', () => {
    const onNavigateSection = vi.fn()
    const orgState = {
      pendingProposals: [
        {
          proposalId: 'prop-soul',
          actorBotId: 'chief-1',
          actorBotName: 'Chief',
          authorizedByBotId: null,
          delegationId: null,
          action: 'shared_soul.set',
          targetId: 'global',
          summary: 'Update shared global bot instructions (SOUL.md)',
          reason: null,
          payloadJson: JSON.stringify({ text: '# Quality Bar\nAlways verify claims' }),
          status: 'pending',
          decisionNote: null,
          decidedAt: null,
          createdAt: 200,
          updatedAt: 200
        },
        {
          proposalId: 'prop-defaults',
          actorBotId: 'chief-1',
          actorBotName: 'Chief',
          authorizedByBotId: null,
          delegationId: null,
          action: 'shared_defaults.set',
          targetId: 'global',
          summary: 'Update shared global bot defaults',
          reason: null,
          payloadJson: JSON.stringify({ defaults: { chiefGroupTriage: true } }),
          status: 'pending',
          decisionNote: null,
          decidedAt: null,
          createdAt: 190,
          updatedAt: 190
        }
      ],
      delegations: [
        {
          delegationId: 'del-esc-1',
          batchId: null,
          parentDelegationId: null,
          issuerBotId: null,
          issuerSessionId: null,
          assigneeBotId: 'bot-dev',
          assigneeSessionId: null,
          title: 'Deploy checkout hotfix',
          body: 'Fix bug',
          acceptanceCriteria: null,
          notifyPolicy: 'each',
          grantScopes: [],
          status: 'escalated',
          autoCaptured: false,
          depth: 1,
          revisionCount: 0,
          maxRevisions: 3,
          timeoutMs: 600_000,
          stallNotifiedAt: null,
          summary: null,
          resultJson: null,
          lastError: 'Needs prod credential',
          feedback: null,
          lastActivityAt: 100,
          createdAt: 100,
          updatedAt: 150,
          settledAt: 150
        }
      ]
    } as unknown as PelagoOrgStateSnapshot

    const navHook = renderHook(() => usePendingPelagoOrgRailNavigation())

    render(
      <PelagoNeedsYouInbox
        hostId={LOCAL_EXECUTION_HOST_ID}
        bots={[]}
        orgState={orgState}
        target={{ kind: 'local' }}
        refreshSeq={0}
        onNavigateSection={onNavigateSection}
        onRefreshOrg={vi.fn(async () => {})}
      />
    )

    // Proposal titles are distinct and never leak raw action keys like `shared_soul.set` or `shared_defaults.set`.
    expect(screen.getByText('Update Shared SOUL · Quality Bar')).toBeTruthy()
    expect(screen.getByText('Update Shared Defaults · chiefGroupTriage')).toBeTruthy()
    expect(screen.queryByText(/shared_soul\.set/)).toBeNull()
    expect(screen.queryByText(/shared_defaults\.set/)).toBeNull()

    // A task opens its whole record here; the organization page is one press further.
    fireEvent.click(screen.getByText('Deploy checkout hotfix'))
    const dialog = screen.getByRole('dialog', { name: 'Deploy checkout hotfix' })
    expect(dialog.textContent).toContain('Needs prod credential')
    expect(onNavigateSection).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Show on the organization page' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onNavigateSection).toHaveBeenCalledWith('org')
    expect(navHook.result.current).toEqual(
      expect.objectContaining({ tab: 'approvals', focus: 'delegations' })
    )

    // Clicking proposal row targets Org `approvals` rail tab focused on `proposals`.
    fireEvent.click(screen.getByText('Update Shared SOUL · Quality Bar'))
    expect(navHook.result.current).toEqual(
      expect.objectContaining({ tab: 'approvals', focus: 'proposals' })
    )
  })
})

describe('PelagoNeedsYouInbox whole-matter approval', () => {
  it('sends the matter scope from the main button and none from the single one', async () => {
    const command = {
      ...sensitiveReadProposal(),
      action: 'exec.shell' as const,
      targetId: 'npm test',
      payloadJson: JSON.stringify({ kind: 'exec_approval', command: 'npm test', matterScope: 'work' })
    }
    render(
      <PelagoNeedsYouInbox
        hostId={LOCAL_EXECUTION_HOST_ID}
        bots={[]}
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the inbox reads only these lists.
        orgState={{ pendingProposals: [command], delegations: [] } as never}
        target={{ kind: 'local' }}
        refreshSeq={0}
        onNavigateSection={vi.fn()}
        onRefreshOrg={vi.fn(async () => {})}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Approve this matter' }))
    await waitFor(() => expect(decidePelagoProposal).toHaveBeenCalledTimes(1))
    expect(vi.mocked(decidePelagoProposal).mock.calls[0]![0]).toMatchObject({
      decision: 'approved',
      scope: 'matter'
    })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Just this once' }).hasAttribute('disabled')).toBe(false)
    )
    fireEvent.click(screen.getByRole('button', { name: 'Just this once' }))
    await waitFor(() => expect(decidePelagoProposal).toHaveBeenCalledTimes(2))
    expect(vi.mocked(decidePelagoProposal).mock.calls[1]![0]).not.toHaveProperty('scope')
  })
})

describe('PelagoNeedsYouInbox memory sheet', () => {
  it('sends the owner to the full list instead of approving notes that are not shown here', () => {
    const onNavigateSection = vi.fn()
    const sheet = {
      ...sensitiveReadProposal(),
      action: 'department.memory.set' as const,
      targetId: 'dept-1',
      payloadJson: JSON.stringify({
        source: 'combat_memory_consolidation',
        op: 'append',
        name: 'Web',
        notes: [{ text: 'Ship on Mondays' }, { text: 'Use the short logo' }]
      })
    }
    render(
      <PelagoNeedsYouInbox
        hostId={LOCAL_EXECUTION_HOST_ID}
        bots={[]}
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the inbox reads only these lists.
        orgState={{ pendingProposals: [sheet], delegations: [] } as never}
        target={{ kind: 'local' }}
        refreshSeq={0}
        onNavigateSection={onNavigateSection}
        onRefreshOrg={vi.fn(async () => {})}
      />
    )
    expect(
      screen.getByText('Ops Lead suggests saving work experience to the memory of Web (2)')
    ).toBeTruthy()
    expect(screen.getByText('Ship on Mondays · Use the short logo')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Read and choose' }))
    expect(onNavigateSection).toHaveBeenCalledWith('org')
  })
})
