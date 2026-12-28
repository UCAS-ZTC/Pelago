// @vitest-environment happy-dom
// A newcomer adding a first model provider: what is asked, and what is said once it was tried.
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { translate } from '@/i18n/i18n'
import type {
  ModelFabricPresetId,
  ModelFabricProvider
} from '../../../../../../shared/model-fabric/model-fabric-schemas'

const mocks = vi.hoisted(() => ({
  addKey: vi.fn(),
  removeKey: vi.fn(),
  probe: vi.fn(),
  sync: vi.fn(),
  upsert: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: { success: mocks.success, warning: mocks.warning, error: mocks.error }
}))
vi.mock('./pelago-model-fabric-client', () => ({
  addModelFabricKey: mocks.addKey,
  detectLocalMagpieProvider: vi.fn(),
  probeModelFabricEndpoint: mocks.probe,
  removeModelFabricKey: mocks.removeKey,
  syncModelFabricModels: mocks.sync,
  upsertModelFabricProvider: mocks.upsert
}))

import { PelagoModelFabricAddDialog } from './PelagoModelFabricAddDialog'
import { PelagoWelcomeModelConnect } from '@/components/ztc-dashboard/PelagoWelcomeModelConnect'
import { MODEL_FABRIC_PRESETS } from '../../../../../../shared/model-fabric/model-fabric-presets'
import { PelagoModelFabricEndpointActions } from './PelagoModelFabricMagpieProbeBox'
import { useModelFabricRowActions } from './use-model-fabric-row-actions'

const KEY = ['sk', 'example', 'first'].join('-')
const NEXT_KEY = ['sk', 'example', 'second'].join('-')
const RAW_401 = 'HTTP 401: {"error":{"message":"Incorrect API key provided"}}'

function provider(overrides: Partial<ModelFabricProvider> = {}): ModelFabricProvider {
  return {
    id: 'openai',
    label: 'OpenAI',
    presetId: 'openai',
    protocol: 'openai-responses',
    baseUrl: 'https://api.openai.com/v1',
    authHeaderMode: 'bearer',
    enabled: true,
    keys: [],
    models: [{ id: 'gpt-5', enabled: true }],
    failover: { cooldownMs: 60_000, maxAttempts: 2 },
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

function withKey(keyId: string): ModelFabricProvider {
  return provider({
    keys: [
      { keyId, label: 'Primary', maskedTail: '••••', enabled: true, order: 0, addedAt: 1 }
    ]
  })
}

function openDialog(presetId: ModelFabricPresetId) {
  const handlers = { onOpenChange: vi.fn(), onPartialSave: vi.fn(), onCreated: vi.fn() }
  render(
    <PelagoModelFabricAddDialog
      open
      initialPresetId={presetId}
      existingIds={new Set()}
      target={{ kind: 'local' }}
      {...handlers}
    />
  )
  return handlers
}

const add = () => fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
const typeKey = (value: string) =>
  fireEvent.change(screen.getByLabelText(/API Key/), { target: { value } })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.upsert.mockResolvedValue({ provider: provider() })
  mocks.addKey.mockResolvedValue({ provider: withKey('key-1') })
  mocks.removeKey.mockResolvedValue({ provider: provider() })
})

afterEach(cleanup)

