// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import { sensitiveReadProposal } from './pelago-approval-fixture'

const mocks = vi.hoisted(() => ({
  pending: [] as unknown[],
  refresh: vi.fn(async () => undefined),
  decide: vi.fn(async () => ({}))
}))

vi.mock('./pelago-org-client', () => ({
  usePelagoOrgState: () => ({
    state: {
      pendingProposals: mocks.pending,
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
  mocks.pending = [
    waiting('p-here', 'chat-1', 'npm install dayjs'),
    waiting('p-elsewhere', 'chat-2', 'npm install lodash')
  ]
})
afterEach(cleanup)

describe('PelagoChatApprovals', () => {
  it('shows only what this chat waits for, and sends the answer from here', async () => {
    const { container } = render(
      <PelagoChatApprovals sessionId="chat-1" target={{ kind: 'local' }} />
    )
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

  it('takes no room when nothing waits in this chat', () => {
    const { container } = render(
      <PelagoChatApprovals sessionId="chat-3" target={{ kind: 'local' }} />
    )
    expect(container.innerHTML).toBe('')
  })
})
