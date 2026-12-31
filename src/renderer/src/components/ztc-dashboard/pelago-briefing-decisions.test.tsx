// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DashboardCard } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type { UnifiedApprovalAsk } from '../../../../shared/approvals/unified-approval-ask'
import type { PelagoAutomationNeedsOwnerRecord } from '../../../../shared/automations/history/automation-run-outcome'
import type { Bot } from '../../../../shared/bot-types'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDelegationQuestionRecord } from '../../../../shared/ztc-bots/pelago-delegation-question-contract'
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoRestartCheckFinding } from '../../../../shared/ztc-bots/pelago-restart-check-contract'
import type { PelagoWorkflowDraft } from '../../../../shared/ztc-bots/pelago-workflow-plan'
import { useAppStore } from '@/store/index'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import {
  PelagoBriefingDecisionsCard,
  PelagoBriefingDecisionsCardView
} from './PelagoBriefingDecisionsCard'
import {
  buildBriefingDecisionEntries,
  classifyBriefingDecision
} from './pelago-briefing-decisions-model'
import { buildPelagoNeedsYouItems } from './pelago-needs-you-inbox-items'

const T_PASSTHROUGH = (
  _key: string,
  fallback: string,
  params?: Record<string, string | number>
): string => {
  if (!params) {
    return fallback
  }
  return fallback.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(params[k] ?? ''))
}

const SAMPLE_BOT = {
  id: 'bot-1',
  name: 'Zhou Ning',
  hostId: 'local',
  agent: 'pelago-direct',
  paused: false
} as unknown as Bot

function makeProposal(id: string, createdAt: number, overrides: Partial<PelagoGovernanceProposalRecord> = {}): PelagoGovernanceProposalRecord {
  return {
    proposalId: id,
    actorBotId: 'bot-1',
    actorBotName: 'Zhou Ning',
    action: 'exec.bash',
    targetId: 'cmd',
    payloadJson: JSON.stringify({ command: 'echo hello', purpose: 'Test action' }),
    reason: 'Needs confirmation',
    status: 'pending',
    createdAt,
    updatedAt: createdAt,
    ...overrides
  } as PelagoGovernanceProposalRecord
}

function makeCliAsk(askId: string, createdAt: number): UnifiedApprovalAsk {
  return {
    askId,
    screenAskId: `ask-${askId}`,
    source: 'external_cli_gate',
    agent: 'codex',
    sessionId: 'sess-1',
    paneKey: 'tab-1:leaf-1',
    toolName: 'Bash',
    title: 'CODEX · Bash',
    command: 'git push',
    detail: 'Confirm command execution.',
    failPolicy: 'fail-closed',
    options: [
      { id: 'allow', label: 'Allow', kind: 'allow_once' },
      { id: 'deny', label: 'Deny', kind: 'deny' }
    ],
    createdAt,
    expiresAt: createdAt + 120_000
  }
}

const originalApi = window.api

beforeEach(() => {
  useAppStore.setState({
    liveAccessRequests: []
  } as never)
})

afterEach(() => {
  cleanup()
  window.api = originalApi
  vi.restoreAllMocks()
})