describe('adding the first model provider', () => {
  it('stays open and asks for the key at the key field when a known provider has none', () => {
    const { onCreated } = openDialog('openai')
    add()

    expect(screen.getByRole('alert').textContent).toMatch(/Enter an API key first/)
    expect(screen.getByLabelText(/API Key/).getAttribute('aria-invalid')).toBe('true')
    expect(mocks.upsert).not.toHaveBeenCalled()
    expect(onCreated).not.toHaveBeenCalled()

    typeKey(KEY)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows where to get a key for every provider that needs one', () => {
    const missing = MODEL_FABRIC_PRESETS.filter(
      (preset) => preset.requiresApiKey && preset.id !== 'custom' && !preset.keyPageUrl
    )
    expect(missing.map((preset) => preset.id)).toEqual([])
    const urls = MODEL_FABRIC_PRESETS.flatMap((preset) => preset.keyPageUrl ?? [])
    expect(urls.every((url) => url.startsWith('https://'))).toBe(true)

    const openUrl = vi.fn()
    vi.stubGlobal('api', { shell: { openUrl } })
    openDialog('deepseek')
    fireEvent.click(screen.getByRole('button', { name: /Create one on the DeepSeek website/ }))
    expect(openUrl).toHaveBeenCalledWith('https://platform.deepseek.com/api_keys')
    vi.unstubAllGlobals()
  })

  it('opens the settings from the setup guide when the model cannot be used yet', async () => {
    mocks.sync.mockResolvedValue({
      probe: { ok: false, latencyMs: 5, discoveredModels: [], error: 'fetch failed' },
      provider: withKey('key-1')
    })
    const onChanged = vi.fn()
    const onOpenChange = vi.fn()
    render(
      <PelagoWelcomeModelConnect
        open
        onOpenChange={onOpenChange}
        target={{ kind: 'local' }}
        onChanged={onChanged}
      />
    )
    typeKey(KEY)
    add()

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(await screen.findByDisplayValue('https://api.openai.com/v1')).toBeTruthy()
    expect(onChanged).toHaveBeenCalled()
  })

  it('says the models can be used once the connection check passed', async () => {
    mocks.sync.mockResolvedValue({
      probe: { ok: true, statusCode: 200, latencyMs: 5, discoveredModels: [] },
      provider: withKey('key-1')
    })
    const { onCreated } = openDialog('openai')
    typeKey(KEY)
    add()

    await waitFor(() => expect(onCreated).toHaveBeenCalled())
    expect(mocks.success.mock.calls[0]?.[0]).toMatch(/OpenAI.*can be used now/)
  })

  it('keeps the dialog open on a refused key, says so in plain words, and replaces it with the next one', async () => {
    mocks.sync.mockResolvedValueOnce({
      probe: { ok: false, statusCode: 401, latencyMs: 5, discoveredModels: [], error: RAW_401 },
      provider: withKey('key-1')
    })
    const { onCreated, onPartialSave, onOpenChange } = openDialog('openai')
    typeKey(KEY)
    add()

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/refused this API key/)
    expect(alert.textContent).not.toContain('401')
    // A refused key is not kept, so that nothing takes the provider for a working one.
    expect(mocks.removeKey).toHaveBeenCalledWith('openai', 'key-1', { kind: 'local' })
    expect(onPartialSave).toHaveBeenLastCalledWith(expect.objectContaining({ keys: [] }))
    expect(onCreated).not.toHaveBeenCalled()
    expect(mocks.success).not.toHaveBeenCalled()

    mocks.sync.mockResolvedValueOnce({
      probe: { ok: true, statusCode: 200, latencyMs: 5, discoveredModels: [] },
      provider: withKey('key-2')
    })
    typeKey(NEXT_KEY)
    add()
    await waitFor(() => expect(onCreated).toHaveBeenCalled())
    expect(mocks.removeKey).toHaveBeenCalledTimes(1)
    expect(mocks.addKey).toHaveBeenLastCalledWith(
      expect.objectContaining({ providerId: 'openai', secret: NEXT_KEY }),
      { kind: 'local' }
    )
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('still saves offline, and says the models cannot be used yet', async () => {
    mocks.sync.mockRejectedValue(new Error('fetch failed'))
    const { onCreated } = openDialog('openai')
    typeKey(KEY)
    add()

    await waitFor(() => expect(onCreated).toHaveBeenCalled())
    expect(mocks.success).not.toHaveBeenCalled()
    expect(mocks.warning.mock.calls[0]?.[0]).toMatch(/cannot be reached.*cannot be used yet/)
  })

  it('adds a local Ollama without any key', async () => {
    const ollama = provider({
      id: 'ollama',
      label: 'Ollama',
      presetId: 'ollama',
      authHeaderMode: 'none',
      models: []
    })
    mocks.upsert.mockResolvedValue({ provider: ollama })
    mocks.sync.mockResolvedValue({
      probe: { ok: true, statusCode: 200, latencyMs: 5, discoveredModels: [] },
      provider: ollama
    })
    const { onCreated } = openDialog('ollama')
    add()

    await waitFor(() => expect(onCreated).toHaveBeenCalled())
    expect(mocks.warning.mock.calls[0]?.[0]).toMatch(/no model is turned on yet/)
  })

  it('shows only the choice and the key for a known provider, and every detail for a custom one', () => {
    openDialog('openai')
    expect(screen.getByLabelText(/API Key/)).toBeTruthy()
    expect(screen.queryByLabelText('Base URL')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /^Advanced/ }))
    expect(screen.getByLabelText('Base URL')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /^Custom/ }))
    expect(screen.getByLabelText('Base URL')).toBeTruthy()
  })

  it('lists Ollama and the custom endpoint without a scroll area of their own', () => {
    openDialog('openai')
    for (const name of [/^Ollama/, /^Custom/]) {
      const grid = screen.getByRole('button', { name }).parentElement
      expect(grid?.className).not.toMatch(/max-h-|overflow-y/)
    }
  })
})

describe('testing a saved provider', () => {
  it('says what a refused key means and keeps the raw answer behind the details', () => {
    render(
      <PelagoModelFabricEndpointActions
        busy={false}
        saving={false}
        probing={false}
        syncing={false}
        isEndpointDirty={false}
        isMetaDirty={false}
        canSave
        provider={withKey('key-1')}
        probeResult={{
          ok: false,
          normalizedBaseUrl: 'https://api.openai.com/v1',
          statusCode: 401,
          latencyMs: 5,
          discoveredModels: [],
          error: RAW_401
        }}
        onProbe={vi.fn()}
        onSync={vi.fn()}
        onSave={vi.fn()}
      />
    )
    const alert = screen.getByRole('alert')
    expect(alert.querySelector('p')?.textContent).toMatch(/refused this API key/)
    const details = alert.querySelector('details')
    expect(details?.open).toBe(false)
    expect(details?.textContent).toContain(RAW_401)
  })

  it('says the same from the provider list', async () => {
    mocks.probe.mockResolvedValue({
      ok: false,
      statusCode: 401,
      latencyMs: 5,
      discoveredModels: [],
      error: RAW_401
    })
    const { result } = renderHook(() =>
      useModelFabricRowActions({
        targetKey: 'local',
        mountedRef: { current: true },
        targetKeyRef: { current: 'local' },
        onUpsertLocal: vi.fn(),
        t: translate
      })
    )
    act(() => result.current.handleQuickProbe(withKey('key-1')))
    await waitFor(() => expect(mocks.warning).toHaveBeenCalled())
    expect(mocks.warning.mock.calls[0]?.[0]).toMatch(/refused this API key/)
    expect(mocks.error).not.toHaveBeenCalled()
  })
})
