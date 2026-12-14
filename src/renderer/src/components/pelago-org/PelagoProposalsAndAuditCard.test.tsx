// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoGovernanceAuditRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'

const rollbackMock = vi.fn()

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() }
}))
vi.mock('./pelago-org-client', () => ({
  decidePelagoProposal: vi.fn(),
  rollbackPelagoAudit: (...args: unknown[]) => rollbackMock(...args)
}))

import { canRollbackAuditEntry, PelagoProposalsAndAuditCard } from './PelagoProposalsAndAuditCard'

function makeAudit(
  overrides: Partial<PelagoGovernanceAuditRecord> = {}
): PelagoGovernanceAuditRecord {
  return {
    auditId: 'A-1',
    actorKind: 'bot',
    actorBotId: 'chief-1',
    actorBotName: 'Chief',
    authorizedByBotId: null,
    delegationId: null,
    action: 'bot.create',
    targetId: 'bot-new-1',
    summary: 'Created subordinate bot',
    reason: null,
    beforeJson: null,
    afterJson: JSON.stringify({ botId: 'bot-new-1', name: 'Worker' }),
    rolledBackAt: null,
    createdAt: 1_700_000_000_000,
    ...overrides
  }
}

beforeEach(() => {
  rollbackMock.mockReset()
  rollbackMock.mockResolvedValue({ audit: makeAudit({ rolledBackAt: Date.now() }) })
})

afterEach(() => {
  cleanup()
})

describe('PelagoProposalsAndAuditCard bot.create rollback visibility', () => {
  it('enables rollback for bot.create audits even when beforeJson is null and disables after rollback', () => {
    expect(canRollbackAuditEntry(makeAudit({ beforeJson: null }))).toBe(true)
    expect(canRollbackAuditEntry(makeAudit({ beforeJson: null, rolledBackAt: 1234 }))).toBe(false)
    expect(canRollbackAuditEntry(makeAudit({ action: 'bot.configure', beforeJson: null }))).toBe(
      false
    )
    expect(
      canRollbackAuditEntry(
        makeAudit({ action: 'bot.configure', beforeJson: '{"agent":"claude"}' })
      )
    ).toBe(true)
  })

  it('renders and invokes the Rollback button for a bot.create audit entry with null beforeJson', async () => {
    const onChanged = vi.fn(async () => {})
    render(
      <PelagoProposalsAndAuditCard
        target={{ kind: 'local' }}
        proposals={[]}
        audits={[makeAudit({ beforeJson: null })]}
        onChanged={onChanged}
      />
    )
    const btn = screen.getByRole('button', { name: /Rollback/i })
    fireEvent.click(btn)
    expect(rollbackMock).toHaveBeenCalledWith('A-1', { kind: 'local' })
  })
})
