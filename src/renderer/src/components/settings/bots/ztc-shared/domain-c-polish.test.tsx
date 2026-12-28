// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getPelagoNavigationQuickActions } from '@/components/cmd-j/pelago-navigation-quick-actions'
import { alignmentStatusLabel } from '@/components/pelago-evidence/PelagoEvidenceDrawer'
import { consumePendingPipelineComposerDraft } from '@/components/pelago-pipelines/pelago-pipeline-run-focus'
import { PelagoDigestCardFooter } from '@/components/ztc-dashboard/PelagoDigestControls'
import {
  consumePendingPelagoAutomationTemplate,
  openPelagoDigestRoutineScheduler
} from '@/components/ztc-dashboard/pelago-digest-actions'
import { buildZtcDemoCardPayload } from '@/components/ztc-dashboard/ztc-sample-card'
import { PelagoBriefingHeader } from '@/pelago-shell/PelagoBriefingEmptyAndHeader'
import { resolvePelagoTopBarTitle } from '@/pelago-shell/use-pelago-topbar-tabs'
import { useAppStore } from '@/store/index'
import {
  memoryHistoryActorLabel,
  ZtcSharedMemoryFactList
} from './ZtcSharedMemoryFactList'

const initialStoreState = useAppStore.getState()
const fakeT = ((_key: string, fallback: string, opts?: Record<string, unknown>) =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_, k) => String(opts?.[k] ?? ''))) as never

beforeEach(() => {
  useAppStore.setState(initialStoreState, true)
})

afterEach(() => {
  cleanup()
  consumePendingPipelineComposerDraft()
  consumePendingPelagoAutomationTemplate()
  useAppStore.setState(initialStoreState, true)
})

