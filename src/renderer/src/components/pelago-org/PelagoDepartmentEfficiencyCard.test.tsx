// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: async () => {
    throw new Error('older host')
  }
}))
vi.mock('./pelago-org-display', () => ({
  departmentAccentBarClass: () => 'bg-primary',
  usePelagoOrgTerminology: () => ({ departmentLabel: 'Department' })
}))

import { computeDepartmentEfficiency } from './pelago-department-efficiency'
import { PelagoDepartmentEfficiencyCard } from './PelagoDepartmentEfficiencyCard'
import { resetTaskTalliesForTests, talliesOfTasks } from './pelago-task-tallies-store'

const DEPARTMENTS: PelagoDepartmentRecord[] = [
  {
    deptId: 'dept-ops',
    name: 'Operations',
    kind: 'department',
    kindLabel: null,
    parentDeptId: null,
    headBotId: 'bot-lead',
    linkedGroupId: null,
    autoSyncChannel: false,
    charter: '',
    accentToken: 'chart-1',
    sortOrder: 1,
    createdAt: 1,
    updatedAt: 1
  }
]

const BOTS = [
  { id: 'bot-chief', name: 'Chief', hostId: 'local', org: { role: 'chief' } },
  { id: 'bot-lead', name: 'Ops Lead', hostId: 'local', org: { departmentId: 'dept-ops' } }
] as unknown as Bot[]

function makeDelegation(
  id: string,
  status: PelagoDelegationRecord['status'],
  overrides: Partial<PelagoDelegationRecord> = {}
): PelagoDelegationRecord {
  return {
    delegationId: id,
    batchId: null,
    parentDelegationId: null,
    issuerBotId: null,
    issuerSessionId: null,
    assigneeBotId: 'bot-lead',
    assigneeSessionId: null,
    title: `Task ${id}`,
    body: 'Body',
    acceptanceCriteria: null,
    notifyPolicy: 'each',
    grantScopes: [],
    status,
    autoCaptured: false,
    depth: 0,
    revisionCount: 0,
    maxRevisions: 2,
    timeoutMs: 60_000,
    stallNotifiedAt: null,
    summary: null,
    resultJson: null,
    lastError: null,
    feedback: null,
    lastActivityAt: 1_000,
    createdAt: 1_000,
    updatedAt: 2_000,
    settledAt: status === 'accepted' ? 61_000 : null,
    ...overrides
  }
}

afterEach(() => {
  cleanup()
  resetTaskTalliesForTests()
})

