// @vitest-environment happy-dom
// Standing approvals UI: third answer on sheets, 2-step confirmation, list & take-back, policy copy, and profile links.
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import type {
  PelagoStandingOffer,
  PelagoStandingPermission
} from '../../../../shared/ztc-bots/pelago-standing-permission'

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  decide: vi.fn(async (_input?: unknown) => ({})),
  saveGovernance: vi.fn(async () => ({})),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
}))

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  callRuntimeRpc: mocks.rpc
}))
vi.mock('sonner', () => ({ toast: mocks.toast }))
vi.mock('@/components/dashboard/snapshot/useLiveDashboardSnapshot', () => ({
  useLiveDashboardSnapshot: () => ({ cards: [] })
}))
vi.mock('@/components/activity/inbox/use-live-access-requests', () => ({
  useLiveAccessRequests: () => []
}))
vi.mock('@/lib/bot-catalog', () => ({ openBotHomeTab: vi.fn() }))
vi.mock('@/lib/bot-access-requests', () => ({ reviewAccessRequest: vi.fn() }))
vi.mock('@/components/dashboard/navigation/reveal-dashboard-agent', () => ({
  revealDashboardAgent: vi.fn(() => true)
}))
vi.mock('./pelago-org-client', () => ({
  actOnPelagoDelegationRpc: vi.fn(),
  decidePelagoProposal: mocks.decide,
  savePelagoGovernanceSettings: mocks.saveGovernance
}))

import { PelagoNeedsYouInbox } from '../ztc-dashboard/PelagoNeedsYouInbox'
import { PelagoApprovalRequestRow } from './PelagoApprovalRequestRow'
import { PelagoEmployeeStandingLink } from './PelagoEmployeeStandingLink'
import { PelagoGovernancePolicyCard } from './PelagoGovernancePolicyCard'
import { PelagoGovernancePolicySection } from './PelagoGovernancePolicySection'
import { PelagoStandingPermissionsCard } from './PelagoStandingPermissionsCard'
import { sensitiveReadProposal } from './pelago-approval-fixture'
import {
  consumePelagoOrgStandingNavigation,
  requestPelagoOrgStandingNavigation,
  usePendingPelagoOrgStandingNavigation
} from './pelago-org-rail-navigation'

function execProposal(
  action: PelagoGovernanceProposalRecord['action'],
  payload: Record<string, unknown>
): PelagoGovernanceProposalRecord {
  return sensitiveReadProposal({
    action,
    targetId: 'target',
    summary: 'Run action',
    reason: null,
    delegationId: null,
    payloadJson: JSON.stringify({ kind: 'exec_approval', action, ...payload })
  })
}

function makePermission(over: Partial<PelagoStandingPermission> = {}): PelagoStandingPermission {
  return {
    id: 'sp-1',
    bot: { id: 'bot-mei', name: 'Mei' },
    what: { kind: 'work' },
    createdAt: Date.UTC(2026, 11, 29, 10, 30, 0),
    lastUsedAt: Date.now() - 5 * 60_000,
    uses: 4,
    ...over
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.rpc.mockImplementation(async (_target: unknown, method: string) => {
    if (method === 'bots.standing.list') {
      return { permissions: [] }
    }
    return {}
  })
  const { result } = renderHook(() => usePendingPelagoOrgStandingNavigation())
  if (result.current) {
    consumePelagoOrgStandingNavigation(result.current.nonce)
  }
})

afterEach(cleanup)

