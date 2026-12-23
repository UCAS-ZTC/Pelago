// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import type { PelagoModelCatalogEntry } from '../../../../../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoPipelineRun } from '../../../../../../shared/ztc-bots/pelago-pipeline-contract'

const mocks = vi.hoisted(() => ({
  readZtcSharedHub: vi.fn(),
  saveZtcSharedSoul: vi.fn(),
  addZtcSharedMemory: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  updateSettings: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    error: (...args: unknown[]) => mocks.toastError(...args),
    info: (...args: unknown[]) => mocks.toastInfo(...args)
  }
}))

vi.mock('./ztc-shared-bot-client', () => ({
  addZtcSharedMemory: (...args: unknown[]) => mocks.addZtcSharedMemory(...args),
  fetchCombatMemoryStatus: vi.fn().mockResolvedValue({
    autoEnabled: true,
    daytimeCatchup: true,
    lastRunAt: 0,
    lastTriggerKind: null,
    lastOperatorBotId: null,
    lastOperatorBotName: null,
    lastStatus: null
  }),
  readZtcSharedHub: (...args: unknown[]) => mocks.readZtcSharedHub(...args),
  saveZtcSharedSoul: (...args: unknown[]) => mocks.saveZtcSharedSoul(...args)
}))

vi.mock('./PelagoSharedBrainSideRail', () => ({
  PelagoSharedBrainSideRail: () => null
}))

vi.mock('@/store/index', () => ({
  useAppStore: Object.assign(
    (selector: (state: unknown) => unknown) =>
      selector({
        settings: {
          pelagoDefaultModelFabric: { providerId: 'openrouter', modelId: 'openai/gpt-5' }
        },
        updateSettings: mocks.updateSettings
      }),
    {
      getState: () => ({
        settings: {
          pelagoDefaultModelFabric: { providerId: 'openrouter', modelId: 'openai/gpt-5' }
        },
        updateSettings: mocks.updateSettings
      })
    }
  )
}))

import { PelagoRecentRunsList } from '../../../pelago-pipelines/PelagoRecentRunsList'
import { usePelagoDashboardEscape } from '../../../ztc-dashboard/use-pelago-dashboard-escape'
import { PelagoModelCatalogTable } from './PelagoModelCatalogTable'
import { PelagoModelFabricDefaultStrip } from './PelagoModelFabricDefaultStrip'
import { ZtcSharedBotHubCard } from './ZtcSharedBotHubCard'

function makeCatalogEntry(index: number): PelagoModelCatalogEntry {
  return {
    key: `claude@openrouter::model-${index}`,
    agent: 'claude',
    providerId: 'openrouter',
    modelId: `model-${index}`,
    displayName: `Model ${index}`,
    tier: 'balanced',
    specialties: ['coding'],
    billingKind: 'api',
    quotaWeight: 1,
    pricingSource: 'estimated',
    source: 'default',
    isNewDiscovery: false,
    isCustomOnly: false,
    defaultTier: 'balanced',
    defaultSpecialties: ['coding'],
    defaultBillingKind: 'api',
    defaultQuotaWeight: 1,
    botToolsOff: false,
    installed: true,
    health: 'healthy'
  }
}

function makePipelineRun(index: number, status: PelagoPipelineRun['status']): PelagoPipelineRun {
  const now = 1_700_000_000_000 + index * 1000
  return {
    runId: `run-${index}`,
    pipelineId: `pipe-${index}`,
    pipelineVersion: 1,
    pipelineName: `Pipeline ${index}`,
    status,
    pausedReason: null,
    pauseRequested: false,
    triggerKind: 'owner',
    provenance: 'owner',
    actsForOwner: true,
    initiatedByBotId: null,
    correlationId: `corr-${index}`,
    parentRunId: null,
    pipelineDepth: 0,
    dryRunSinks: false,
    modelOverrides: [],
    worktreeId: null,
    input: {},
    state: {},
    cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 1 },
    artifactIds: [],
    output: null,
    errorMessage: null,
    totalCostUsd: 0.0125,
    startedAt: now,
    updatedAt: now,
    settledAt: status === 'completed' || status === 'failed' ? now : null,
    createdAt: now
  }
}

