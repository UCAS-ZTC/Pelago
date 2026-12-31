// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { UnifiedRunItem } from '../../../../../shared/automations/unified-run-history'
import { useAppStore } from '@/store/index'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { AutomationListRow } from '../listing/automation-list-row-identity'
import { AUTOMATIONS_REVEAL_RUN_EVENT, automationRunFocusKey } from './automations-reveal-run'
import { openUnifiedRunItem } from './unified-runs-open'
import { UnifiedRunsDashboard } from './UnifiedRunsDashboard'
import { UnifiedRunsTable } from './UnifiedRunsTable'
import { useUnifiedRunsDashboard, type UnifiedRunsFilterState } from './use-unified-runs-dashboard'

const rpcMocks = vi.hoisted(() => ({
  callRuntimeRpc: vi.fn()
}))

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => rpcMocks.callRuntimeRpc(...args)
}))

vi.mock('@/lib/bot-hosts', () => ({
  ownBotHost: () => ({ hostId: LOCAL_EXECUTION_HOST_ID, target: { kind: 'local' } }),
  useLiveBotHosts: () => [{ hostId: LOCAL_EXECUTION_HOST_ID, target: { kind: 'local' } }]
}))

const initialStore = useAppStore.getState()

function makeRow(id: string, key: string, envId?: string): AutomationListRow {
  return {
    key,
    automation: {
      id,
      name: `Task ${id}`,
      enabled: true,
      timezone: 'UTC',
      createdAt: 1,
      updatedAt: 1,
      rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0'
    },
    catalogRef: {
      authority: envId ? { kind: 'runtime', environmentId: envId } : { kind: 'local' }
    }
  } as unknown as AutomationListRow
}

beforeEach(() => {
  vi.clearAllMocks()
  useAppStore.setState(initialStore, true)
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialStore, true)
})