describe('Third answer on approval sheets ("Don\'t ask about this again")', () => {
  it('hides the button when no offer exists or when away from the owner computer', () => {
    const offer: PelagoStandingOffer = { bot: { id: 'b1', name: 'Mei' }, what: { kind: 'work' } }
    render(
      <PelagoApprovalRequestRow
        item={execProposal('exec.shell', { command: 'npm test' })}
        taskTitle={null}
        canApproveMatter
        busyDecision={null}
        note=""
        onNoteChange={vi.fn()}
        onDecide={vi.fn()}
      />
    )
    expect(screen.queryByRole('button', { name: "Don't ask about this again" })).toBeNull()
    cleanup()

    render(
      <PelagoApprovalRequestRow
        item={execProposal('exec.shell', { command: 'npm test', matterScope: 'work', offer })}
        taskTitle={null}
        canApproveMatter={false}
        busyDecision={null}
        note=""
        onNoteChange={vi.fn()}
        onDecide={vi.fn()}
      />
    )
    expect(screen.queryByRole('button', { name: "Don't ask about this again" })).toBeNull()
  })

  it('requires inline confirmation before sending for_good, supports Cancel and Escape, and stays secondary', () => {
    const onDecide = vi.fn()
    const offer: PelagoStandingOffer = { bot: { id: 'b1', name: 'Mei' }, what: { kind: 'work' } }
    const { container } = render(
      <PelagoApprovalRequestRow
        item={execProposal('exec.shell', { command: 'npm test', matterScope: 'work', offer })}
        taskTitle={null}
        canApproveMatter
        busyDecision={null}
        note=""
        onNoteChange={vi.fn()}
        onDecide={onDecide}
      />
    )
    const buttons = screen.getAllByRole('button').map((b) => b.textContent)
    expect(buttons.indexOf('Approve this matter')).toBe(0)
    expect(buttons.indexOf("Don't ask about this again")).toBeGreaterThan(buttons.indexOf('Reject'))

    const trigger = screen.getByRole('button', { name: "Don't ask about this again" })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(trigger.className).toContain('max-w-full')
    expect(trigger.className).toContain('whitespace-normal')

    fireEvent.click(trigger)
    expect(onDecide).not.toHaveBeenCalled()
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const box = container.querySelector<HTMLElement>('[data-pelago-standing-confirm]')!
    expect(box).toBeTruthy()
    expect(box.className).toContain('w-full')
    expect(box.className).toContain('min-w-0')
    expect(box.textContent).toContain(
      'From now on, Mei can run commands and scripts in their own folder without asking.'
    )
    expect(box.textContent).toContain(
      'Sending things out, installing software, reading passwords, and deletes that cannot be undone still ask you, and so does work right after reading an outside web page or email.'
    )

    fireEvent.click(within(box).getByRole('button', { name: 'Keep asking' }))
    expect(onDecide).not.toHaveBeenCalled()
    expect(container.querySelector('[data-pelago-standing-confirm]')).toBeNull()

    fireEvent.click(trigger)
    const reopened = container.querySelector<HTMLElement>('[data-pelago-standing-confirm]')!
    fireEvent.keyDown(reopened, { key: 'Escape' })
    expect(onDecide).not.toHaveBeenCalled()
    expect(container.querySelector('[data-pelago-standing-confirm]')).toBeNull()

    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('button', { name: "Yes, don't ask again" }))
    expect(onDecide).toHaveBeenCalledTimes(1)
    expect(onDecide).toHaveBeenCalledWith('approved', 'for_good')
  })

  it.each([
    [
      'work for all employees',
      { bot: null, what: { kind: 'work' } } satisfies PelagoStandingOffer,
      'From now on, all employees can run commands and scripts in their own folders without asking.'
    ],
    [
      'one tool for all employees',
      {
        bot: null,
        what: { kind: 'tool', serverId: 's1', serverName: 'Linear', tool: 'create_issue' }
      } satisfies PelagoStandingOffer,
      'From now on, all employees can use “create_issue” in “Linear” without asking.'
    ],
    [
      'whole tool server for all employees',
      {
        bot: null,
        what: { kind: 'tool', serverId: 's1', serverName: 'Linear', tool: null }
      } satisfies PelagoStandingOffer,
      'From now on, all employees can use “Linear” without asking.'
    ],
    [
      'one tool for one employee',
      {
        bot: { id: 'b1', name: 'Mei' },
        what: { kind: 'tool', serverId: 's1', serverName: 'Linear', tool: 'create_issue' }
      } satisfies PelagoStandingOffer,
      'From now on, Mei can use “create_issue” in “Linear” without asking.'
    ],
    [
      'whole tool server for one employee',
      {
        bot: { id: 'b1', name: 'Mei' },
        what: { kind: 'tool', serverId: 's1', serverName: 'Linear', tool: null }
      } satisfies PelagoStandingOffer,
      'From now on, Mei can use “Linear” without asking.'
    ]
  ])('renders exact scope copy for %s', (_label, offer, expectedText) => {
    render(
      <PelagoApprovalRequestRow
        item={execProposal('exec.mcp_tool', { mcpServer: 'Linear', offer })}
        taskTitle={null}
        canApproveMatter
        busyDecision={null}
        note=""
        onNoteChange={vi.fn()}
        onDecide={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: "Don't ask about this again" }))
    expect(screen.getByRole('region', { name: 'Confirm allowing this without asking' }).textContent).toContain(
      expectedText
    )
  })

  it('works identically in Home Needs-You inbox and sends scope for_good after confirmation', async () => {
    const offer: PelagoStandingOffer = {
      bot: null,
      what: { kind: 'tool', serverId: 's1', serverName: 'Linear', tool: 'create_issue' }
    }
    const proposal = execProposal('exec.mcp_tool', {
      mcpServer: 'Linear',
      mcpTool: 'create_issue',
      matterScope: 'tool',
      offer
    })
    render(
      <PelagoNeedsYouInbox
        hostId={LOCAL_EXECUTION_HOST_ID}
        bots={[]}
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: inbox reads only these lists.
        orgState={{ pendingProposals: [proposal], delegations: [] } as never}
        target={{ kind: 'local' }}
        refreshSeq={0}
        onNavigateSection={vi.fn()}
        onRefreshOrg={vi.fn(async () => {})}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: "Don't ask about this again" }))
    expect(mocks.decide).not.toHaveBeenCalled()
    expect(
      screen.getByText('From now on, all employees can use “create_issue” in “Linear” without asking.')
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: "Yes, don't ask again" }))
    await waitFor(() => expect(mocks.decide).toHaveBeenCalledTimes(1))
    expect(mocks.decide.mock.calls[0]?.[0]).toMatchObject({
      proposalId: proposal.proposalId,
      decision: 'approved',
      scope: 'for_good'
    })
    await waitFor(() =>
      expect(mocks.toast.success).toHaveBeenCalledWith(
        'Approved. You will not be asked about this kind of thing again.'
      )
    )
  })
})