describe('computeDepartmentEfficiency & PelagoDepartmentEfficiencyCard submitted review separation', () => {
  it('separates submitted tasks from active and distinguishes owner-reviewed vs manager-reviewed tasks while keeping totals exact', () => {
    const delegations: PelagoDelegationRecord[] = [
      ...Array.from({ length: 26 }, (_, idx) => makeDelegation(`acc-${idx}`, 'accepted')),
      makeDelegation('stalled-1', 'stalled'),
      makeDelegation('mgr-sub-1', 'submitted', { issuerBotId: 'bot-chief', assigneeBotId: 'bot-lead' }),
      makeDelegation('own-sub-1', 'submitted', { issuerBotId: null, assigneeBotId: 'bot-chief' }),
      makeDelegation('own-sub-2', 'submitted', { issuerBotId: null, assigneeBotId: 'bot-chief' }),
      makeDelegation('own-sub-3', 'submitted', { issuerBotId: null, assigneeBotId: 'bot-chief' }),
      makeDelegation('canceled-1', 'canceled')
    ]

    const summary = computeDepartmentEfficiency(
      DEPARTMENTS,
      BOTS,
      talliesOfTasks(delegations),
      'Unassigned'
    )
    expect(summary.total).toBe(31)
    expect(summary.accepted).toBe(26)
    expect(summary.submitted).toBe(4)
    expect(summary.submittedForOwner).toBe(3)
    expect(summary.active).toBe(0)
    expect(summary.stalled).toBe(1)
    expect(summary.failed).toBe(0)
    expect(
      summary.accepted + summary.submitted + summary.active + summary.stalled + summary.failed
    ).toBe(summary.total)

    const opsRow = summary.rows.find((r) => r.id === 'dept-ops')!
    expect(opsRow.total).toBe(28)
    expect(opsRow.submitted).toBe(1)
    expect(opsRow.submittedForOwner).toBe(0)
    expect(opsRow.active).toBe(0)
    expect(opsRow.accepted + opsRow.submitted + opsRow.active + opsRow.stalled + opsRow.failed).toBe(
      opsRow.total
    )

    const unassignedRow = summary.rows.find((r) => r.isUnassigned)!
    expect(unassignedRow.total).toBe(3)
    expect(unassignedRow.submitted).toBe(3)
    expect(unassignedRow.submittedForOwner).toBe(3)
    expect(unassignedRow.active).toBe(0)
  })

  it('shows Waiting for your review when submitted tasks wait for the owner and Awaiting review when reviewed by a manager', () => {
    const ownerOnly = [
      makeDelegation('o-1', 'submitted', { issuerBotId: null, assigneeBotId: 'bot-lead' }),
      makeDelegation('a-1', 'in_progress', { assigneeBotId: 'bot-lead' })
    ]
    const first = render(
      <PelagoDepartmentEfficiencyCard
        hostId="local"
        target={{ kind: 'local' }}
        departments={DEPARTMENTS}
        bots={BOTS}
        delegations={ownerOnly}
      />
    )
    const submittedKpi = first.container.querySelector('[data-efficiency-kpi="submitted"]')!
    const activeKpi = first.container.querySelector('[data-efficiency-kpi="active"]')!
    expect(submittedKpi.textContent).toContain('Waiting for your review')
    expect(submittedKpi.textContent).toContain('1')
    expect(activeKpi.textContent).toContain('1')
    expect(screen.getByText('1 awaiting your review')).toBeTruthy()
    expect(first.container.querySelector('rect[data-segment="submitted"]')).not.toBeNull()
    expect(first.container.querySelector('rect[data-segment="active"]')).not.toBeNull()
    first.unmount()

    // Manager-only submitted task: never tells the owner it waits for them.
    const managerOnly = [
      makeDelegation('m-1', 'submitted', { issuerBotId: 'bot-chief', assigneeBotId: 'bot-lead' })
    ]
    const second = render(
      <PelagoDepartmentEfficiencyCard
        hostId="local"
        target={{ kind: 'local' }}
        departments={DEPARTMENTS}
        bots={BOTS}
        delegations={managerOnly}
      />
    )
    const mgrKpi = second.container.querySelector('[data-efficiency-kpi="submitted"]')!
    expect(mgrKpi.textContent).toContain('Awaiting review')
    expect(mgrKpi.textContent).not.toContain('Waiting for your review')
    expect(screen.getByText('1 awaiting review')).toBeTruthy()
    second.unmount()

    // Mixed owner + manager submitted tasks: shows combined total + owner sub-count and per-row labels.
    const mixed = [
      makeDelegation('o-1', 'submitted', { issuerBotId: null, assigneeBotId: 'bot-chief' }),
      makeDelegation('m-1', 'submitted', { issuerBotId: 'bot-chief', assigneeBotId: 'bot-lead' }),
      makeDelegation('d-1', 'accepted', { assigneeBotId: 'bot-lead' })
    ]
    const third = render(
      <PelagoDepartmentEfficiencyCard
        hostId="local"
        target={{ kind: 'local' }}
        departments={DEPARTMENTS}
        bots={BOTS}
        delegations={mixed}
      />
    )
    const mixedKpi = third.container.querySelector('[data-efficiency-kpi="submitted"]')!
    expect(mixedKpi.textContent).toContain('Awaiting review')
    expect(mixedKpi.textContent).toContain('2')
    expect(mixedKpi.textContent).toContain('1 for you')
    expect(screen.getByText('1 awaiting your review')).toBeTruthy()
    expect(screen.getByText('1 awaiting review')).toBeTruthy()
  })
})
