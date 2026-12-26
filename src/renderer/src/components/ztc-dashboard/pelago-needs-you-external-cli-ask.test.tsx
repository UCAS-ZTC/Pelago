// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computeScreenAskIdForExternalCliGate } from '../../../../shared/approvals/screen-ask-id'
import type { UnifiedApprovalAsk } from '../../../../shared/approvals/unified-approval-ask'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import { buildPelagoNeedsYouItems } from './pelago-needs-you-inbox-items'

const mocks = vi.hoisted(() => ({
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  decidePelagoProposal: vi.fn(),
  resolveExternalCliAskRpc: vi.fn(),
  actOnPelagoDelegationRpc: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: {
    error: (...args: unknown[]) => mocks.toastError(...args),
    success: (...args: unknown[]) => mocks.toastSuccess(...args)
  }
}))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))
vi.mock('@/components/dashboard/snapshot/useLiveDashboardSnapshot', () => ({
  useLiveDashboardSnapshot: () => ({ cards: [] })
}))
vi.mock('@/components/activity/inbox/use-live-access-requests', () => ({
  useLiveAccessRequests: () => []
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: vi.fn(async () => ({ items: [] }))
}))
vi.mock('@/lib/bot-catalog-snapshot', () => ({
  readBotHostState: () => 'live',
  readBotItemsNeedingOwner: () => 0,
  readBots: () => [],
  subscribeToBotChanges: () => () => {}
}))
vi.mock('@/lib/bot-hosts', () => ({
  botTarget: () => ({ kind: 'local' as const }),
  ownBotHost: () => ({ hostId: LOCAL_EXECUTION_HOST_ID, target: { kind: 'local' as const } }),
  useLiveBotHosts: () => [{ hostId: LOCAL_EXECUTION_HOST_ID, target: { kind: 'local' as const } }]
}))
vi.mock('@/lib/bots-changed-window-event', () => ({
  onBotsChanged: () => () => {}
}))
vi.mock('@/components/dashboard/navigation/reveal-dashboard-agent', () => ({
  revealDashboardAgent: () => true
}))
vi.mock('@/lib/bot-access-requests', () => ({
  reviewAccessRequest: vi.fn()
}))
vi.mock('@/lib/bot-catalog', () => ({
  openBotHomeTab: vi.fn(async () => true)
}))
vi.mock('@/pelago-shell/pelago-engineering-review-jump', () => ({
  openWorktreeDiffInEngineeringMode: vi.fn(async () => true)
}))
vi.mock('../pelago-org/pelago-org-client', () => ({
  actOnPelagoDelegationRpc: (...args: unknown[]) => mocks.actOnPelagoDelegationRpc(...args),
  decidePelagoProposal: (...args: unknown[]) => mocks.decidePelagoProposal(...args),
  resolveExternalCliAskRpc: (...args: unknown[]) => mocks.resolveExternalCliAskRpc(...args)
}))
vi.mock('../pelago-org/pelago-org-rail-navigation', () => ({
  requestPelagoOrgRailNavigation: vi.fn()
}))

import { PelagoNeedsYouInbox } from './PelagoNeedsYouInbox'

function makeExternalCliAsk(overrides: Partial<UnifiedApprovalAsk> = {}): UnifiedApprovalAsk {
  const command = overrides.command ?? 'git push origin main'
  return {
    askId: 'ask-ext-1',
    screenAskId: computeScreenAskIdForExternalCliGate({
      sessionId: 'sess-codex-1',
      toolName: 'Bash',
      command,
      args: { command }
    }),
    source: 'external_cli_gate',
    agent: 'codex',
    sessionId: 'sess-codex-1',
    paneKey: 'tab-1:leaf-1',
    botName: 'Release Bot',
    toolName: 'Bash',
    title: 'CODEX · Bash',
    command,
    detail: 'Confirm command execution.',
    failPolicy: 'fail-closed',
    options: [
      { id: 'allow', label: 'Allow', kind: 'allow_once' },
      { id: 'deny', label: 'Deny', kind: 'deny' }
    ],
    createdAt: 20_000,
    expiresAt: 140_000,
    ...overrides
  }
}

describe('PelagoNeedsYouInbox unified external CLI PreToolUse asks & 409 anti-race UI', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('aggregates external CLI asks with screenAskId at top priority and forwards expectedScreenAskId on Approve', async () => {
    const ask = makeExternalCliAsk()
    const orgState = {
      pendingProposals: [],
      pendingExternalCliAsks: [ask],
      delegations: []
    } as unknown as PelagoOrgStateSnapshot

    const items = buildPelagoNeedsYouItems({
      hostId: LOCAL_EXECUTION_HOST_ID,
      orgState,
      accessRequests: [],
      botNeedsYou: [],
      dashboardCards: [],
      liveBotById: new Map(),
      botNameById: new Map(),
      t: ((_key: string, fallback: string) => fallback) as never
    })
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      kind: 'external-cli-ask',
      priority: 0,
      screenAskId: ask.screenAskId
    })

    mocks.resolveExternalCliAskRpc.mockResolvedValueOnce({ ask, decision: 'allow' })
    const onRefreshOrg = vi.fn(async () => {})

    render(
      <PelagoNeedsYouInbox
        hostId={LOCAL_EXECUTION_HOST_ID}
        bots={[]}
        orgState={orgState}
        target={{ kind: 'local' }}
        refreshSeq={0}
        onNavigateSection={vi.fn()}
        onRefreshOrg={onRefreshOrg}
      />
    )

    expect(screen.getByText(ask.screenAskId)).toBeTruthy()
    const approveBtn = document.querySelector(`[data-pelago-cli-ask-allow="${ask.askId}"]`)
    expect(approveBtn).toBeTruthy()
    fireEvent.click(approveBtn as Element)

    await waitFor(() => {
      expect(mocks.resolveExternalCliAskRpc).toHaveBeenCalledWith(
        {
          askId: ask.askId,
          decision: 'allow',
          expectedScreenAskId: ask.screenAskId
        },
        { kind: 'local' }
      )
      expect(onRefreshOrg).toHaveBeenCalledTimes(1)
    })
  })

  it('shows staleConflictToast and refreshes inbox on 409 screen_ask_conflict error', async () => {
    const ask = makeExternalCliAsk({ askId: 'ask-ext-409' })
    const orgState = {
      pendingProposals: [],
      pendingExternalCliAsks: [ask],
      delegations: []
    } as unknown as PelagoOrgStateSnapshot

    mocks.resolveExternalCliAskRpc.mockRejectedValueOnce(
      new Error('Approval prompt changed before resolution (409 conflict; screen_ask_conflict).')
    )
    const onRefreshOrg = vi.fn(async () => {})

    render(
      <PelagoNeedsYouInbox
        hostId={LOCAL_EXECUTION_HOST_ID}
        bots={[]}
        orgState={orgState}
        target={{ kind: 'local' }}
        refreshSeq={0}
        onNavigateSection={vi.fn()}
        onRefreshOrg={onRefreshOrg}
      />
    )

    const denyBtn = document.querySelector(`[data-pelago-cli-ask-deny="${ask.askId}"]`)
    expect(denyBtn).toBeTruthy()
    fireEvent.click(denyBtn as Element)

    await waitFor(() => {
      expect(onRefreshOrg).toHaveBeenCalledTimes(1)
      expect(mocks.toastError).toHaveBeenCalledWith(
        expect.stringMatching(/409 conflict/i)
      )
    })
  })
})
