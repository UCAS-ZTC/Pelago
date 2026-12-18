// [V22-02] Unit tests verifying `mergeDiscoveredModels` / `syncModels` never hijacks enabled selection.
import { describe, expect, it } from 'vitest'
import type { ModelFabricModelEntry } from '../../shared/model-fabric/model-fabric-schemas'
import { mergeDiscoveredModels } from './model-fabric-provider-probe'

describe('[V22-02] mergeDiscoveredModels non-hijacking merge policy', () => {
  it('preserves existing model order/settings and appends newly discovered models disabled when >= 1 model is already enabled', () => {
    const existing: ModelFabricModelEntry[] = [
      {
        id: 'group/gm',
        displayName: 'GM OpenAI',
        tier: 'balanced',
        pricing: { inputPer1MUsd: 1.5, outputPer1MUsd: 6 },
        enabled: true,
        discovered: false
      }
    ]
    const discovered: ModelFabricModelEntry[] = [
      { id: 'group/sonnet5.5', displayName: 'Sonnet 5.5', discovered: true, isRouteGroup: true, enabled: true },
      { id: 'group/claude-opus-5-5', discovered: true, isRouteGroup: true, enabled: true },
      { id: 'group/gm', displayName: 'Upstream GM', discovered: true, isRouteGroup: true, enabled: true },
      { id: 'group/gemini-3', discovered: true, isRouteGroup: true, enabled: true }
    ]

    const merged = mergeDiscoveredModels(existing, discovered)

    // Existing enabled model MUST remain at index 0 with all user settings preserved.
    expect(merged.map((m) => m.id)).toEqual([
      'group/gm',
      'group/sonnet5.5',
      'group/claude-opus-5-5',
      'group/gemini-3'
    ])
    expect(merged[0]).toEqual({
      id: 'group/gm',
      displayName: 'GM OpenAI',
      tier: 'balanced',
      pricing: { inputPer1MUsd: 1.5, outputPer1MUsd: 6 },
      enabled: true,
      discovered: false,
      isRouteGroup: true
    })
    // Every newly discovered model MUST default to enabled: false so active selection is never hijacked.
    expect(merged.slice(1).every((m) => m.enabled === false && m.discovered === true)).toBe(true)
  })

  it('preserves existing mixed enabled/disabled models and treats omitted enabled as enabled', () => {
    const existing: ModelFabricModelEntry[] = [
      { id: 'm-disabled', enabled: false, discovered: true },
      { id: 'm-implicit-enabled', discovered: false }
    ]
    const discovered: ModelFabricModelEntry[] = [
      { id: 'm-new-a', discovered: true, enabled: true },
      { id: 'm-disabled', discovered: true, enabled: true }
    ]

    const merged = mergeDiscoveredModels(existing, discovered)
    expect(merged.map((m) => ({ id: m.id, enabled: m.enabled }))).toEqual([
      { id: 'm-disabled', enabled: false },
      { id: 'm-implicit-enabled', enabled: undefined },
      { id: 'm-new-a', enabled: false }
    ])
  })

  it('enables newly discovered models by default on an empty brand-new provider (0 enabled models)', () => {
    const discovered: ModelFabricModelEntry[] = [
      { id: 'gpt-4o-mini', displayName: 'GPT-4o Mini', discovered: true, enabled: true },
      { id: 'gpt-4.1', discovered: true, enabled: true }
    ]

    const merged = mergeDiscoveredModels([], discovered)
    expect(merged).toEqual([
      { id: 'gpt-4o-mini', displayName: 'GPT-4o Mini', discovered: true, enabled: true },
      { id: 'gpt-4.1', discovered: true, enabled: true }
    ])
  })

  it('keeps existing disabled models disabled while enabling newly discovered models when 0 existing models are enabled', () => {
    const existing: ModelFabricModelEntry[] = [
      { id: 'old-disabled', enabled: false, tier: 'economy', discovered: true }
    ]
    const discovered: ModelFabricModelEntry[] = [
      { id: 'old-disabled', discovered: true, enabled: true },
      { id: 'fresh-model', discovered: true, enabled: true }
    ]

    const merged = mergeDiscoveredModels(existing, discovered)
    expect(merged).toEqual([
      { id: 'old-disabled', enabled: false, tier: 'economy', discovered: true },
      { id: 'fresh-model', discovered: true, enabled: true }
    ])
  })
})