describe('Allowed without asking list ("你放行过的事")', () => {
  it('shows empty explanation when nothing is allowed and renders every kind with narrow layout classes', async () => {
    const { container } = render(<PelagoStandingPermissionsCard target={{ kind: 'local' }} />)
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith({ kind: 'local' }, 'bots.standing.list', {}))
    const trigger = screen.getByRole('button', { name: /Allowed without asking/ })
    expect(trigger.textContent).toContain('0')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')

    fireEvent.click(trigger)
    expect(
      screen.getByText(/When you choose “Don't ask about this again” on an approval/)
    ).toBeTruthy()
    expect(container.querySelector('[data-pelago-standing-permissions]')?.className).toContain(
      '@container/standing'
    )
    cleanup()

    const list: PelagoStandingPermission[] = [
      makePermission({ id: 'p-work', bot: { id: 'b1', name: 'Mei' }, what: { kind: 'work' }, uses: 3 }),
      makePermission({
        id: 'p-tool-one',
        bot: null,
        what: { kind: 'tool', serverId: 's1', serverName: 'Linear', tool: 'create_issue' },
        createdAt: null,
        lastUsedAt: null,
        uses: 0
      }),
      makePermission({
        id: 'p-tool-all',
        bot: null,
        what: { kind: 'tool', serverId: 's2', serverName: 'Box', tool: null },
        lastUsedAt: null,
        uses: 2
      }),
      makePermission({
        id: 'p-service',
        bot: null,
        what: { kind: 'service', entryId: 'v1', name: 'Exa', address: 'POST https://api.exa.ai/search' }
      }),
      makePermission({
        id: 'p-server',
        bot: null,
        what: { kind: 'server', entryId: 'v2', name: 'Agent box' }
      })
    ]
    mocks.rpc.mockResolvedValueOnce({ permissions: list })
    render(<PelagoStandingPermissionsCard target={{ kind: 'local' }} defaultOpen />)
    await waitFor(() => expect(screen.getByText('Run commands and scripts in their own folder')).toBeTruthy())

    expect(screen.getByRole('button', { name: /Allowed without asking/ }).textContent).toContain('5')
    expect(screen.getByText('Mei')).toBeTruthy()
    expect(screen.getAllByText('All employees')).toHaveLength(4)
    expect(screen.getByText('Use “create_issue” in “Linear”')).toBeTruthy()
    expect(screen.getByText('Use any tool in “Box”')).toBeTruthy()
    expect(screen.getByText('Call “Exa” (POST https://api.exa.ai/search)')).toBeTruthy()
    expect(screen.getByText('Work on server “Agent box”')).toBeTruthy()
    expect(screen.getByText('Allowed earlier')).toBeTruthy()
    expect(screen.getByText('Not used yet')).toBeTruthy()
    expect(screen.getByText('Used 2 times')).toBeTruthy()
    expect(screen.getAllByText(/Last used .+ · 3 times/)).toHaveLength(1)

    const workRow = document.querySelector<HTMLElement>('[data-pelago-standing-row="p-work"]')!
    expect(workRow.className).toContain('flex-col')
    expect(workRow.className).toContain('@[38rem]/standing:flex-row')
  })

  it('removes a row immediately on take-back with feedback, and keeps the row with error on failure', async () => {
    let serverList: PelagoStandingPermission[] = [
      makePermission({ id: 'p-1', bot: { id: 'b1', name: 'Mei' }, what: { kind: 'work' } }),
      makePermission({
        id: 'p-2',
        bot: null,
        what: { kind: 'tool', serverId: 's1', serverName: 'Box', tool: null }
      })
    ]
    mocks.rpc.mockImplementation(async (_target: unknown, method: string, params: { id?: string }) => {
      if (method === 'bots.standing.list') {
        return { permissions: serverList }
      }
      if (method === 'bots.standing.revoke' && params.id === 'p-1') {
        serverList = serverList.filter((item) => item.id !== 'p-1')
        return { ok: true }
      }
      if (method === 'bots.standing.revoke' && params.id === 'p-2') {
        throw new Error('Server busy')
      }
      return {}
    })

    render(<PelagoStandingPermissionsCard target={{ kind: 'local' }} defaultOpen />)
    await waitFor(() => expect(screen.getByText('Mei')).toBeTruthy())

    fireEvent.click(
      screen.getByRole('button', { name: 'Take back: Mei — Run commands and scripts in their own folder' })
    )
    await waitFor(() => expect(screen.queryByText('Mei')).toBeNull())
    expect(screen.getByRole('button', { name: /Allowed without asking/ }).textContent).toContain('1')
    expect(screen.getByRole('status').textContent).toContain(
      'Taken back. Pelago will ask you about this again.'
    )
    expect(mocks.toast.success).toHaveBeenCalledWith('Taken back. Pelago will ask you about this again.')

    fireEvent.click(
      screen.getByRole('button', { name: 'Take back: All employees — Use any tool in “Box”' })
    )
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Could not take this back. Please try again.'))
    expect(screen.getByText('Use any tool in “Box”')).toBeTruthy()
    expect(mocks.toast.error).toHaveBeenCalledWith('Could not take this back. Please try again.')
  })

  it('refreshes on botsChanged settings events and auto-opens on standing navigation request', async () => {
    let items: PelagoStandingPermission[] = []
    mocks.rpc.mockImplementation(async (_target: unknown, method: string) =>
      method === 'bots.standing.list' ? { permissions: items } : {}
    )
    const onOpenPolicy = vi.fn()
    render(
      <PelagoGovernancePolicySection
        expanded={false}
        onOpenPolicy={onOpenPolicy}
        target={{ kind: 'local' }}
        policy="balanced"
        timeoutMinutes={15}
        chiefGroupTriage
        onSaved={vi.fn(async () => {})}
      />
    )
    expect(document.querySelector('[data-pelago-standing-permissions]')).toBeNull()

    items = [makePermission({ id: 'p-live' })]
    act(() => requestPelagoOrgStandingNavigation())
    await waitFor(() => expect(onOpenPolicy).toHaveBeenCalledTimes(1))

    cleanup()
    render(
      <PelagoGovernancePolicySection
        expanded
        onOpenPolicy={onOpenPolicy}
        target={{ kind: 'local' }}
        policy="balanced"
        timeoutMinutes={15}
        chiefGroupTriage
        onSaved={vi.fn(async () => {})}
      />
    )
    await waitFor(() => {
      const btn = screen.getByRole('button', { name: /Allowed without asking/ })
      expect(btn.textContent).toContain('1')
      expect(btn.getAttribute('aria-expanded')).toBe('true')
    })

    items = [makePermission({ id: 'p-live' }), makePermission({ id: 'p-second', bot: null })]
    act(() => emitBotsChangedWindowEvent('local', { kinds: ['settings'] }))
    await waitFor(() => expect(screen.getByRole('button', { name: /Allowed without asking/ }).textContent).toContain('2'))
  })
})

