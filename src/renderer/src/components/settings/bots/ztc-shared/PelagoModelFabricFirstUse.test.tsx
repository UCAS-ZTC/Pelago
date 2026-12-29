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
import { describeModelFabricCheck } from './pelago-model-fabric-check'
import { PelagoModelFabricCheckNotice } from './PelagoModelFabricCheckNotice'
import { PelagoModelFabricEndpointForm } from './PelagoModelFabricEndpointForm'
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

    expect(screen.getByRole('alert').textContent).toMatch(/Paste an API key first/)
    const keyInput = screen.getByLabelText(/API Key/)
    expect(keyInput.getAttribute('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(keyInput)
    expect(mocks.upsert).not.toHaveBeenCalled()
    expect(onCreated).not.toHaveBeenCalled()

    typeKey(KEY)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('requires a key for Custom Endpoint unless No key needed is chosen, and focuses the key field', async () => {
    const { onCreated } = openDialog('custom')
    fireEvent.change(screen.getByLabelText('Address (Base URL)'), {
      target: { value: 'https://api.example.com/v1' }
    })
    add()

    expect(screen.getByRole('alert').textContent).toMatch(/Paste an API key first/)
    const keyInput = screen.getByLabelText(/API Key/)
    expect(keyInput.getAttribute('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(keyInput)
    expect(mocks.upsert).not.toHaveBeenCalled()
    expect(onCreated).not.toHaveBeenCalled()

    // Selecting "No key needed" clears the requirement and lets the provider connect without a key.
    const noAuthProvider = provider({
      id: 'custom',
      label: 'Custom Endpoint',
      presetId: 'custom',
      baseUrl: 'https://api.example.com/v1',
      authHeaderMode: 'none',
      models: []
    })
    mocks.upsert.mockResolvedValue({ provider: noAuthProvider })
    mocks.sync.mockResolvedValue({
      probe: { ok: true, statusCode: 200, latencyMs: 5, discoveredModels: [{ id: 'm1', enabled: true }] },
      provider: { ...noAuthProvider, models: [{ id: 'm1', enabled: true }] }
    })
    const authTrigger = screen.getByRole('combobox', { name: 'How the key is sent' })
    fireEvent.click(authTrigger)
    fireEvent.click(await screen.findByRole('option', { name: 'No key needed' }))
    expect(screen.queryByRole('alert')).toBeNull()
    add()

    await waitFor(() => expect(onCreated).toHaveBeenCalled())
  })

  it('adds a local service on this computer without requiring a key', async () => {
    const localSvc = provider({
      id: 'magpie-local',
      label: 'Other service on this computer',
      presetId: 'magpie-local',
      baseUrl: 'http://127.0.0.1:3425',
      authHeaderMode: 'none',
      models: []
    })
    mocks.upsert.mockResolvedValue({ provider: localSvc })
    mocks.sync.mockResolvedValue({
      probe: { ok: true, statusCode: 200, latencyMs: 5, discoveredModels: [{ id: 'local-1', enabled: true }] },
      provider: { ...localSvc, models: [{ id: 'local-1', enabled: true }] }
    })
    const { onCreated } = openDialog('magpie-local')
    add()

    await waitFor(() => expect(onCreated).toHaveBeenCalled())
  })

  it('lists services on the web before those on this computer', () => {
    openDialog('openai')
    const names = screen
      .getAllByRole('button')
      .filter((button) => button.hasAttribute('aria-pressed'))
      .map((button) => button.textContent)
    expect(names[0]).toBe('DeepSeek')
    expect(names.slice(-3)).toEqual([
      'Ollama / LM Studio',
      'Other service on this computer',
      expect.stringMatching(/^Custom/)
    ])
    expect(names).toHaveLength(MODEL_FABRIC_PRESETS.length)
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
    expect(screen.getByRole('alert').textContent).toMatch(/cannot be reached.*Check your network/)
    // What a newcomer cannot act on stays folded away.
    expect(screen.queryByLabelText('How the key is sent')).toBeNull()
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
    expect(onCreated.mock.calls[0]?.[1].text).toMatch(/cannot be reached.*cannot be used yet/)
    // The settings open next and say it there; a second copy would cover them.
    expect(mocks.warning).not.toHaveBeenCalled()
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
    expect(onCreated.mock.calls[0]?.[1].text).toMatch(/has no model to use yet/)
  })

  it('shows only the choice and the key for a known provider, and every detail for a custom one', () => {
    openDialog('openai')
    expect(screen.getByLabelText(/API Key/)).toBeTruthy()
    expect(screen.queryByLabelText('Address (Base URL)')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /^Advanced/ }))
    expect(screen.getByLabelText('Address (Base URL)')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /^Custom/ }))
    expect(screen.getByLabelText('Address (Base URL)')).toBeTruthy()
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
      <PelagoModelFabricCheckNotice
        check={describeModelFabricCheck(translate, withKey('key-1'), {
          ok: false,
          statusCode: 401,
          error: RAW_401
        })}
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

describe('correcting the address of a saved provider', () => {
  const WORKS = { ok: true, statusCode: 200, latencyMs: 5, discoveredModels: [] }
  const onUpdated = vi.fn()

  function openSettings(saved: ModelFabricProvider) {
    render(
      <PelagoModelFabricEndpointForm
        provider={saved}
        target={{ kind: 'local' }}
        onUpdated={onUpdated}
      />
    )
  }
  const typeAddress = (value: string) =>
    fireEvent.change(screen.getByLabelText('Address (Base URL)'), { target: { value } })
  const saveAndCheck = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save and check' })

  it('never sends the saved key to a new address: says so, asks for the new key, then tries it', async () => {
    const moved = provider({ baseUrl: 'https://gateway.example.com/v1' })
    mocks.upsert.mockResolvedValue({ provider: moved })
    mocks.sync.mockResolvedValue({ probe: WORKS, provider: withKey('key-1') })
    openSettings(withKey('key-1'))
    expect(screen.queryByLabelText('API key')).toBeNull()

    typeAddress('https://gateway.example.com/v1')
    expect(screen.getByRole('status').textContent).toMatch(/not sent to the new address/)
    expect(saveAndCheck().disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('API key'), { target: { value: NEXT_KEY } })
    fireEvent.click(saveAndCheck())

    await waitFor(() => expect(mocks.success).toHaveBeenCalled())
    expect(mocks.success.mock.calls[0]?.[0]).toMatch(/can be used now/)
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        baseUrl: 'https://gateway.example.com/v1',
        resetKeysOnOriginChange: true
      }),
      { kind: 'local' }
    )
    expect(mocks.addKey).toHaveBeenCalledWith(
      expect.objectContaining({ secret: NEXT_KEY }),
      { kind: 'local' }
    )
    expect(mocks.upsert.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.addKey.mock.invocationCallOrder[0] ?? 0
    )
  })

  it('keeps the key when only the path changes, and still tries the connection', async () => {
    mocks.upsert.mockResolvedValue({ provider: withKey('key-1') })
    mocks.sync.mockResolvedValue({ probe: WORKS, provider: withKey('key-1') })
    openSettings(withKey('key-1'))

    typeAddress('https://api.openai.com/v2')
    expect(screen.queryByLabelText('API key')).toBeNull()
    fireEvent.click(saveAndCheck())

    await waitFor(() => expect(mocks.sync).toHaveBeenCalled())
    expect(mocks.upsert.mock.calls[0]?.[0]).not.toHaveProperty('resetKeysOnOriginChange')
    expect(mocks.addKey).not.toHaveBeenCalled()
  })

  it('drops a refused new key and leaves it in the field to correct', async () => {
    mocks.upsert.mockResolvedValue({ provider: provider() })
    mocks.sync.mockResolvedValue({
      probe: { ...WORKS, ok: false, statusCode: 401, error: RAW_401 },
      provider: withKey('key-1')
    })
    openSettings(provider())

    fireEvent.change(screen.getByLabelText('API key'), { target: { value: KEY } })
    fireEvent.click(saveAndCheck())

    expect((await screen.findByRole('alert')).textContent).toMatch(/refused this API key/)
    expect(mocks.removeKey).toHaveBeenCalledWith('openai', 'key-1', { kind: 'local' })
    expect(onUpdated).toHaveBeenLastCalledWith(expect.objectContaining({ keys: [] }))
    expect(screen.getByLabelText<HTMLInputElement>('API key').value).toBe(KEY)
  })

  it('does not print the key when it cannot be stored', async () => {
    mocks.upsert.mockResolvedValue({ provider: provider() })
    mocks.addKey.mockRejectedValue(new Error(`Vault refused ${KEY}`))
    openSettings(provider())

    fireEvent.change(screen.getByLabelText('API key'), { target: { value: KEY } })
    fireEvent.click(saveAndCheck())

    await waitFor(() => expect(mocks.error).toHaveBeenCalled())
    expect(String(mocks.error.mock.calls[0]?.[0])).not.toContain(KEY)
    expect(mocks.success).not.toHaveBeenCalled()
  })
})
