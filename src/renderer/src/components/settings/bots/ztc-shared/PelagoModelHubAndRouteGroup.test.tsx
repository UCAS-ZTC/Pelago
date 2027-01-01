// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  type ModelFabricProvider,
  type ModelFabricRouteGroup
} from '../../../../../../shared/model-fabric/model-fabric-schemas'

const mocks = vi.hoisted(() => ({
  fetchPelagoModelCatalog: vi.fn(),
  upsertModelFabricRouteGroup: vi.fn(),
  deleteModelFabricRouteGroup: vi.fn(),
  updateSettings: vi.fn(),
  currentDefault: null as { providerId: string; modelId: string } | null,
  fabricOnChangedCapture: undefined as (() => void) | undefined
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() }
}))
vi.mock('@/store/index', () => {
  const getState = () => ({
    settings: { pelagoDefaultModelFabric: mocks.currentDefault },
    updateSettings: (...args: unknown[]) => mocks.updateSettings(...args)
  })
  const useAppStore = Object.assign(
    (selector: (s: ReturnType<typeof getState>) => unknown) => selector(getState()),
    { getState }
  )
  return { useAppStore }
})
vi.mock('./pelago-model-registry-client', () => ({
  autoRecommendPelagoModels: vi.fn(),
  deletePelagoModelOverride: vi.fn(),
  fetchPelagoModelCatalog: (...args: unknown[]) => mocks.fetchPelagoModelCatalog(...args),
  importPelagoModelOverrides: vi.fn(),
  parsePelagoModelImportJson: vi.fn(),
  resetPelagoModelOverrides: vi.fn(),
  savePelagoModelPolicy: vi.fn(),
  setPelagoModelOverride: vi.fn()
}))
vi.mock('./pelago-model-fabric-client', () => ({
  upsertModelFabricRouteGroup: (...args: unknown[]) => mocks.upsertModelFabricRouteGroup(...args),
  deleteModelFabricRouteGroup: (...args: unknown[]) => mocks.deleteModelFabricRouteGroup(...args),
  listModelFabricProviders: vi.fn(async () => ({
    providers: [],
    routeGroups: [],
    status: { listening: false, inUseByProvider: {} }
  }))
}))
vi.mock('./PelagoModelFabricSection', () => ({
  PelagoModelFabricSection: ({ onChanged }: { onChanged?: () => void }) => {
    mocks.fabricOnChangedCapture = onChanged
    return (
      <button type="button" data-testid="trigger-fabric-change" onClick={() => onChanged?.()}>
        Mutate Fabric
      </button>
    )
  }
}))
vi.mock('@/components/pelago-org/PelagoModelRoutingRoiStrip', () => ({
  PelagoModelRoutingRoiStrip: () => null
}))
vi.mock('./PelagoModelCatalogTable', () => ({
  PelagoModelCatalogTable: () => <div data-testid="catalog-table" />
}))
vi.mock('./PelagoModelTierSlotsSection', () => ({
  PelagoModelTierSlotsSection: () => <div data-testid="tier-slots" />
}))
vi.mock('./PelagoModelRegistryDialogs', () => ({
  PelagoModelImportConfirmDialog: () => null,
  PelagoModelPolicyDefaultsBar: () => null,
  PelagoModelResetConfirmDialog: () => null
}))
vi.mock('./PelagoModelCustomRuleDialog', () => ({
  PelagoModelCustomRuleDialog: () => null
}))
vi.mock('./PelagoModelFabricRouteGroupTargets', () => ({
  PelagoModelFabricRouteGroupTargets: () => <div data-testid="rg-targets" />
}))
vi.mock('./PelagoModelFabricRoutingSelects', () => ({
  PelagoModelFabricCacheAffinitySelect: () => <div data-testid="rg-affinity" />
}))

import { PelagoModelFabricRouteGroupsBlock } from './PelagoModelFabricRouteGroupsBlock'
import { PelagoModelFabricRouteGroupSheet } from './PelagoModelFabricRouteGroupSheet'
import { PelagoModelRegistryHubTab } from './PelagoModelRegistryHubTab'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.fabricOnChangedCapture = undefined
  mocks.currentDefault = null
  mocks.updateSettings.mockResolvedValue(undefined)
  mocks.fetchPelagoModelCatalog.mockResolvedValue({
    entries: [],
    overrides: [],
    companyPolicy: {},
    newDiscoveryCount: 0
  })
})

afterEach(() => {
  cleanup()
})

