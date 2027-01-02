// @vitest-environment happy-dom
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import {
  emptyPelagoRestartCheckReport,
  summarizePelagoRestartCheckCounts,
  type PelagoRestartCheckFinding,
  type PelagoRestartCheckReport
} from '../../../../shared/ztc-bots/pelago-restart-check-contract'
import { PelagoDelegationsCard } from '../pelago-org/PelagoDelegationsCard'
import { PelagoProposalsAndAuditCard } from '../pelago-org/PelagoProposalsAndAuditCard'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import {
  consumePelagoOrgItemFocus,
  consumePelagoOrgRailNavigation,
  usePendingPelagoOrgItemFocus,
  usePendingPelagoOrgRailNavigation
} from '../pelago-org/pelago-org-rail-navigation'

const {
  openEventRuleMock,
  openWorkflowMock,
  openBotAutomationMock,
  requestFocusPipelineRunMock,
  openSettingsTargetMock,
  openSettingsPageMock,
  openZtcDashboardPageMock,
  callRuntimeRpcMock
} = vi.hoisted(() => ({
  openEventRuleMock: vi.fn(),
  openWorkflowMock: vi.fn(),
  openBotAutomationMock: vi.fn(),
  requestFocusPipelineRunMock: vi.fn(),
  openSettingsTargetMock: vi.fn(),
  openSettingsPageMock: vi.fn(),
  openZtcDashboardPageMock: vi.fn(),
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
      openSettingsPage: openSettingsPageMock,
      openZtcDashboardPage: openZtcDashboardPageMock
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
    uncheckedParts: [],
    skippedDatabases: [],
    counts: summarizePelagoRestartCheckCounts({ findings, allFindings: findings })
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
  const nav = renderHook(() => usePendingPelagoOrgRailNavigation())
  if (nav.result.current) {
    consumePelagoOrgRailNavigation(nav.result.current.nonce)
  }
  const focus = renderHook(() => usePendingPelagoOrgItemFocus())
  if (focus.result.current) {
    consumePelagoOrgItemFocus(focus.result.current.nonce)
  }
})

afterEach(() => {
  cleanup()
})

describe('PelagoNeedsYouInbox post-restart self-check integration', () => {
  it('shows nothing on the Home inbox when the restart check is clean, incomplete with 0 findings, or absent', () => {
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
        orgState={makeOrgState({
          ...emptyPelagoRestartCheckReport('incomplete', 100),
          uncheckedParts: [{ source: 'bots', reason: 'disabled' }]
        })}
        target={{ kind: 'local' }}
        refreshSeq={0}
        onNavigateSection={vi.fn()}
        onRefreshOrg={vi.fn(async () => {})}
      />
    )
    expect(container.querySelector('[data-pelago-restart-check-row]')).toBeNull()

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

    expect(screen.getByText('Found 3 item(s) to check after restart')).toBeTruthy()
    expect(screen.queryByText(/pelago-org\.sqlite/)).toBeNull()
    expect(screen.queryByText(/PRAGMA/i)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Found 3 item\(s\) to check after restart/ }))
    const ruleRow = screen.getByText('Event rule “Failure Triage”').closest('li')!
    const runRow = screen.getByText('Workflow run “Nightly Release”').closest('li')!
    const dbRow = screen.getByText('Company and team records').closest('li')!

    expect(screen.queryByText('pelago-org.sqlite (version 9 > supported 3)')).toBeNull()
    fireEvent.click(within(dbRow).getByRole('button', { name: 'Details' }))
    expect(screen.getByText('pelago-org.sqlite (version 9 > supported 3)')).toBeTruthy()

    fireEvent.click(within(ruleRow).getByRole('button', { name: 'Open rule' }))
    expect(openEventRuleMock).toHaveBeenCalledWith('r1')

    fireEvent.click(within(runRow).getByRole('button', { name: 'Open run' }))
    expect(requestFocusPipelineRunMock).toHaveBeenCalledWith('run-9')
    expect(onNavigateSection).toHaveBeenCalledWith('pipelines')

    fireEvent.click(within(dbRow).getByRole('button', { name: 'Open settings' }))
    expect(openSettingsTargetMock).toHaveBeenCalledWith({ pane: 'advanced', repoId: null })
    expect(openSettingsPageMock).toHaveBeenCalledTimes(1)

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

  it('routes automation, workflow, delegation, stale approval, department, and employee findings straight to their target screens and highlights target rows', async () => {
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
        id: 'stuck:approval:P-stale-1',
        fingerprint: 'fp-p1',
        category: 'stuck_work',
        kind: 'stale_workflow_gate_approval',
        subjectName: 'Approve deploy',
        actionTarget: { kind: 'approval', proposalId: 'P-stale-1' },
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

    fireEvent.click(screen.getByRole('button', { name: /Found 6 item\(s\) to check after restart/ }))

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

    // Click delegation finding -> switches to Org approvals/delegations AND scrolls + highlights exact delegation row.
    const scrollIntoViewMock = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoViewMock
    })
    fireEvent.click(
      within(screen.getByText('Delegated task “Audit logs”').closest('li')!).getByRole('button', {
        name: 'Open task'
      })
    )
    expect(onNavigateSection).toHaveBeenCalledWith('org')
    expect(navHook.result.current).toEqual(
      expect.objectContaining({ tab: 'approvals', focus: 'delegations', delegationId: 'D-7' })
    )
    const delRecord = {
      delegationId: 'D-7',
      batchId: null,
      expectedCount: 1,
      parentDelegationId: null,
      issuerBotId: null,
      issuerSessionId: null,
      assigneeBotId: 'bot-1',
      assigneeSessionId: null,
      title: 'Audit logs',
      body: 'Inspect logs',
      acceptanceCriteria: null,
      notifyPolicy: 'each',
      grantScopes: [],
      depth: 0,
      status: 'in_progress',
      autoCaptured: false,
      revisionCount: 0,
      maxRevisions: 2,
      timeoutMs: 60_000,
      stallNotifiedAt: null,
      summary: null,
      result: null,
      lastError: null,
      feedback: null,
      routing: null,
      revisionHistory: null,
      lastActivityAt: 10_000,
      createdAt: 10_000,
      updatedAt: 10_000,
      settledAt: null
    } as unknown as PelagoDelegationRecord
    const { container: delContainer } = render(
      <PelagoDelegationsCard
        target={{ kind: 'local' }}
        delegations={[delRecord]}
        botNameById={new Map([['bot-1', 'Alice']])}
        onChanged={vi.fn(async () => {})}
      />
    )
    await waitFor(() => {
      const targetRow = delContainer.querySelector('[data-pelago-delegation-id="D-7"]')
      expect(targetRow?.getAttribute('data-pelago-delegation-highlighted')).toBe('true')
      expect(scrollIntoViewMock).toHaveBeenCalled()
    })

    // Click stale approval finding -> switches to Org approvals/proposals AND scrolls + highlights exact approval row.
    scrollIntoViewMock.mockClear()
    fireEvent.click(
      within(screen.getByText('Approval request “Approve deploy”').closest('li')!).getByRole('button', {
        name: 'Open approval'
      })
    )
    expect(navHook.result.current).toEqual(
      expect.objectContaining({ tab: 'approvals', focus: 'proposals', proposalId: 'P-stale-1' })
    )
    const propRecord = {
      proposalId: 'P-stale-1',
      actorBotId: 'bot-1',
      actorBotName: 'Alice',
      authorizedByBotId: null,
      delegationId: null,
      action: 'pipeline.gate_approval',
      targetId: 'run-ended',
      summary: 'Approve deploy',
      reason: null,
      payloadJson: JSON.stringify({ runId: 'run-ended', expectedStepExecId: 's1' }),
      status: 'pending',
      decisionNote: null,
      createdAt: 10_000,
      decidedAt: null,
      approverBotId: null
    } as PelagoGovernanceProposalRecord
    const { container: propContainer } = render(
      <PelagoProposalsAndAuditCard
        target={{ kind: 'local' }}
        proposals={[propRecord]}
        audits={[]}
        sections="proposals"
        onChanged={vi.fn(async () => {})}
      />
    )
    await waitFor(() => {
      const targetProp = propContainer.querySelector('[data-pelago-proposal-id="P-stale-1"]')
      expect(targetProp?.getAttribute('data-pelago-proposal-highlighted')).toBe('true')
      expect(scrollIntoViewMock).toHaveBeenCalled()
    })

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

  it('renders merged employee readiness, paused-employee, and company tool rows and routes all new action targets', () => {
    const findings: PelagoRestartCheckFinding[] = [
      {
        id: 'emp:program_missing:codex',
        fingerprint: 'fp-codex',
        category: 'employee_readiness',
        kind: 'employee_program_missing',
        subjectName: 'Codex',
        relatedName: 'Dev 1',
        affectedCount: 4,
        actionTarget: { kind: 'agents_settings' },
        detectedAt: 50_000
      },
      {
        id: 'emp:not_signed_in:antigravity',
        fingerprint: 'fp-agy',
        category: 'employee_readiness',
        kind: 'employee_not_signed_in',
        subjectName: 'Antigravity',
        relatedName: 'Ops 1',
        affectedCount: 9,
        actionTarget: { kind: 'accounts_settings' },
        detectedAt: 50_000
      },
      {
        id: 'emp:provider_no_key:openai',
        fingerprint: 'fp-key',
        category: 'employee_readiness',
        kind: 'employee_provider_no_key',
        subjectName: 'OpenAI',
        relatedName: 'Chief',
        affectedCount: 2,
        actionTarget: { kind: 'model_routing' },
        detectedAt: 50_000
      },
      {
        id: 'emp:model_missing:b1',
        fingerprint: 'fp-m1',
        category: 'employee_readiness',
        kind: 'employee_model_missing',
        subjectName: 'GPT-Old',
        relatedName: 'Writer',
        affectedCount: 1,
        actionTarget: { kind: 'employee_settings', botId: 'bot-writer' },
        detectedAt: 50_000
      },
      {
        id: 'tool:tool_server:mcp-1',
        fingerprint: 'fp-mcp',
        category: 'company_tool',
        kind: 'company_tool_mcp_failed',
        subjectName: 'Jira MCP',
        actionTarget: { kind: 'company_tools', subTab: 'mcp', toolId: 'mcp-1' },
        detectedAt: 50_000
      },
      {
        id: 'tool:google:disconnected',
        fingerprint: 'fp-google',
        category: 'company_tool',
        kind: 'company_tool_google_disconnected',
        subjectName: 'Google',
        affectedCount: 1,
        actionTarget: { kind: 'company_tools', subTab: 'providers' },
        detectedAt: 50_000
      },
      {
        id: 'tool:web_service:api-1',
        fingerprint: 'fp-api',
        category: 'company_tool',
        kind: 'company_tool_api_failed',
        subjectName: 'CRM API',
        actionTarget: { kind: 'company_tools', subTab: 'vault' },
        detectedAt: 50_000
      },
      {
        id: 'ref:paused_employee:bot-paused:work',
        fingerprint: 'fp-paused',
        category: 'broken_reference',
        kind: 'paused_employee_blocks_work',
        subjectName: 'Maya',
        affectedCount: 3,
        actionTarget: { kind: 'org_employee', botId: 'bot-paused' },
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
        onNavigateSection={vi.fn()}
        onRefreshOrg={vi.fn(async () => {})}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /Found 8 item\(s\) to check after restart/ }))
    expect(screen.getByText('Not signed in, affecting 9 employees.')).toBeTruthy()
    expect(screen.getByText('Paused, so 3 scheduled task(s) or workflow(s) will not run.')).toBeTruthy()

    fireEvent.click(
      within(screen.getByText('Codex').closest('li')!).getByRole('button', { name: 'Open program settings' })
    )
    expect(openSettingsTargetMock).toHaveBeenCalledWith({ pane: 'agents', repoId: null })

    fireEvent.click(
      within(screen.getByText('Antigravity').closest('li')!).getByRole('button', { name: 'Sign in' })
    )
    expect(openSettingsTargetMock).toHaveBeenCalledWith({ pane: 'accounts', repoId: null })

    fireEvent.click(
      within(screen.getByText('OpenAI').closest('li')!).getByRole('button', {
        name: 'Open Model Routing Center'
      })
    )
    expect(openZtcDashboardPageMock).toHaveBeenCalledWith('shared', { sharedTab: 'models' })

    fireEvent.click(
      within(screen.getByText('GPT-Old').closest('li')!).getByRole('button', {
        name: 'Open employee settings'
      })
    )
    expect(openSettingsTargetMock).toHaveBeenCalledWith({
      pane: 'bots',
      repoId: null,
      sectionId: 'bot-writer'
    })

    fireEvent.click(
      within(screen.getByText('Tool “Jira MCP”').closest('li')!).getByRole('button', { name: 'Open tools' })
    )
    expect(openZtcDashboardPageMock).toHaveBeenCalledWith('integrations', { integrationsTab: 'mcp' })

    fireEvent.click(
      within(screen.getByText('Google').closest('li')!).getByRole('button', { name: 'Reconnect' })
    )
    expect(openZtcDashboardPageMock).toHaveBeenCalledWith('integrations', {
      integrationsTab: 'providers'
    })

    fireEvent.click(
      within(screen.getByText('Web service “CRM API”').closest('li')!).getByRole('button', {
        name: 'Open shared tools'
      })
    )
    expect(openZtcDashboardPageMock).toHaveBeenCalledWith('shared', { sharedTab: 'vault' })
  })
})
