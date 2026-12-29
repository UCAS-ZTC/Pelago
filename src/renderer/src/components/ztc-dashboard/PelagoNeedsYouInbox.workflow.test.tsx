// @vitest-environment happy-dom
// Workflows on Home: one to check, and one that stopped, each with answers that say what they do.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import { ADA, BEN, draft } from '../pelago-workflows/workflow-plan.test-fixture'
import { resetPelagoTriageStoreForTests } from './pelago-triage-snooze-store'

const host = vi.hoisted(() => ({
  drafts: [] as unknown[],
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() }
}))
vi.mock('sonner', () => ({ toast: host.toast }))
vi.mock('@/components/dashboard/snapshot/useLiveDashboardSnapshot', () => ({
  useLiveDashboardSnapshot: () => ({ cards: [] })
}))
vi.mock('@/components/activity/inbox/use-live-access-requests', () => ({
  useLiveAccessRequests: () => []
}))
vi.mock('@/lib/bots-changed-window-event', () => ({ onBotsChanged: () => () => {} }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: async (_target: unknown, method: string) =>
    method === 'pelago.pipelines.drafts.list' ? { drafts: host.drafts } : {}
}))
vi.mock('../pelago-org/pelago-org-client', () => ({
  actOnPelagoDelegationRpc: vi.fn(),
  decidePelagoProposal: vi.fn(async () => ({})),
  resolveExternalCliAskRpc: vi.fn()
}))

import { decidePelagoProposal } from '../pelago-org/pelago-org-client'
import { PelagoApprovalRequestRow } from '../pelago-org/PelagoApprovalRequestRow'
import { PelagoNeedsYouInbox } from './PelagoNeedsYouInbox'

function stopped(title: string, prompt: string): PelagoGovernanceProposalRecord {
  return {
    proposalId: 'P-1',
    actorBotId: 'system',
    actorBotName: 'Coffee news',
    action: 'pipeline.gate_approval',
    targetId: 'prun_99c987733a7242fc',
    summary: `${title}: ${prompt}`,
    payloadJson: JSON.stringify({ runId: 'prun_99c987733a7242fc', title, prompt }),
    reason: null,
    decisionNote: null,
    status: 'pending',
    delegationId: null,
    createdAt: 1
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the rows read only these fields.
  } as unknown as PelagoGovernanceProposalRecord
}
const failedCheck = stopped(
  'Write report (check & revise) exhausted 3 revisions',
  'Check did not pass: no news were found and there is no Word file JSON condition evaluated to false.'
)
const plannedStop = stopped('Approve "Write report"?', 'This step is ready for your approval.')

function show(proposals: PelagoGovernanceProposalRecord[] = []): void {
  render(
    <TooltipProvider>
      <PelagoNeedsYouInbox
        hostId="local"
        bots={[ADA, BEN]}
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the inbox reads only these lists.
        orgState={{ pendingProposals: proposals, delegations: [] } as never}
        target={{ kind: 'local' }}
        refreshSeq={0}
        bentoCompanion
        onNavigateSection={vi.fn()}
        onRefreshOrg={vi.fn(async () => {})}
      />
    </TooltipProvider>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  host.drafts = []
  resetPelagoTriageStoreForTests()
})
afterEach(cleanup)

describe('a proposed workflow on Home', () => {
  it('has a short row and its whole plan in a dialog', async () => {
    host.drafts = [draft()]
    show()
    const row = (await screen.findByText('New workflow to check: Coffee news')).closest('li')!
    expect(row.textContent).toMatch(/Ada · Every workday at .+ · 2 steps/)
    expect(within(row).queryByRole('button', { name: 'Approve' })).toBeNull()
    fireEvent.click(within(row).getByRole('button', { name: 'Read the plan' }))
    const dialog = screen.getByRole('dialog', { name: 'Coffee news' })
    expect(dialog.textContent).toContain('News means the last 24 hours')
    expect(within(dialog).getByRole('button', { name: 'Confirm and switch on' })).toBeTruthy()
  })
})

describe('a workflow that stopped', () => {
  it('says what stopped, why, and what each answer does after a failed check', async () => {
    show([failedCheck])
    const row = screen
      .getByText('The workflow “Coffee news” stopped and waits for you')
      .closest('li')!
    expect(row.textContent).toContain(
      'Checked 3 times, never passed: no news were found and there is no Word file'
    )
    expect(row.textContent).not.toMatch(/prun_|JSON/)
    expect(within(row).getByRole('button', { name: 'Stop this run' })).toBeTruthy()
    fireEvent.click(within(row).getByRole('button', { name: 'Use this version' }))
    await waitFor(() =>
      expect(decidePelagoProposal).toHaveBeenCalledWith(
        expect.objectContaining({ proposalId: 'P-1', decision: 'approved' }),
        { kind: 'local' }
      )
    )
    await waitFor(() =>
      expect(host.toast.success).toHaveBeenCalledWith('It goes on with this version.')
    )
  })

  it('has other answers for a stop that was planned', () => {
    show([plannedStop])
    expect(screen.getByRole('button', { name: 'Agree and go on' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Disagree and stop' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Use this version' })).toBeNull()
  })

  it('offers another try after a step did not use a tool it had to use', () => {
    show([
      stopped(
        'Count orders: tool not used',
        'The step "Count orders" was done twice without using the tool "shop" (list_orders). The last try failed: no access Approve to have it tried again, or reject to end the run.'
      )
    ])
    expect(screen.getByRole('button', { name: 'Try the step again' })).toBeTruthy()
    expect(
      screen.getByText('The step “Count orders” had to use "shop", but it did not work: no access')
    ).toBeTruthy()
  })

  it('says the same on the organization page', () => {
    render(
      <PelagoApprovalRequestRow
        item={failedCheck}
        taskTitle={null}
        canApproveMatter
        busyDecision={null}
        note=""
        onNoteChange={vi.fn()}
        onDecide={vi.fn()}
      />
    )
    const sheet = document.querySelector('[data-pelago-proposal-id="P-1"]')!
    expect(sheet.textContent).toContain('The workflow “Coffee news” stopped and waits for you')
    expect(sheet.textContent).toContain('no news were found')
    expect(sheet.textContent).toContain('The last version is used although the check did not pass')
    expect(sheet.textContent).not.toContain('prun_')
    expect(screen.getByRole('button', { name: 'Stop this run' })).toBeTruthy()
  })
})