describe('Briefing Home Decisions card ("Needs your decision")', () => {
  it('maps every one of the 10 Needs-You sources into Stuck, Waiting for reply, or Needs approval without dropping any source', () => {
    const now = Date.UTC(2026, 11, 31, 10, 0, 0)
    const orgState: PelagoOrgStateSnapshot = {
      tree: [],
      departments: [],
      governancePolicy: 'balanced',
      defaultDelegationTimeoutMinutes: 15,
      chiefGroupTriage: true,
      pendingProposals: [makeProposal('prop-1', now - 10 * 60_000)],
      pendingExternalCliAsks: [makeCliAsk('cli-1', now - 12 * 60_000)],
      recentAudits: [],
      delegations: [
        {
          delegationId: 'del-failed',
          assigneeBotId: 'bot-1',
          issuerBotId: null,
          title: 'Failed import',
          objective: 'Import',
          status: 'failed',
          createdAt: now - 50 * 60_000,
          updatedAt: now - 50 * 60_000
        } as unknown as PelagoDelegationRecord,
        {
          delegationId: 'del-submitted',
          assigneeBotId: 'bot-1',
          issuerBotId: null,
          title: 'Submitted report',
          objective: 'Report',
          summary: 'Finished Q4 summary',
          status: 'submitted',
          createdAt: now - 20 * 60_000,
          updatedAt: now - 20 * 60_000
        } as unknown as PelagoDelegationRecord
      ],
      pendingDelegationQuestions: [
        {
          questionId: 'q-1',
          delegationId: 'del-q',
          askerBotId: 'bot-1',
          currentTargetBotId: null,
          taskTitle: 'Pick launch day',
          questionText: 'Tuesday or Thursday?',
          options: ['Tuesday', 'Thursday'],
          status: 'open',
          createdAt: now - 30 * 60_000,
          updatedAt: now - 30 * 60_000
        } as unknown as PelagoDelegationQuestionRecord
      ],
      automationNeedsOwner: [
        {
          automationId: 'auto-1',
          automationName: 'Nightly sync',
          botId: 'bot-1',
          botName: 'Zhou Ning',
          dayKey: '2026-12-31',
          needs: 'Sign in again',
          createdAt: now - 40 * 60_000
        } as PelagoAutomationNeedsOwnerRecord
      ],
      restartCheck: {
        checkedAt: now - 60 * 60_000,
        findings: [
          {
            id: 'rc-1',
            fingerprint: 'fp-1',
            kind: 'bot_stopped',
            subjectName: 'Zhou Ning',
            actionTarget: { kind: 'org_employee', botId: 'bot-1' }
          } as unknown as PelagoRestartCheckFinding
        ]
      } as unknown as PelagoOrgStateSnapshot['restartCheck']
    }

    const items = buildPelagoNeedsYouItems({
      hostId: 'local',
      orgState,
      accessRequests: [
        {
          hostId: 'local',
          botId: 'bot-1',
          requestId: 'acc-1',
          source: 'telegram',
          createdAt: now - 5 * 60_000,
          requester: { name: 'Alice' }
        } as never
      ],
      botNeedsYou: [
        {
          bot: SAMPLE_BOT,
          item: {
            uid: 'bi-1',
            number: 7,
            title: 'Need confirmation on tone',
            status: 'needs_you',
            lastActivityAt: now - 25 * 60_000,
            question: { text: 'Formal or casual?', decisions: [{ id: 'a', label: 'Formal' }] }
          } as unknown as BotItem
        }
      ],
      dashboardCards: [
        {
          bucket: 'attention',
          paneKey: 'pane-1',
          repoName: 'web-app',
          worktreeName: 'main',
          conversationName: 'Fix checkout test',
          askSummary: 'Waiting on command confirmation',
          stateChangedAt: now - 35 * 60_000,
          startedAt: now - 35 * 60_000
        } as unknown as DashboardCard
      ],
      workflowDrafts: [
        {
          pipelineId: 'wf-1',
          name: 'Weekly sales check',
          createdByBotId: 'bot-1',
          replacesVersion: null,
          updatedAt: now - 15 * 60_000,
          plan: { steps: [{ id: 's1' }], schedule: null }
        } as unknown as PelagoWorkflowDraft
      ],
      liveBotById: new Map([[SAMPLE_BOT.id, SAMPLE_BOT]]),
      botNameById: new Map([[SAMPLE_BOT.id, SAMPLE_BOT.name]]),
      t: T_PASSTHROUGH as never,
      now
    })

    // All 11 built items across all 10 distinct `kind` variants must be preserved.
    expect(items).toHaveLength(11)
    const { entries, counts } = buildBriefingDecisionEntries({
      items,
      botNameById: new Map([[SAMPLE_BOT.id, SAMPLE_BOT.name]]),
      now,
      t: T_PASSTHROUGH as never
    })
    expect(counts.all).toBe(11)
    expect(counts.stuck + counts.reply + counts.approve).toBe(11)
    expect(counts.stuck).toBe(4) // restart-check, failed delegation, automation-needs-owner, agent-session
    expect(counts.reply).toBe(2) // delegation-question, bot-item
    expect(counts.approve).toBe(5) // approval, external-cli-ask, workflow-draft, access-request, submitted delegation

    // Within each category, the longest-waiting (oldest createdAt) item appears first.
    const stuckEntries = entries.filter((e) => e.category === 'stuck')
    expect(stuckEntries.map((e) => e.item.kind)).toEqual([
      'restart-check',
      'delegation',
      'automation-needs-owner',
      'agent-session'
    ])
    const replyEntries = entries.filter((e) => e.category === 'reply')
    expect(replyEntries.map((e) => e.item.kind)).toEqual(['delegation-question', 'bot-item'])

    for (const item of items) {
      expect(['stuck', 'reply', 'approve']).toContain(classifyBriefingDecision(item, T_PASSTHROUGH as never))
    }
  })

  it('uses real usePelagoNeedsYouInbox hook and real approval/CLI/question actions end-to-end, plus handles 80 items smoothly', async () => {
    const now = Date.UTC(2026, 11, 31, 10, 0, 0)
    const rpcCalls: { method: string; params: unknown }[] = []
    window.api = {
      ...originalApi,
      runtime: {
        call: vi.fn(async (req: { method: string; params: unknown }) => {
          rpcCalls.push({ method: req.method, params: req.params })
          if (req.method === 'pelago.pipelines.drafts.list') {
            return { ok: true, result: { drafts: [] } }
          }
          if (req.method === 'bots.org.proposals.decide') {
            return { ok: true, result: { proposal: {} } }
          }
          if (req.method === 'agentHooks.resolvePendingAsk') {
            return { ok: true, result: { ask: {}, decision: 'allow' } }
          }
          if (req.method === 'bots.delegation.answer') {
            return { ok: true, result: { deliveryFailed: false } }
          }
          return { ok: true, result: {} }
        })
      }
    } as never

    const proposals: PelagoGovernanceProposalRecord[] = [
      makeProposal('prop-oldest', now - 90 * 60_000, {
        reason: 'Oldest approval'
      }),
      ...Array.from({ length: 77 }, (_, idx) =>
        makeProposal(`prop-bulk-${idx}`, now - (idx + 1) * 60_000)
      )
    ]
    const cliAsk = makeCliAsk('cli-real-1', now - 85 * 60_000)
    const question: PelagoDelegationQuestionRecord = {
      questionId: 'q-real-1',
      delegationId: 'del-q-real',
      askerBotId: 'bot-1',
      currentTargetBotId: null,
      taskTitle: 'Confirm campaign date',
      questionText: 'Should we send on Friday?',
      options: ['Send Friday'],
      status: 'open',
      createdAt: now - 95 * 60_000,
      updatedAt: now - 95 * 60_000
    } as unknown as PelagoDelegationQuestionRecord

    const orgState: PelagoOrgStateSnapshot = {
      tree: [],
      departments: [],
      governancePolicy: 'balanced',
      defaultDelegationTimeoutMinutes: 15,
      chiefGroupTriage: true,
      pendingProposals: proposals,
      pendingExternalCliAsks: [cliAsk],
      pendingDelegationQuestions: [question],
      recentAudits: [],
      delegations: []
    }
    const onRefreshOrg = vi.fn(async () => {})

    const { container } = render(
      <PelagoBriefingDecisionsCard
        hostId="local"
        bots={[SAMPLE_BOT]}
        orgState={orgState}
        target={{ kind: 'local' }}
        refreshSeq={0}
        onNavigateSection={vi.fn()}
        onRefreshOrg={onRefreshOrg}
      />
    )

    // Total badge shows all 80 items; Home card displays only 4 rows.
    expect(container.querySelector('[data-pelago-briefing-decisions-total="80"]')).not.toBeNull()
    expect(container.querySelectorAll('[data-pelago-briefing-decision-row]')).toHaveLength(4)

    // First row is the question ("Waiting for reply" ranks before "Needs approval").
    const firstRow = container.querySelector('[data-pelago-briefing-decision-row="delegation-question:q-real-1"]')
    expect(firstRow).not.toBeNull()

    // Click primary action on question -> opens focused reply dialog -> answer via option button.
    fireEvent.click(screen.getByRole('button', { name: /Reply, Confirm campaign date/i }))
    await waitFor(() =>
      expect(document.querySelector('[data-pelago-briefing-question-dialog="q-real-1"]')).not.toBeNull()
    )
    fireEvent.click(screen.getByRole('button', { name: 'Send Friday' }))
    await waitFor(() =>
      expect(rpcCalls.some((c) => c.method === 'bots.delegation.answer')).toBe(true)
    )

    // Open external CLI ask from Home -> Approve inside dialog calls resolvePendingAsk with expectedScreenAskId.
    const cliRow = container.querySelector('[data-pelago-briefing-decision-row="cli-ask:cli-real-1"]')
    expect(cliRow).not.toBeNull()
    fireEvent.click(cliRow!.querySelector('button[aria-label*="CODEX"]')!)
    await waitFor(() =>
      expect(document.querySelector('[data-pelago-briefing-cli-ask-dialog="cli-real-1"]')).not.toBeNull()
    )
    fireEvent.click(document.querySelector('[data-pelago-cli-ask-allow="cli-real-1"]')!)
    await waitFor(() =>
      expect(
        rpcCalls.some(
          (c) =>
            c.method === 'agentHooks.resolvePendingAsk' &&
            (c.params as { expectedScreenAskId?: string }).expectedScreenAskId === 'ask-cli-real-1'
        )
      ).toBe(true)
    )

    // Open "View all" -> renders batched first 30 of 80 items with Show more button.
    fireEvent.click(container.querySelector('[data-pelago-decisions-view-all]')!)
    await waitFor(() =>
      expect(document.querySelector('[data-pelago-briefing-decisions-all-dialog]')).not.toBeNull()
    )
    expect(screen.getByRole('button', { name: /Show more \(50 left\)/i })).toBeTruthy()
  })

  it('strictly separates loading, read error with Retry, and truly empty states so errors never show as empty', () => {
    const emptyCounts = { all: 0, stuck: 0, reply: 0, approve: 0 }
    const onRetry = vi.fn()

    const { rerender, container } = render(
      <PelagoBriefingDecisionsCardView
        entries={[]}
        counts={emptyCounts}
        filter="all"
        loading
        error={null}
        onSelectFilter={vi.fn()}
        onOpenAll={vi.fn()}
        onOpenItem={vi.fn()}
        onRetry={onRetry}
      />
    )
    expect(container.querySelector('[data-pelago-briefing-card-state="loading"]')).not.toBeNull()
    expect(screen.queryByText('Nothing waiting on your decision')).toBeNull()

    rerender(
      <PelagoBriefingDecisionsCardView
        entries={[]}
        counts={emptyCounts}
        filter="all"
        loading={false}
        error="RPC connection lost"
        onSelectFilter={vi.fn()}
        onOpenAll={vi.fn()}
        onOpenItem={vi.fn()}
        onRetry={onRetry}
      />
    )
    expect(container.querySelector('[data-pelago-briefing-card-state="error"]')).not.toBeNull()
    expect(screen.getByText('Could not load pending decisions')).toBeTruthy()
    expect(screen.queryByText('Nothing waiting on your decision')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)

    rerender(
      <PelagoBriefingDecisionsCardView
        entries={[]}
        counts={emptyCounts}
        filter="all"
        loading={false}
        error={null}
        onSelectFilter={vi.fn()}
        onOpenAll={vi.fn()}
        onOpenItem={vi.fn()}
        onRetry={onRetry}
      />
    )
    expect(container.querySelector('[data-pelago-briefing-card-state="empty"]')).not.toBeNull()
    expect(screen.getByText('Nothing waiting on your decision')).toBeTruthy()
  })
})
