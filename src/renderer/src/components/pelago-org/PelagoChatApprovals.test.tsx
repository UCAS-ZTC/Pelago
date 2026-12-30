// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import { sensitiveReadProposal } from './pelago-approval-fixture'

const mocks = vi.hoisted(() => ({
  pending: [] as unknown[],
  withManager: [] as unknown[],
  refresh: vi.fn(async () => undefined),
  decide: vi.fn(async () => ({}))
}))

vi.mock('./pelago-org-client', () => ({
  usePelagoOrgState: () => ({
    state: {
      pendingProposals: mocks.pending,
      managerApprovals: mocks.withManager,
      tree: [{ botId: 'chief', name: 'Chief', children: [{ botId: 'lead', name: 'Site Lead', children: [] }] }],
      delegations: [{ delegationId: 'd-1', title: 'Weekly plan' }]
    },
    refresh: mocks.refresh
  }),
  decidePelagoProposal: mocks.decide
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

import { PelagoChatApprovals } from './PelagoChatApprovals'

function waiting(proposalId: string, sessionId: string, command: string): PelagoGovernanceProposalRecord {
  return sensitiveReadProposal({
    proposalId,
    delegationId: 'd-1',
    action: 'exec.shell',
    targetId: command,
    payloadJson: JSON.stringify({
      kind: 'exec_approval',
      action: 'exec.shell',
      toolName: 'run_shell',
      sessionId,
      command,
      matterScope: 'work',
      irreversible: true
    })
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.withManager = []
  mocks.pending = [
    waiting('p-here', 'chat-1', 'npm install dayjs'),
    waiting('p-elsewhere', 'chat-2', 'npm install lodash')
  ]
})
afterEach(cleanup)

describe('PelagoChatApprovals', () => {
  it('shows only what this chat waits for, and sends the answer from here', async () => {
    vi.useFakeTimers()
    let container: HTMLElement
    try {
      ;({ container } = render(
        <PelagoChatApprovals sessionId="chat-1" target={{ kind: 'local' }} />
      ))
      await act(async () => {
        vi.advanceTimersByTime(1_050)
      })
    } finally {
      vi.useRealTimers()
    }
    expect(screen.getByRole('group', { name: 'Waiting for your approval' })).toBeTruthy()
    expect(container.textContent).toContain('npm install dayjs')
    expect(container.textContent).toContain('Weekly plan')
    expect(container.textContent).not.toContain('lodash')
    fireEvent.click(screen.getByRole('button', { name: 'Approve this matter' }))
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled())
    expect(mocks.decide).toHaveBeenCalledWith(
      expect.objectContaining({ proposalId: 'p-here', decision: 'approved', scope: 'matter' }),
      { kind: 'local' }
    )
  })

  it('shows what a sub-agent of this chat waits for', () => {
    const asked = waiting('p-helper', 'helper-1', 'npm test')
    const payload = { ...JSON.parse(asked.payloadJson), mainSessionId: 'chat-1' }
    mocks.pending = [{ ...asked, payloadJson: JSON.stringify(payload) }]
    const { container } = render(
      <PelagoChatApprovals sessionId="chat-1" target={{ kind: 'local' }} />
    )
    expect(container.textContent).toContain('npm test')
  })

  it('offers no whole-matter answer away from the computer the employee works on', () => {
    render(
      <PelagoChatApprovals
        sessionId="chat-1"
        target={{ kind: 'environment', environmentId: 'office' }}
      />
    )
    expect(screen.queryByRole('button', { name: 'Approve this matter' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy()
  })

  it('says which manager is asked, and lets the owner answer first', async () => {
    mocks.pending = []
    mocks.withManager = [
      { ...waiting('p-lead', 'chat-1', 'npm run build'), approverBotId: 'lead' },
      { ...waiting('p-far', 'chat-2', 'npm run far'), approverBotId: 'lead' }
    ]
    vi.useFakeTimers()
    let container: HTMLElement
    try {
      ;({ container } = render(
        <PelagoChatApprovals sessionId="chat-1" target={{ kind: 'local' }} />
      ))
      expect(container.textContent).toContain('Waiting for Site Lead')
      expect(container.querySelectorAll('[data-pelago-manager-approval-id]')).toHaveLength(1)
      expect(screen.queryByRole('button', { name: 'Approve this matter' })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Answer it myself' }))
      expect(container.textContent).toContain('npm run build')
      await act(async () => {
        vi.advanceTimersByTime(1_050)
      })
    } finally {
      vi.useRealTimers()
    }
    fireEvent.click(screen.getByRole('button', { name: 'Just this once' }))
    await waitFor(() =>
      expect(mocks.decide).toHaveBeenCalledWith(
        expect.objectContaining({ proposalId: 'p-lead', decision: 'approved' }),
        { kind: 'local' }
      )
    )
  })

  it('takes no room when nothing waits in this chat', () => {
    const { container } = render(
      <PelagoChatApprovals sessionId="chat-3" target={{ kind: 'local' }} />
    )
    expect(container.innerHTML).toBe('')
  })
})