describe('Domain C fixes (C-05, C-07, C-10, C-13, C-15, C-16)', () => {
  it('[C-05] routes standalone digest routine scheduling to SOP Pipelines composer targeting $chief instead of hidden AutomationsPage', () => {
    const openZtcDashboardPage = vi.fn()
    const openAutomationsPage = vi.fn()
    useAppStore.setState({
      settings: {
        ...initialStoreState.settings,
        pelagoCloudCompatEnabled: false,
        pelagoEnabledExternalAgents: []
      } as never,
      openZtcDashboardPage,
      openAutomationsPage
    })

    openPelagoDigestRoutineScheduler('daily', 'local', fakeT)

    expect(openAutomationsPage).not.toHaveBeenCalled()
    expect(openZtcDashboardPage).toHaveBeenCalledWith('pipelines')
    const draft = consumePendingPipelineComposerDraft('local')
    expect(draft).not.toBeNull()
    expect(draft?.schedule?.enabled).toBe(true)
    expect(draft?.schedule?.cron).toBe('0 9 * * *')
    expect(draft?.rootNode.steps[0]).toMatchObject({
      kind: 'agent_step',
      botTarget: '$chief'
    })
  })

  it('[C-05] prefills pelago-direct when cloud compat is enabled with no external CLIs', () => {
    const openAutomationsPage = vi.fn()
    useAppStore.setState({
      settings: {
        ...initialStoreState.settings,
        pelagoCloudCompatEnabled: true,
        pelagoEnabledExternalAgents: []
      } as never,
      openAutomationsPage
    })

    openPelagoDigestRoutineScheduler('weekly', 'local', fakeT)

    expect(openAutomationsPage).toHaveBeenCalledTimes(1)
    const pending = consumePendingPelagoAutomationTemplate()
    expect(pending?.template.agentId).toBe('pelago-direct')
    expect(pending?.template.preset).toBe('weekly')
  })

  it('[C-05] PelagoDigestCardFooter uses custom chiefLabel terminology and disables with explanation when Chief is paused', () => {
    render(
      <PelagoDigestCardFooter
        period="daily"
        busy={false}
        hasChief
        chiefPaused
        chiefName="Jarvis"
        rawTerminology={{ chiefLabel: 'Commander' }}
        offline={false}
        onRegenerate={vi.fn()}
        onAskChief={vi.fn()}
        onScheduleRoutine={vi.fn()}
      />
    )
    const askBtn = screen.getByRole('button', { name: 'Ask Commander to review' })
    expect((askBtn as HTMLButtonElement).disabled).toBe(true)
    expect(askBtn.getAttribute('title')).toContain('Jarvis is paused')
    expect(askBtn.getAttribute('title')).toContain('Commander')
  })

  it('[C-07] renders singular employee vs plural employees in Briefing Header and tags Playbook #1 demo cards as playbook-sample', () => {
    const { rerender } = render(
      <PelagoBriefingHeader
        hostId="local"
        botCount={1}
        pendingApprovalCount={0}
        activeDelegationCount={0}
        showOverview={false}
        refreshBusy={false}
        onToggleOverview={vi.fn()}
        onRefresh={vi.fn()}
      />
    )
    expect(screen.getByText('1 employee ready · All clear')).toBeTruthy()

    rerender(
      <PelagoBriefingHeader
        hostId="local"
        botCount={2}
        pendingApprovalCount={1}
        activeDelegationCount={0}
        showOverview={false}
        refreshBusy={false}
        onToggleOverview={vi.fn()}
        onRefresh={vi.fn()}
      />
    )
    expect(screen.getByText('2 employees · 1 pending · 0 active')).toBeTruthy()

    for (const [waiting, words] of [
      [2, 'No employee can work until an AI model is connected'],
      [1, '1 ready · 1 waiting for an AI model']
    ] as const) {
      rerender(
        <PelagoBriefingHeader
          hostId="local"
          botCount={2}
          waitingForModelCount={waiting}
          pendingApprovalCount={0}
          activeDelegationCount={0}
          showOverview={false}
          refreshBusy={false}
          onToggleOverview={vi.fn()}
          onRefresh={vi.fn()}
        />
      )
      expect(screen.getByText(words)).toBeTruthy()
    }

    const payload = buildZtcDemoCardPayload(fakeT)
    expect(payload.tags).toContain('playbook-sample')
  })

  it('[C-10] supports inline editing on shared memory facts and localizes history actor labels', async () => {
    const onEdit = vi.fn(async () => true)
    render(
      <ZtcSharedMemoryFactList
        totalCount={1}
        facts={[{ line: 1, text: 'Always run vitest', date: '2026-04-01', source: null }]}
        botById={new Map()}
        botByName={new Map()}
        disabled={false}
        onEdit={onEdit}
        onForget={vi.fn()}
        onResetFilters={vi.fn()}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Edit shared fact' }))
    const input = screen.getByRole('textbox', { name: 'Edit shared memory fact' })
    fireEvent.change(input, { target: { value: 'Always run vitest and oxlint' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save fact' }))

    await waitFor(() => {
      expect(onEdit).toHaveBeenCalledWith('Always run vitest', 'Always run vitest and oxlint')
    })

    expect(memoryHistoryActorLabel({ kind: 'owner' }, fakeT)).toBe('Owner')
    expect(memoryHistoryActorLabel({ kind: 'undo', of: 'r1' }, fakeT)).toBe('Undo')
    expect(memoryHistoryActorLabel({ kind: 'bot', sessionId: 's1' }, fakeT)).toBe('Employee')
  })

  it('[C-13/C-15/C-16] localizes evidence alignment statuses, resolves Models topbar title, and adds Chinese Artifact keywords to Cmd+J', () => {
    expect(alignmentStatusLabel('exact', fakeT)).toBe('Exact')
    expect(alignmentStatusLabel('fuzzy', fakeT)).toBe('Fuzzy')
    expect(alignmentStatusLabel('ungrounded', fakeT)).toBe('Ungrounded')

    expect(
      resolvePelagoTopBarTitle({
        activeView: 'ztc-dashboard',
        ztcSection: 'shared',
        sharedHubTab: 'models',
        activeBot: null,
        activeGroup: null,
        activeGroupThreadId: null,
        activeIdeWorkspaceLabel: null,
        t: fakeT
      })
    ).toBe('Models & Keys')

    expect(
      resolvePelagoTopBarTitle({
        activeView: 'ztc-dashboard',
        ztcSection: 'shared',
        sharedHubTab: 'memory',
        activeBot: null,
        activeGroup: null,
        activeGroupThreadId: null,
        activeIdeWorkspaceLabel: null,
        t: fakeT
      })
    ).toBe('Shared Brain')

    const artifactsAction = getPelagoNavigationQuickActions().find(
      (a) => a.id === 'pelago-open-artifacts'
    )
    expect(artifactsAction?.verbKeywords).toEqual(
      expect.arrayContaining(['可信产物', '溯源', '核验'])
    )
  })
})
