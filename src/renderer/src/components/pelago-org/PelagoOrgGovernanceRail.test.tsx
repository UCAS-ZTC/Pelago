// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type {
  PelagoGovernanceAuditRecord,
  PelagoGovernanceProposalRecord
} from '../../../../shared/ztc-bots/pelago-governance-contract'

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() }
}))
vi.mock('./pelago-org-client', () => ({
  actOnPelagoDelegationRpc: vi.fn(),
  decidePelagoProposal: vi.fn(),
  rollbackPelagoAudit: vi.fn()
}))
vi.mock('./pelago-delegation-session-open', () => ({
  openDelegationAssigneeSession: vi.fn()
}))
vi.mock('./PelagoModelFinopsCard', () => ({
  PelagoModelFinopsCard: () => null
}))

import { PelagoOrgGovernanceRail } from './PelagoOrgGovernanceRail'

afterEach(() => {
  cleanup()
})

function makeAudit(index: number): PelagoGovernanceAuditRecord {
  return {
    auditId: `A-${index}`,
    actorKind: 'bot',
    actorBotId: 'chief-1',
    actorBotName: 'Chief',
    authorizedByBotId: null,
    delegationId: null,
    action: 'department.upsert',
    targetId: `dept-${index}`,
    summary: `Blueprint audit entry ${index}`,
    reason: null,
    beforeJson: null,
    afterJson: JSON.stringify({ deptId: `dept-${index}` }),
    rolledBackAt: null,
    createdAt: 1_700_000_000_000 + index
  }
}

function makeEscalatedDelegation(): PelagoDelegationRecord {
  return {
    delegationId: 'D-ESC-1',
    batchId: null,
    expectedCount: null,
    parentDelegationId: null,
    issuerBotId: null,
    issuerSessionId: null,
    assigneeBotId: 'dev-1',
    assigneeSessionId: 'sess-dev-1',
    title: 'Escalated release blocker',
    body: 'Needs founder decision on API quota',
    acceptanceCriteria: null,
    notifyPolicy: 'each',
    grantScopes: [],
    depth: 0,
    status: 'escalated',
    autoCaptured: false,
    revisionCount: 0,
    maxRevisions: 3,
    timeoutMs: 900_000,
    stallNotifiedAt: null,
    summary: null,
    resultJson: null,
    lastError: 'Waiting for founder intervention',
    feedback: null,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_500,
    lastActivityAt: 1_700_000_000_500,
    settledAt: null
  }
}

function makeProposal(): PelagoGovernanceProposalRecord {
  return {
    proposalId: 'P-1',
    actorBotId: 'chief-1',
    actorBotName: 'Chief',
    authorizedByBotId: null,
    delegationId: null,
    action: 'shared_soul.set',
    targetId: 'global',
    summary: 'Update shared SOUL',
    reason: null,
    payloadJson: JSON.stringify({ text: '# Charter' }),
    status: 'pending',
    decisionNote: null,
    decidedAt: null,
    createdAt: 1_700_000_000_000
  }
}

describe('PelagoOrgGovernanceRail approvals tab ordering (V22-04)', () => {
  it('places compact empty proposals and active escalated delegations BEFORE the read-only audit log', () => {
    const audits = Array.from({ length: 7 }, (_, i) => makeAudit(i + 1))
    const escalated = makeEscalatedDelegation()
    const bots = [{ id: 'dev-1', name: 'Alice', hostId: 'local' }] as unknown as Bot[]
    const { container } = render(
      <PelagoOrgGovernanceRail
        hostId="local"
        target={{ kind: 'local' }}
        hostOffline={false}
        orgState={null}
        isCompanyDesk
        activeTab="approvals"
        refreshSeq={0}
        finops={null}
        bots={bots}
        botNameById={new Map([['dev-1', 'Alice']])}
        departments={[]}
        pendingProposals={[]}
        recentAudits={audits}
        delegations={[escalated]}
        activeDelegations={1}
        onRefresh={vi.fn(async () => {})}
        onFinopsMutated={vi.fn()}
      />
    )

    const proposalsSection = container.querySelector('[data-pelago-rail-section="proposals"]')
    const delegationsSection = container.querySelector('[data-pelago-rail-section="delegations"]')
    const auditSection = container.querySelector('[data-pelago-rail-section="audit"]')

    expect(proposalsSection).not.toBeNull()
    expect(delegationsSection).not.toBeNull()
    expect(auditSection).not.toBeNull()

    // Empty proposals uses compact 1-line strip, not the bulky empty card.
    expect(proposalsSection?.querySelector('[data-pelago-proposals-empty-strip]')).not.toBeNull()
    // Escalated delegation sits inside delegationsSection.
    expect(delegationsSection?.textContent).toContain('Escalated release blocker')
    // Read-only audit log sits inside auditSection.
    expect(auditSection?.textContent).toContain('Changes by employees (can be undone)')
    expect(auditSection?.textContent).toContain('7')

    // Strict DOM order: proposals -> delegations -> audit.
    expect(
      Boolean(
        proposalsSection!.compareDocumentPosition(delegationsSection!) &
          Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true)
    expect(
      Boolean(
        delegationsSection!.compareDocumentPosition(auditSection!) &
          Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true)
  })

  it('renders full proposals card at the top when pending proposals exist, still before delegations and audit', () => {
    const audits = Array.from({ length: 7 }, (_, i) => makeAudit(i + 1))
    const escalated = makeEscalatedDelegation()
    const { container } = render(
      <PelagoOrgGovernanceRail
        hostId="local"
        target={{ kind: 'local' }}
        hostOffline={false}
        orgState={null}
        isCompanyDesk
        activeTab="approvals"
        refreshSeq={0}
        finops={null}
        bots={[]}
        botNameById={new Map([['dev-1', 'Alice']])}
        departments={[]}
        pendingProposals={[makeProposal()]}
        recentAudits={audits}
        delegations={[escalated]}
        activeDelegations={1}
        onRefresh={vi.fn(async () => {})}
        onFinopsMutated={vi.fn()}
      />
    )

    const proposalsSection = container.querySelector('[data-pelago-rail-section="proposals"]')
    const delegationsSection = container.querySelector('[data-pelago-rail-section="delegations"]')
    const auditSection = container.querySelector('[data-pelago-rail-section="audit"]')

    expect(proposalsSection?.querySelector('[data-pelago-proposals-empty-strip]')).toBeNull()
    expect(screen.getByText('Waiting for your approval')).toBeTruthy()
    expect(
      Boolean(
        proposalsSection!.compareDocumentPosition(delegationsSection!) &
          Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true)
    expect(
      Boolean(
        delegationsSection!.compareDocumentPosition(auditSection!) &
          Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true)
  })
})