describe('Model Hub auto-refresh and Route Group disable cleanup', () => {
  it('passes onChanged to PelagoModelFabricSection and refreshes the model catalog immediately on provider mutations', async () => {
    render(<PelagoModelRegistryHubTab target={{ kind: 'local' }} />)

    // The section is drawn only after the first catalog has arrived, not when it is asked for.
    const trigger = await screen.findByTestId('trigger-fabric-change')
    expect(mocks.fetchPelagoModelCatalog).toHaveBeenCalledTimes(1)
    expect(mocks.fabricOnChangedCapture).toBeTypeOf('function')

    fireEvent.click(trigger)
    await waitFor(() => {
      expect(mocks.fetchPelagoModelCatalog).toHaveBeenCalledWith(
        { includeExcluded: true, refresh: true },
        { kind: 'local' }
      )
    })
  })

  it('clears pelagoDefaultModelFabric when disabling the currently active default route group', async () => {
    const group: ModelFabricRouteGroup = {
      id: 'fast-pool',
      label: 'Fast Pool',
      strategy: 'cheapest',
      enabled: true,
      targets: [{ providerId: 'deepseek', modelId: 'deepseek-chat' }],
      createdAt: 1,
      updatedAt: 1
    }
    const providers: ModelFabricProvider[] = [
      {
        id: 'deepseek',
        label: 'DeepSeek',
        presetId: 'deepseek',
        protocol: 'openai-chat',
        baseUrl: 'https://api.deepseek.com',
        authHeaderMode: 'bearer',
        enabled: true,
        models: [{ id: 'deepseek-chat', label: 'DeepSeek Chat' }],
        keys: [],
        failover: { maxRetries: 1, cooldownMs: 1000 }
      } as unknown as ModelFabricProvider
    ]
    mocks.currentDefault = { providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID, modelId: 'fast-pool' }
    mocks.upsertModelFabricRouteGroup.mockResolvedValue({
      routeGroup: { ...group, enabled: false }
    })
    const onSaved = vi.fn()

    render(
      <PelagoModelFabricRouteGroupSheet
        open
        group={group}
        targetKey="local"
        providers={providers}
        existingIds={new Set(['fast-pool'])}
        target={{ kind: 'local' }}
        onOpenChange={vi.fn()}
        onSaved={onSaved}
        onDeleted={vi.fn()}
      />
    )

    fireEvent.click(screen.getByRole('switch'))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(mocks.upsertModelFabricRouteGroup).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'fast-pool', enabled: false }),
        { kind: 'local' }
      )
    })
    expect(mocks.updateSettings).toHaveBeenCalledWith({ pelagoDefaultModelFabric: null })
    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'fast-pool', enabled: false })
    )
  })

  it('clears pelagoDefaultModelFabric when disabling the default route group via inline switch in RouteGroupsBlock (BUG-H2)', async () => {
    const group: ModelFabricRouteGroup = {
      id: 'fast-pool',
      label: 'Fast Pool',
      strategy: 'cheapest',
      enabled: true,
      targets: [{ providerId: 'deepseek', modelId: 'deepseek-chat', enabled: true }],
      createdAt: 1,
      updatedAt: 1
    }
    const providers: ModelFabricProvider[] = [
      {
        id: 'deepseek',
        label: 'DeepSeek',
        presetId: 'deepseek',
        protocol: 'openai-chat',
        baseUrl: 'https://api.deepseek.com',
        authHeaderMode: 'none',
        enabled: true,
        models: [{ id: 'deepseek-chat', displayName: 'DeepSeek Chat', enabled: true }],
        keys: [],
        failover: { maxRetries: 1, cooldownMs: 1000 }
      } as unknown as ModelFabricProvider
    ]
    mocks.currentDefault = { providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID, modelId: 'fast-pool' }
    mocks.upsertModelFabricRouteGroup.mockResolvedValue({
      routeGroup: { ...group, enabled: false }
    })
    const onChanged = vi.fn()

    render(
      <PelagoModelFabricRouteGroupsBlock
        providers={providers}
        routeGroups={[group]}
        targetKey="local"
        target={{ kind: 'local' }}
        onChanged={onChanged}
      />
    )

    fireEvent.click(screen.getByRole('switch'))
    await waitFor(() => {
      expect(mocks.upsertModelFabricRouteGroup).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'fast-pool', enabled: false }),
        { kind: 'local' }
      )
    })
    expect(mocks.updateSettings).toHaveBeenCalledWith({ pelagoDefaultModelFabric: null })
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('clears pelagoDefaultModelFabric when saving an enabled route group whose targets are not runnable (BUG-H2)', async () => {
    const group: ModelFabricRouteGroup = {
      id: 'broken-pool',
      label: 'Broken Pool',
      strategy: 'cheapest',
      enabled: true,
      targets: [{ providerId: 'deepseek', modelId: 'deepseek-chat', enabled: true }],
      createdAt: 1,
      updatedAt: 1
    }
    const providers: ModelFabricProvider[] = [
      {
        id: 'deepseek',
        label: 'DeepSeek',
        presetId: 'deepseek',
        protocol: 'openai-chat',
        baseUrl: 'https://api.deepseek.com',
        authHeaderMode: 'bearer',
        enabled: true,
        models: [{ id: 'deepseek-chat', displayName: 'DeepSeek Chat', enabled: true }],
        keys: [], // Missing enabled key -> route group is NOT runnable!
        failover: { maxRetries: 1, cooldownMs: 1000 }
      } as unknown as ModelFabricProvider
    ]
    mocks.currentDefault = { providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID, modelId: 'broken-pool' }
    mocks.upsertModelFabricRouteGroup.mockResolvedValue({ routeGroup: group })

    render(
      <PelagoModelFabricRouteGroupSheet
        open
        group={group}
        targetKey="local"
        providers={providers}
        existingIds={new Set(['broken-pool'])}
        target={{ kind: 'local' }}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(mocks.upsertModelFabricRouteGroup).toHaveBeenCalledTimes(1)
    })
    expect(mocks.updateSettings).toHaveBeenCalledWith({ pelagoDefaultModelFabric: null })
  })
})