function EscapeHarness({ onEscape, dirty }: { onEscape: () => void; dirty: boolean }) {
  usePelagoDashboardEscape({ enabled: true, suppressed: false, onEscape })
  return <div data-pelago-unsaved-dirty={dirty ? 'true' : undefined}>editor</div>
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Lane 6 remediation guarantees', () => {
  it('distinguishes interrupted and paused runs from a pending approval', () => {
    const reasons = ['interrupted', 'owner_paused', 'human_approval', 'budget_locked'] as const
    const runs = reasons.map((pausedReason, i) => ({
      ...makePipelineRun(i, 'input-required'),
      pausedReason
    }))
    render(<PelagoRecentRunsList runs={runs} onSelectRun={vi.fn()} />)
    expect(screen.getByText('Interrupted')).toBeTruthy()
    expect(screen.getByText('Paused')).toBeTruthy()
    expect(screen.getByText('Waiting Approval')).toBeTruthy()
    expect(screen.getByText('Budget locked')).toBeTruthy()
  })

  it('keeps edits back to the old value while a save is pending across navigation', async () => {
    const hub = {
      folder: '/tmp/pending/_shared',
      soul: 'Original',
      soulSignature: 'v1',
      memory: '',
      topics: [],
      defaults: {},
      sharedSkills: []
    }
    mocks.readZtcSharedHub.mockResolvedValue(hub)
    const save = Promise.withResolvers<{ ok: boolean; soulSignature: string }>()
    mocks.saveZtcSharedSoul.mockReturnValueOnce(save.promise)
    const first = render(<ZtcSharedBotHubCard activeTab="instructions" />)
    const input = await screen.findByDisplayValue('Original')
    fireEvent.change(input, { target: { value: 'Saved v2' } })
    fireEvent.click(screen.getByRole('button', { name: /Save/i }))
    fireEvent.change(input, { target: { value: 'Original' } })
    first.unmount()
    save.resolve({ ok: true, soulSignature: 'v2' })
    await save.promise
    mocks.readZtcSharedHub.mockResolvedValue({ ...hub, soul: 'Saved v2', soulSignature: 'v2' })
    render(<ZtcSharedBotHubCard activeTab="instructions" />)
    expect(await screen.findByDisplayValue('Original')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Reload disk version/i })).toBeNull()
  })
  it('does not restore a draft after an explicit Escape discard', async () => {
    mocks.readZtcSharedHub.mockResolvedValue({
      folder: '/tmp/escape/_shared',
      soul: 'Saved text',
      soulSignature: 'v1',
      memory: '',
      topics: [],
      defaults: {},
      sharedSkills: []
    })
    const onEscape = vi.fn()
    const confirm = vi.fn(async () => true)
    const first = render(
      <ConfirmationDialogContext.Provider value={confirm}>
        <EscapeHarness onEscape={onEscape} dirty={false} />
        <ZtcSharedBotHubCard activeTab="instructions" />
      </ConfirmationDialogContext.Provider>
    )
    fireEvent.change(await screen.findByDisplayValue('Saved text'), {
      target: { value: 'Discard me' }
    })
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(onEscape).toHaveBeenCalledTimes(1))
    expect(confirm).toHaveBeenCalledOnce()
    first.unmount()
    render(<ZtcSharedBotHubCard activeTab="instructions" />)
    expect(await screen.findByDisplayValue('Saved text')).toBeTruthy()
  })

  it('restores unsaved instructions after leaving the hub, preserving disk conflicts', async () => {
    const hub = {
      folder: '/tmp/journey/_shared',
      soul: 'Original',
      soulSignature: 'v1',
      memory: '',
      topics: [],
      defaults: {},
      sharedSkills: []
    }
    mocks.readZtcSharedHub.mockResolvedValue(hub)
    const first = render(<ZtcSharedBotHubCard defaultTab="instructions" />)
    fireEvent.change(await screen.findByDisplayValue('Original'), {
      target: { value: '未保存的章程' }
    })
    first.unmount()
    mocks.readZtcSharedHub.mockResolvedValue({ ...hub, soul: 'External', soulSignature: 'v2' })
    const second = render(<ZtcSharedBotHubCard defaultTab="instructions" />)
    expect(await screen.findByDisplayValue('未保存的章程')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Reload disk version/i }))
    second.unmount()
    render(<ZtcSharedBotHubCard defaultTab="instructions" />)
    expect(await screen.findByDisplayValue('External')).toBeTruthy()
  })

  it('retains a quick-add draft across tabs, isolates hosts and clears it after save', async () => {
    mocks.readZtcSharedHub.mockResolvedValue({
      folder: '/tmp/journey/_shared',
      soul: 'Original',
      soulSignature: 'v1',
      memory: '',
      topics: [],
      defaults: {},
      sharedSkills: []
    })
    mocks.addZtcSharedMemory.mockResolvedValue({ alreadyInMemory: false })
    const first = render(<ZtcSharedBotHubCard activeTab="memory" />)
    fireEvent.change(await screen.findByLabelText('Add shared memory fact'), {
      target: { value: '财务总监Q3' }
    })
    first.rerender(<ZtcSharedBotHubCard activeTab="instructions" />)
    first.rerender(<ZtcSharedBotHubCard activeTab="memory" />)
    expect(screen.getByDisplayValue('财务总监Q3')).toBeTruthy()
    first.unmount()
    const other = render(
      <ZtcSharedBotHubCard
        activeTab="memory"
        target={{ kind: 'environment', environmentId: 'other' }}
      />
    )
    expect(
      ((await screen.findByLabelText('Add shared memory fact')) as HTMLInputElement).value
    ).toBe('')
    other.unmount()
    const same = render(<ZtcSharedBotHubCard activeTab="memory" />)
    const restored = await screen.findByDisplayValue('财务总监Q3')
    fireEvent.submit(restored.closest('form')!)
    await waitFor(() => expect(screen.queryByDisplayValue('财务总监Q3')).toBeNull())
    same.unmount()
    render(<ZtcSharedBotHubCard activeTab="memory" />)
    expect(
      ((await screen.findByLabelText('Add shared memory fact')) as HTMLInputElement).value
    ).toBe('')
  })

  it('[BS-P0-04] preserves soulDraft on disk conflict and supports Overwrite vs Reload', async () => {
    mocks.readZtcSharedHub.mockResolvedValue({
      folder: '/tmp/_shared',
      soul: '# Disk v1',
      soulSignature: 'sig-1',
      memory: '',
      topics: [],
      defaults: {},
      sharedSkills: []
    })
    mocks.saveZtcSharedSoul
      .mockResolvedValueOnce({
        ok: false,
        conflict: true,
        soul: '# Disk v2 external',
        soulSignature: 'sig-2'
      })
      .mockResolvedValueOnce({
        ok: true,
        soulSignature: 'sig-3'
      })
      .mockResolvedValueOnce({
        ok: false,
        conflict: true,
        soul: '# Disk v4 external',
        soulSignature: 'sig-4'
      })

    const { container } = render(<ZtcSharedBotHubCard defaultTab="instructions" />)
    const textarea = (await screen.findByRole('textbox')) as HTMLTextAreaElement
    expect(textarea.value).toBe('# Disk v1')

    fireEvent.change(textarea, { target: { value: '# My unsaved edit' } })
    expect(container.querySelector('[data-pelago-unsaved-dirty="true"]')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Save/i }))

    await waitFor(() => {
      expect(container.querySelector('[data-pelago-soul-conflict]')).not.toBeNull()
    })
    expect(textarea.value).toBe('# My unsaved edit')

    fireEvent.click(screen.getByRole('button', { name: /Overwrite with my draft/i }))
    await waitFor(() => {
      expect(mocks.saveZtcSharedSoul).toHaveBeenNthCalledWith(2, '# My unsaved edit', 'sig-2', undefined)
    })
    expect(container.querySelector('[data-pelago-soul-conflict]')).toBeNull()

    // Trigger another conflict and verify explicit Reload disk version restores disk text.
    fireEvent.change(textarea, { target: { value: '# Another local draft' } })
    fireEvent.click(screen.getByRole('button', { name: /Save/i }))
    await waitFor(() => {
      expect(container.querySelector('[data-pelago-soul-conflict]')).not.toBeNull()
    })
    fireEvent.click(screen.getByRole('button', { name: /Reload disk version/i }))
    expect(textarea.value).toBe('# Disk v4 external')
    expect(container.querySelector('[data-pelago-soul-conflict]')).toBeNull()
  })

  it('[BS-P0-04] confirms before Escape navigates away when a dirty editor is mounted', async () => {
    const onEscape = vi.fn()
    const confirmMock = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    render(
      <ConfirmationDialogContext.Provider value={confirmMock}>
        <EscapeHarness onEscape={onEscape} dirty />
      </ConfirmationDialogContext.Provider>
    )

    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => {
      expect(confirmMock).toHaveBeenCalledTimes(1)
    })
    expect(onEscape).not.toHaveBeenCalled()

    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => {
      expect(onEscape).toHaveBeenCalledTimes(1)
    })
  })

  it('paginates large model catalogs at 50 rows and mounts Specialties popovers lazily', () => {
    const entries = Array.from({ length: 120 }, (_, i) => makeCatalogEntry(i))
    render(
      <PelagoModelCatalogTable
        entries={entries}
        globRules={[]}
        newDiscoveryCount={0}
        loading={false}
        busy={false}
        onPatchRow={vi.fn()}
        onResetPattern={vi.fn()}
        onRefresh={vi.fn()}
        onOpenAddCustom={vi.fn()}
      />
    )

    expect(screen.getByText(/Showing 50 \/ 120 models/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Show more \(70 remaining\)/i })).toBeTruthy()
    // Specialties PopoverContent is lazily unmounted when closed.
    expect(screen.queryByText(/Best-fit tasks/i)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Show more \(70 remaining\)/i }))
    expect(screen.getByText(/Showing 100 \/ 120 models/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Show more \(20 remaining\)/i })).toBeTruthy()
  })

  it('shows accurate Showing X / Y badge, pagination, and status filter on PelagoRecentRunsList', () => {
    const runs = Array.from({ length: 25 }, (_, i) =>
      makePipelineRun(i, i < 5 ? 'failed' : 'completed')
    )
    render(<PelagoRecentRunsList runs={runs} maxItems={15} totalPipelines={2} totalRuns={105} onSelectRun={vi.fn()} />)

    expect(screen.getByText('105')).toBeTruthy()
    expect(screen.getByText(/Showing 15 \/ 25/i)).toBeTruthy()
    const showMore = screen.getByRole('button', { name: /Show more \(10 remaining\)/i })
    fireEvent.click(showMore)
    expect(screen.queryByRole('button', { name: /Show more/i })).toBeNull()
    expect(screen.getByText('25')).toBeTruthy()
  })

  it('surfaces toast.error instead of swallowing failures when clearing global default model', async () => {
    mocks.updateSettings.mockRejectedValueOnce(new Error('disk full'))
    render(<PelagoModelFabricDefaultStrip providers={[]} routeGroups={[]} />)

    fireEvent.click(screen.getByRole('button', { name: /Clear/i }))
    await waitFor(() => {
      expect(mocks.toastError).toHaveBeenCalledWith('disk full')
    })
  })
})
