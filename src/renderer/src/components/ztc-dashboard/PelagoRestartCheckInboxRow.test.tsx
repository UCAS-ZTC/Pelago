// @vitest-environment happy-dom
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import {
  emptyPelagoRestartCheckReport,
  summarizePelagoRestartCheckCounts,
  type PelagoRestartCheckFinding,
  type PelagoRestartCheckReport
} from '../../../../shared/ztc-bots/pelago-restart-check-contract'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import {
  consumePelagoOrgRailNavigation,
  usePendingPelagoOrgRailNavigation
} from '../pelago-org/pelago-org-rail-navigation'

const {
  openEventRuleMock,
  openWorkflowMock,
  openBotAutomationMock,
  requestFocusPipelineRunMock,
  openSettingsTargetMock,
  openSettingsPageMock,
  callRuntimeRpcMock
} = vi.hoisted(() => ({
  openEventRuleMock: vi.fn(),
  openWorkflowMock: vi.fn(),
  openBotAutomationMock: vi.fn(),
  requestFocusPipelineRunMock: vi.fn(),
  openSettingsTargetMock: vi.fn(),
  openSettingsPageMock: vi.fn(),
  callRuntimeRpcMock: vi.fn(async () => emptyPelagoRestartCheckReport('clean', 100))
}))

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
vi.mock('@/components/automations/overview/automatic-work-requests', () => ({
  openEventRule: openEventRuleMock,
  openWorkflow: openWorkflowMock
}))
vi.mock('@/components/bots/bot-automation-open', () => ({
  openBotAutomation: openBotAutomationMock
}))
vi.mock('@/components/pelago-pipelines/pelago-pipeline-run-focus', () => ({
  requestFocusPipelineRun: requestFocusPipelineRunMock
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: callRuntimeRpcMock
}))
vi.mock('@/store/index', () => ({
  useAppStore: {
    getState: () => ({
      openSettingsTarget: openSettingsTargetMock,
      openSettingsPage: openSettingsPageMock
    })
  }
}))
vi.mock('../pelago-org/pelago-org-client', () => ({
  actOnPelagoDelegationRpc: vi.fn(),
  decidePelagoProposal: vi.fn()
}))

import { PelagoNeedsYouInbox } from './PelagoNeedsYouInbox'

function makeReport(findings: PelagoRestartCheckFinding[]): PelagoRestartCheckReport {
  return {
    checkedAt: 50_000,
    status: findings.length > 0 ? 'issues' : 'clean',
    findings,
    allFindings: findings,
    autoActions: [],
    skippedDatabases: [],
    counts: summarizePelagoRestartCheckCounts({ findings, allFindings: findings, autoActions: [] })
  }
}

function makeOrgState(restartCheck?: PelagoRestartCheckReport | null): PelagoOrgStateSnapshot {
  return {
    pendingProposals: [],
    delegations: [],
    ...(restartCheck !== undefined ? { restartCheck } : {})
  } as unknown as PelagoOrgStateSnapshot
}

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

