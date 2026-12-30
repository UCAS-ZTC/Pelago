// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelFabricProvider } from '../../../../shared/model-fabric/model-fabric-schemas'

const mocks = vi.hoisted(() => ({
  listProviders: vi.fn(),
  upsert: vi.fn(),
  addKey: vi.fn(),
  sync: vi.fn(),
  removeKey: vi.fn(),
  probe: vi.fn(),
  emitBotsChanged: vi.fn(),
  toastSuccess: vi.fn(),
  toastWarning: vi.fn(),
  toastError: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: {
    success: mocks.toastSuccess,
    warning: mocks.toastWarning,
    error: mocks.toastError
  }
}))
vi.mock('@/components/settings/bots/ztc-shared/pelago-model-fabric-client', () => ({
  listModelFabricProviders: mocks.listProviders,
  upsertModelFabricProvider: mocks.upsert,
  addModelFabricKey: mocks.addKey,
  syncModelFabricModels: mocks.sync,
  removeModelFabricKey: mocks.removeKey,
  probeModelFabricEndpoint: mocks.probe,
  detectLocalMagpieProvider: vi.fn()
}))
vi.mock('@/components/ztc-dashboard/use-pelago-host-selection', () => ({
  useSelectedPelagoHostId: () => 'local'
}))
vi.mock('@/lib/bots-changed-window-event', () => ({
  emitBotsChangedWindowEvent: mocks.emitBotsChanged,
  onBotsChanged: () => () => undefined
}))

import { openPelagoModelConnectDialog } from '@/components/settings/navigation/open-model-connect-dialog'
import { PelagoConnectModelStep } from './PelagoConnectModelStep'
import { PelagoModelConnectMount } from './PelagoModelConnectMount'

const KEY = ['sk', 'example', 'home'].join('-')

function makeProvider(withKey: boolean): ModelFabricProvider {
  return {
    id: 'openai',
    label: 'OpenAI',
    presetId: 'openai',
    protocol: 'openai-responses',
    baseUrl: 'https://api.openai.com/v1',
    authHeaderMode: 'bearer',
    enabled: true,
    keys: withKey
      ? [{ keyId: 'k1', label: 'Primary', maskedTail: '••••', enabled: true, order: 0, addedAt: 1 }]
      : [],
    models: [{ id: 'gpt-5', enabled: true }],
    failover: { cooldownMs: 60_000, maxAttempts: 2 },
    createdAt: 1,
    updatedAt: 1
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.listProviders.mockResolvedValue({ providers: [], routeGroups: [] })
  mocks.upsert.mockResolvedValue({ provider: makeProvider(false) })
  mocks.addKey.mockResolvedValue({ provider: makeProvider(true) })
  mocks.sync.mockResolvedValue({
    probe: { ok: true, statusCode: 200, latencyMs: 5, discoveredModels: [] },
    provider: makeProvider(true)
  })
})

afterEach(cleanup)

describe('PelagoModelConnectMount direct connect flow', () => {
  it('opens the add-model dialog right over the current view, closes on success, and notifies listeners without navigating away', async () => {
    render(
      <div data-testid="home-surface">
        <PelagoConnectModelStep
          waitingCount={1}
          onConnect={() => openPelagoModelConnectDialog({ kind: 'local' })}
        />
        <PelagoModelConnectMount />
      </div>
    )

    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Connect a model' }))

    expect(await screen.findByRole('dialog')).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/API Key/), { target: { value: KEY } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByTestId('home-surface')).toBeTruthy()
    expect(mocks.emitBotsChanged).toHaveBeenCalledWith('local', { kinds: ['settings'] })
  })
})
