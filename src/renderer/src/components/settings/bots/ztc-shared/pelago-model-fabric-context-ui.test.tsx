// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModelFabricProvider } from '../../../../../../shared/model-fabric/model-fabric-schemas'
import { NativeChatCompactionRow } from '../../../native-chat/messages/notices/NativeChatCompactionRow'
import {
  formatContextWindowBadge,
  resolveModelContextDraft
} from './PelagoModelFabricContextEditor'

const mocks = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  replaceModels: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    error: (...args: unknown[]) => mocks.toastError(...args)
  }
}))

vi.mock('./pelago-model-fabric-client', () => ({
  replaceModelFabricModels: (...args: unknown[]) => mocks.replaceModels(...args)
}))

vi.mock('./PelagoModelFabricDefaultStrip', () => ({
  PelagoDefaultModelPinButton: () => null,
  clearGlobalDefaultModelFabricIf: vi.fn()
}))

import { PelagoModelFabricModelList } from './PelagoModelFabricModelList'

function makeOllamaProvider(overrides: Partial<ModelFabricProvider> = {}): ModelFabricProvider {
  return {
    id: 'ollama-local',
    label: 'Ollama Local',
    presetId: 'ollama',
    protocol: 'openai-chat',
    baseUrl: 'http://127.0.0.1:11434/v1',
    authHeaderMode: 'none',
    enabled: true,
    keys: [],
    models: [
      { id: 'qwen2.5:7b', discovered: true, enabled: true },
      { id: 'tinyllama:latest', contextWindow: 8192, supportsTools: false, discovered: true, enabled: true }
    ],
    failover: { cooldownMs: 15_000, maxAttempts: 1 },
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('R3-4 Model Routing Center context window & tool support UI', () => {
  it('formats context badges and validates context drafts cleanly', () => {
    expect(formatContextWindowBadge(undefined)).toBeNull()
    expect(formatContextWindowBadge(512)).toBe('512')
    expect(formatContextWindowBadge(8_192)).toBe('8K')
    expect(formatContextWindowBadge(32_768)).toBe('32K')
    expect(formatContextWindowBadge(65_536)).toBe('64K')
    expect(formatContextWindowBadge(128_000)).toBe('128K')
    expect(formatContextWindowBadge(1_000_000)).toBe('1M')

    expect(
      resolveModelContextDraft({ ctxDraft: '16384', toolsDraft: 'chat-only', invalidMsg: 'invalid' })
    ).toEqual({ kind: 'ok', contextWindow: 16384, supportsTools: false })
    expect(
      resolveModelContextDraft({ ctxDraft: '', toolsDraft: 'auto', invalidMsg: 'invalid' })
    ).toEqual({ kind: 'ok', contextWindow: undefined, supportsTools: undefined })
    expect(
      resolveModelContextDraft({ ctxDraft: '100', toolsDraft: 'auto', invalidMsg: 'invalid' })
    ).toEqual({ kind: 'error', message: 'invalid' })
  })

  it('allows configuring a model context window via presets and persisting via replaceModelFabricModels', async () => {
    const provider = makeOllamaProvider()
    const onUpdated = vi.fn()
    mocks.replaceModels.mockImplementation(async (_providerId: string, nextModels: unknown[]) => ({
      provider: { ...provider, models: nextModels }
    }))

    render(<PelagoModelFabricModelList provider={provider} onUpdated={onUpdated} />)

    // Existing configured chat-only 8K model displays its compact badge.
    expect(screen.getByText(/8K · Chat/i)).toBeTruthy()

    // Open inline context editor on qwen2.5:7b.
    const ctxBtn = screen.getByRole('button', { name: 'Context' })
    fireEvent.click(ctxBtn)

    // Pick 16K preset and click Apply.
    fireEvent.click(screen.getByRole('button', { name: '16K' }))
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))

    await waitFor(() => {
      expect(mocks.replaceModels).toHaveBeenCalledTimes(1)
    })
    const savedModels = mocks.replaceModels.mock.calls[0]?.[1] as Array<{
      id: string
      contextWindow?: number
    }>
    expect(savedModels.find((m) => m.id === 'qwen2.5:7b')?.contextWindow).toBe(16384)
    expect(onUpdated).toHaveBeenCalledTimes(1)
  })

  it('renders NativeChatCompactionRow with count suffix and hover title cleanly', () => {
    render(
      <NativeChatCompactionRow
        label="Context compacted · 18 earlier messages"
        title="Compacted 18 earlier session message(s) into a concise context summary."
      />
    )
    const sep = screen.getByRole('separator', { name: 'Context compacted · 18 earlier messages' })
    expect(sep.getAttribute('title')).toContain('18 earlier session message(s)')
  })
})