describe('Governance policy copy & employee profile standing link', () => {
  it('shows updated concise descriptions for all three governance modes', () => {
    const { container } = render(
      <PelagoGovernancePolicyCard
        target={{ kind: 'local' }}
        policy="balanced"
        timeoutMinutes={15}
        chiefGroupTriage
        onSaved={vi.fn(async () => {})}
      />
    )
    const text = container.textContent ?? ''
    expect(text).toContain('looking things up with tools you registered')
    expect(text).toContain("Don't ask about this again")
    expect(text).toContain('follow the permission you set in the chat')
    expect(text).toContain('using outside tools (also just to look something up)')
  })

  it('hides the employee profile link when zero permissions apply and links when count > 0', async () => {
    mocks.rpc.mockResolvedValueOnce({
      permissions: [makePermission({ id: 'p-bob', bot: { id: 'bob', name: 'Bob' } })]
    })
    const onOpen = vi.fn()
    const { container } = render(
      <PelagoEmployeeStandingLink botId="mei" target={{ kind: 'local' }} onOpen={onOpen} />
    )
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalled())
    expect(container.querySelector('[data-pelago-employee-standing-link]')).toBeNull()
    cleanup()

    mocks.rpc.mockResolvedValueOnce({
      permissions: [
        makePermission({ id: 'p-mei', bot: { id: 'mei', name: 'Mei' } }),
        makePermission({ id: 'p-all', bot: null }),
        makePermission({ id: 'p-bob', bot: { id: 'bob', name: 'Bob' } })
      ]
    })
    render(<PelagoEmployeeStandingLink botId="mei" target={{ kind: 'local' }} onOpen={onOpen} />)
    const link = await screen.findByRole('button', { name: '2 allowed without asking' })
    fireEvent.click(link)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })
})