describe('PelagoNeedsYouInbox post-restart self-check integration', () => {
  it('shows nothing on the Home inbox when the restart check is clean or absent', () => {
    const { container, rerender } = render(
      <PelagoNeedsYouInbox
        hostId={LOCAL_EXECUTION_HOST_ID}
        bots={[]}
        orgState={makeOrgState(emptyPelagoRestartCheckReport('clean', 100))}
        target={{ kind: 'local' }}
        refreshSeq={0}
        onNavigateSection={vi.fn()}
        onRefreshOrg={vi.fn(async () => {})}
      />
    )
    expect(container.querySelector('[data-pelago-restart-check-row]')).toBeNull()
    expect(screen.getByText(/All clear/)).toBeTruthy()

    rerender(
      <PelagoNeedsYouInbox
        hostId={LOCAL_EXECUTION_HOST_ID}
        bots={[]}
        orgState={makeOrgState(null)}
        target={{ kind: 'local' }}
        refreshSeq={0}
        onNavigateSection={vi.fn()}
        onRefreshOrg={vi.fn(async () => {})}
      />
    )
    expect(container.querySelector('[data-pelago-restart-check-row]')).toBeNull()
  })

  it('merges findings into one expandable Needs-You item, keeps jargon in Details, navigates directly, and dismisses per item', async () => {
    const onNavigateSection = vi.fn()
    const onRefreshOrg = vi.fn(async () => {})
    const findings: PelagoRestartCheckFinding[] = [
      {
        id: 'ref:event_rule:r1:route:rt1:employee',
        fingerprint: 'fp-rule-1',
        category: 'broken_reference',
        kind: 'event_rule_missing_employee',
        subjectName: 'Failure Triage',
        actionTarget: { kind: 'event_rule', ruleId: 'r1' },
        technicalDetail: 'rule=r1 route=rt1 target=bot-gone',
        detectedAt: 50_000
      },
      {
        id: 'stuck:workflow_run:run-9',
        fingerprint: 'fp-run-9',
        category: 'stuck_work',
        kind: 'stuck_workflow_run',
        subjectName: 'Nightly Release',
        actionTarget: { kind: 'workflow', pipelineId: 'pipe-9', runId: 'run-9' },
        technicalDetail: 'run=run-9 pipeline=pipe-9 status=working',
        detectedAt: 50_000
      },
      {
        id: 'db:schema_newer:pelago-org.sqlite',
        fingerprint: 'fp-db-1',
        category: 'database',
        kind: 'db_schema_newer',
        subjectName: 'pelago-org.sqlite',
        dbArea: 'company-org',
        actionTarget: { kind: 'storage_settings' },
        technicalDetail: 'pelago-org.sqlite (version 9 > supported 3)',
        detectedAt: 50_000
      }
    ]

    render(
      <PelagoNeedsYouInbox
        hostId={LOCAL_EXECUTION_HOST_ID}
        bots={[]}
        orgState={makeOrgState(makeReport(findings))}
        target={{ kind: 'local' }}
        refreshSeq={0}
        onNavigateSection={onNavigateSection}
        onRefreshOrg={onRefreshOrg}
      />
    )

    // Merged into ONE item in Needs You.
    expect(screen.getByText('Found 3 item(s) to check after restart')).toBeTruthy()
    expect(screen.queryByText(/pelago-org\.sqlite/)).toBeNull()
    expect(screen.queryByText(/PRAGMA/i)).toBeNull()

    // Expand to see each finding in plain language.
    fireEvent.click(screen.getByRole('button', { name: /Found 3 item\(s\) to check after restart/ }))
    const ruleRow = screen.getByText('Event rule “Failure Triage”').closest('li')!
    const runRow = screen.getByText('Workflow run “Nightly Release”').closest('li')!
    const dbRow = screen.getByText('Company and team records').closest('li')!

    // Technical detail stays hidden until "Details" is clicked.
    expect(screen.queryByText('pelago-org.sqlite (version 9 > supported 3)')).toBeNull()
    fireEvent.click(within(dbRow).getByRole('button', { name: 'Details' }))
    expect(screen.getByText('pelago-org.sqlite (version 9 > supported 3)')).toBeTruthy()

    // Direct action buttons open the exact rule, workflow run, or settings page.
    fireEvent.click(within(ruleRow).getByRole('button', { name: 'Open rule' }))
    expect(openEventRuleMock).toHaveBeenCalledWith('r1')

    fireEvent.click(within(runRow).getByRole('button', { name: 'Open run' }))
    expect(requestFocusPipelineRunMock).toHaveBeenCalledWith('run-9')
    expect(onNavigateSection).toHaveBeenCalledWith('pipelines')

    fireEvent.click(within(dbRow).getByRole('button', { name: 'Open settings' }))
    expect(openSettingsTargetMock).toHaveBeenCalledWith({ pane: 'advanced', repoId: null })
    expect(openSettingsPageMock).toHaveBeenCalledTimes(1)

    // Individual "Got it" dismisses only that finding via host RPC and refreshes org state.
    fireEvent.click(within(ruleRow).getByRole('button', { name: 'Got it' }))
    await waitFor(() =>
      expect(callRuntimeRpcMock).toHaveBeenCalledWith(
        { kind: 'local' },
        'pelago.restartCheck.dismiss',
        { findingId: 'ref:event_rule:r1:route:rt1:employee', fingerprint: 'fp-rule-1' }
      )
    )
    await waitFor(() => expect(onRefreshOrg).toHaveBeenCalledTimes(1))
  })

  it('routes automation, workflow, delegation, department, and employee findings straight to their target screens', () => {
    const onNavigateSection = vi.fn()
    const navHook = renderHook(() => usePendingPelagoOrgRailNavigation())
    const findings: PelagoRestartCheckFinding[] = [
      {
        id: 'ref:automation:auto-1:bot',
        fingerprint: 'fp-a1',
        category: 'broken_reference',
        kind: 'scheduled_task_missing_employee',
        subjectName: 'Morning Digest',
        actionTarget: { kind: 'automation', automationId: 'auto-1' },
        detectedAt: 50_000
      },
      {
        id: 'ref:workflow:pipe-2:step:s1:employee',
        fingerprint: 'fp-w2',
        category: 'broken_reference',
        kind: 'workflow_step_missing_employee',
        subjectName: 'Deploy SOP',
        stepName: 'Verify',
        actionTarget: { kind: 'workflow', pipelineId: 'pipe-2' },
        detectedAt: 50_000
      },
      {
        id: 'stuck:delegation:D-7',
        fingerprint: 'fp-d7',
        category: 'stuck_work',
        kind: 'stuck_delegation_missing_session',
        subjectName: 'Audit logs',
        actionTarget: { kind: 'delegation', delegationId: 'D-7' },
        detectedAt: 50_000
      },
      {
        id: 'ref:department:dept-fin:head',
        fingerprint: 'fp-dept',
        category: 'broken_reference',
        kind: 'department_missing_head',
        subjectName: 'Finance',
        actionTarget: { kind: 'org_department', deptId: 'dept-fin' },
        detectedAt: 50_000
      },
      {
        id: 'ref:reporting:bot-3:manager',
        fingerprint: 'fp-bot',
        category: 'broken_reference',
        kind: 'reporting_missing_manager',
        subjectName: 'Sam',
        actionTarget: { kind: 'org_employee', botId: 'bot-3' },
        detectedAt: 50_000
      }
    ]

    render(
      <PelagoNeedsYouInbox
        hostId={LOCAL_EXECUTION_HOST_ID}
        bots={[]}
        orgState={makeOrgState(makeReport(findings))}
        target={{ kind: 'local' }}
        refreshSeq={0}
        onNavigateSection={onNavigateSection}
        onRefreshOrg={vi.fn(async () => {})}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /Found 5 item\(s\) to check after restart/ }))

    fireEvent.click(
      within(screen.getByText('Scheduled task “Morning Digest”').closest('li')!).getByRole('button', {
        name: 'Open task'
      })
    )
    expect(openBotAutomationMock).toHaveBeenCalledWith(LOCAL_EXECUTION_HOST_ID, 'auto-1', null)

    fireEvent.click(
      within(screen.getByText('Workflow “Deploy SOP”').closest('li')!).getByRole('button', {
        name: 'Open workflow'
      })
    )
    expect(openWorkflowMock).toHaveBeenCalledWith('pipe-2')

    fireEvent.click(
      within(screen.getByText('Delegated task “Audit logs”').closest('li')!).getByRole('button', {
        name: 'Open task'
      })
    )
    expect(onNavigateSection).toHaveBeenCalledWith('org')
    expect(navHook.result.current).toEqual(
      expect.objectContaining({ tab: 'approvals', focus: 'delegations' })
    )

    fireEvent.click(
      within(screen.getByText('Department “Finance”').closest('li')!).getByRole('button', {
        name: 'Open team'
      })
    )
    expect(navHook.result.current).toEqual(
      expect.objectContaining({ tab: 'overview', jump: { kind: 'dept', id: 'dept-fin' } })
    )

    fireEvent.click(
      within(screen.getByText('Employee “Sam”').closest('li')!).getByRole('button', {
        name: 'Open employee'
      })
    )
    expect(navHook.result.current).toEqual(
      expect.objectContaining({ tab: 'overview', jump: { kind: 'bot', id: 'bot-3' } })
    )
  })
})
