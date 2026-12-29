// @vitest-environment happy-dom
// A tool an employee wants to save, on Home: where its password goes is read before anybody says yes.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { PelagoCompanyToolRequest } from '../../../../shared/ztc-bots/pelago-company-tool-request'
import { sensitiveReadProposal } from '../pelago-org/pelago-approval-fixture'
import { resetPelagoTriageStoreForTests } from './pelago-triage-snooze-store'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/components/dashboard/snapshot/useLiveDashboardSnapshot', () => ({
  useLiveDashboardSnapshot: () => ({ cards: [] })
}))
vi.mock('@/components/activity/inbox/use-live-access-requests', () => ({
  useLiveAccessRequests: () => []
}))
vi.mock('@/lib/bots-changed-window-event', () => ({ onBotsChanged: () => () => {} }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: async (_target: unknown, method: string) =>
    method === 'pelago.pipelines.drafts.list' ? { drafts: [] } : {}
}))
vi.mock('../pelago-org/pelago-org-client', () => ({
  actOnPelagoDelegationRpc: vi.fn(),
  decidePelagoProposal: vi.fn(async () => ({})),
  resolveExternalCliAskRpc: vi.fn()
}))

import { decidePelagoProposal } from '../pelago-org/pelago-org-client'
import { PelagoNeedsYouInbox } from './PelagoNeedsYouInbox'

const REQUEST: PelagoCompanyToolRequest = {
  kind: 'company_tool',
  draft: {
    kind: 'computer',
    name: 'Agent box',
    forWhom: { who: 'everyone' },
    host: '203.0.113.7',
    port: 22,
    user: 'agent',
    signIn: 'password',
    use: 'ask',
    secretRef: 'k3f9a2b7'
  },
  forWhomNames: [],
  secretGoesTo: '203.0.113.7',
  unknownHost: false,
  command: null,
  changes: null,
  sessionId: 'chat-1'
}

beforeEach(() => {
  vi.clearAllMocks()
  resetPelagoTriageStoreForTests()
})
afterEach(cleanup)

it('offers to look and decide or to refuse, but no yes at once', async () => {
  const proposal = sensitiveReadProposal({
    action: 'company_tool.save',
    targetId: 'Agent box',
    payloadJson: JSON.stringify(REQUEST)
  })
  render(
    <TooltipProvider>
      <PelagoNeedsYouInbox
        hostId="local"
        bots={[]}
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the inbox reads only these lists.
        orgState={{ pendingProposals: [proposal], delegations: [] } as never}
        target={{ kind: 'local' }}
        refreshSeq={0}
        bentoCompanion
        onNavigateSection={vi.fn()}
        onRefreshOrg={vi.fn(async () => {})}
      />
    </TooltipProvider>
  )
  const row = screen.getByText('Let the company use “Agent box”?').closest('li')!
  expect(row.textContent).toContain('Ops Lead \u00b7 Server \u00b7 203.0.113.7')
  expect(within(row).getByRole('button', { name: 'Look and decide' })).toBeTruthy()
  expect(within(row).queryByRole('button', { name: /Approve|Agree/ })).toBeNull()
  fireEvent.click(within(row).getByRole('button', { name: 'No' }))
  await waitFor(() =>
    expect(decidePelagoProposal).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'rejected' }),
      { kind: 'local' }
    )
  )
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Nothing was saved.'))
})