describe('Unified Runs Dashboard host matching, reveal return, host filter, and non-bot remote hosts', () => {
  it('matches both automationId and hostId when opening a run and keeps origin="runs" on fallback', () => {
    const localRow = makeRow('auto-dup', 'local:auto-dup')
    const remoteEnvId = 'env-remote-2'
    const remoteHostId = toRuntimeExecutionHostId(remoteEnvId)
    const remoteRow = makeRow('auto-dup', 'runtime:env-remote-2:auto-dup', remoteEnvId)

    const selectAutomationRow = vi.fn()
    const setPendingAutomationRunNavigation = vi.fn()
    const setPageView = vi.fn()
    const setIsDetailOpen = vi.fn()

    const remoteItem: UnifiedRunItem = {
      id: 'auto:run-99',
      kind: 'scheduled',
      title: 'Remote Run',
      botId: null,
      botName: null,
      occurredAt: 1000,
      durationMs: 1000,
      outcome: 'done',
      cost: { status: 'unknown' },
      deliverables: [],
      hostId: remoteHostId,
      openTarget: { kind: 'automation_run', automationId: 'auto-dup', runId: 'run-99' }
    }

    openUnifiedRunItem(remoteItem, {
      bots: [],
      rows: [localRow, remoteRow],
      setPageView,
      selectAutomationRow,
      setPendingAutomationRunNavigation,
      setIsDetailOpen
    })

    // Must select the remote host's row, NOT the local host's colliding automationId.
    expect(selectAutomationRow).toHaveBeenCalledWith('runtime:env-remote-2:auto-dup')
    expect(setPendingAutomationRunNavigation).toHaveBeenCalledWith(
      expect.objectContaining({
        automationId: 'auto-dup',
        runId: 'run-99',
        hostId: remoteHostId,
        origin: 'runs'
      })
    )

    // Fallback when row isn't loaded yet must still preserve origin: 'runs'.
    openUnifiedRunItem(remoteItem, {
      bots: [],
      rows: [],
      setPageView,
      selectAutomationRow,
      setPendingAutomationRunNavigation,
      setIsDetailOpen
    })
    expect(useAppStore.getState().pendingAutomationRunNavigation).toMatchObject({
      automationId: 'auto-dup',
      runId: 'run-99',
      hostId: remoteHostId,
      origin: 'runs'
    })
  })

  it('exposes data-automation-run-id and data-automation-run-key and scrolls row into view on reveal return event', () => {
    const scrollSpy = vi.fn()
    const localRow = makeRow('a1', 'local:a1')
    const item: UnifiedRunItem = {
      id: 'auto:r1',
      kind: 'scheduled',
      title: 'Morning Report',
      botId: null,
      botName: null,
      occurredAt: Date.parse('2026-12-30T09:00:00Z'),
      durationMs: 1_000,
      outcome: 'done',
      cost: { status: 'unknown' },
      deliverables: [],
      hostId: LOCAL_EXECUTION_HOST_ID,
      openTarget: { kind: 'automation_run', automationId: 'a1', runId: 'r1' }
    }

    const { container } = render(
      <UnifiedRunsTable
        items={[item]}
        rows={[localRow]}
        loading={false}
        loadingMore={false}
        hasMore={false}
        hasSourceErrors={false}
        hasActiveFilters={false}
        onLoadMore={vi.fn()}
        onOpenRun={vi.fn()}
      />
    )

    const rowBtn = container.querySelector<HTMLButtonElement>('[data-automation-run-id="r1"]')
    expect(rowBtn).not.toBeNull()
    expect(rowBtn?.getAttribute('data-automation-run-key')).toBe(
      automationRunFocusKey('local:a1', 'r1')
    )

    rowBtn!.scrollIntoView = scrollSpy
    act(() => {
      window.dispatchEvent(
        new CustomEvent(AUTOMATIONS_REVEAL_RUN_EVENT, {
          detail: { runId: 'r1', runKey: automationRunFocusKey('local:a1', 'r1') }
        })
      )
    })
    expect(scrollSpy).toHaveBeenCalled()
  })

  it('queries connected non-bot remote runtime hosts in addition to bot hosts', async () => {
    rpcMocks.callRuntimeRpc.mockResolvedValue({
      items: [],
      nextCursor: null,
      todaySummary: { total: 0, done: 0, needsOwner: 0, failed: 0, running: 0 },
      sourceErrors: [],
      generatedAt: Date.now()
    })

    useAppStore.setState({
      runtimeEnvironments: [
        {
          id: 'env-code-only',
          name: 'Build Box',
          capabilities: []
        } as never
      ],
      runtimeStatusByEnvironmentId: new Map([
        [
          'env-code-only',
          {
            status: { remoteControl: { state: 'ready' } }
          } as never
        ]
      ])
    })

    const filters: UnifiedRunsFilterState = {
      kind: 'all',
      botId: 'all',
      outcome: 'all',
      timeRange: 'all',
      hostId: 'all',
      query: ''
    }

    renderHook(() =>
      useUnifiedRunsDashboard({
        enabled: true,
        filters,
        reloadToken: 0
      })
    )

    await waitFor(() => {
      expect(rpcMocks.callRuntimeRpc).toHaveBeenCalledWith(
        { kind: 'environment', environmentId: 'env-code-only' },
        'automation.unifiedRuns.list',
        expect.any(Object)
      )
    })
  })

  it('shows a Host filter submenu when more than one host exists', async () => {
    const filters: UnifiedRunsFilterState = {
      kind: 'all',
      botId: 'all',
      outcome: 'all',
      timeRange: 'all',
      hostId: 'all',
      query: ''
    }
    render(
      <TooltipProvider>
        <UnifiedRunsDashboard
          tabs={<div />}
          notice={null}
          bots={[]}
          items={[]}
          hostOptions={[
            { id: LOCAL_EXECUTION_HOST_ID, label: 'This computer' },
            { id: toRuntimeExecutionHostId('env-2'), label: 'GPU Server' }
          ]}
          todaySummary={{ total: 0, done: 0, needsOwner: 0, failed: 0, running: 0 }}
          sourceErrors={[]}
          loading={false}
          loadingMore={false}
          hasMore={false}
          filters={filters}
          onFiltersChange={vi.fn()}
          onLoadMore={vi.fn()}
          onOpenRun={vi.fn()}
        />
      </TooltipProvider>
    )

    fireEvent.pointerDown(screen.getByRole('button', { name: /Filter/i }))
    await waitFor(() => {
      expect(screen.getByText(/^Host$/i)).toBeTruthy()
    })
  })
})
