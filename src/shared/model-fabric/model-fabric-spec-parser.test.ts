// Unit tests for shared ModelSpec parsing across catalog (`agent@provider::model`), `provider::model`, `provider@model`, and `provider/model` formats.
import { describe, expect, it } from 'vitest'
import { parseModelSpecParts } from './model-fabric-spec-parser'

describe('parseModelSpecParts (I-03)', () => {
  it('parses catalog `<agent>@<provider>::<model>` format without treating agent as providerId', () => {
    expect(parseModelSpecParts('pelago-direct@fake-local::fake-chat')).toEqual({
      agent: 'pelago-direct',
      providerId: 'fake-local',
      modelId: 'fake-chat'
    })
    expect(parseModelSpecParts('claude@openrouter::anthropic/claude-3.5-sonnet')).toEqual({
      agent: 'claude',
      providerId: 'openrouter',
      modelId: 'anthropic/claude-3.5-sonnet'
    })
    expect(parseModelSpecParts('pelago-direct@ollama::qwen2.5:14b')).toEqual({
      agent: 'pelago-direct',
      providerId: 'ollama',
      modelId: 'qwen2.5:14b'
    })
  })

  it('parses `<provider>::<model>` and strips `pelago-direct::` agent prefix', () => {
    expect(parseModelSpecParts('fake-local::fake-chat')).toEqual({
      providerId: 'fake-local',
      modelId: 'fake-chat'
    })
    expect(parseModelSpecParts('ollama::qwen2.5:14b')).toEqual({
      providerId: 'ollama',
      modelId: 'qwen2.5:14b'
    })
    expect(parseModelSpecParts('pelago-direct::fake-chat')).toEqual({
      agent: 'pelago-direct',
      modelId: 'fake-chat'
    })
  })

  it('parses `<provider>@<model>` with `@` taking precedence over `/` in model IDs, while stripping `pelago-direct@`', () => {
    expect(parseModelSpecParts('fake-local@fake-chat')).toEqual({
      providerId: 'fake-local',
      modelId: 'fake-chat'
    })
    expect(parseModelSpecParts('openrouter@anthropic/claude-3.5-sonnet')).toEqual({
      providerId: 'openrouter',
      modelId: 'anthropic/claude-3.5-sonnet'
    })
    expect(parseModelSpecParts('pelago-direct@fake-chat')).toEqual({
      agent: 'pelago-direct',
      modelId: 'fake-chat'
    })
    expect(parseModelSpecParts('pelago-direct@fake-local/fake-chat')).toEqual({
      agent: 'pelago-direct',
      providerId: 'fake-local',
      modelId: 'fake-chat'
    })
  })

  it('parses `<provider>/<model>` while preserving known bare slash model IDs', () => {
    expect(parseModelSpecParts('fake-local/fake-chat')).toEqual({
      providerId: 'fake-local',
      modelId: 'fake-chat'
    })
    expect(parseModelSpecParts('openrouter/anthropic/claude-3.5-sonnet')).toEqual({
      providerId: 'openrouter',
      modelId: 'anthropic/claude-3.5-sonnet'
    })
    expect(
      parseModelSpecParts('anthropic/claude-3.5-sonnet', {
        knownProviderIds: new Set(['openrouter']),
        knownSlashModelIds: new Set(['anthropic/claude-3.5-sonnet'])
      })
    ).toEqual({
      modelId: 'anthropic/claude-3.5-sonnet'
    })
    expect(
      parseModelSpecParts('openrouter/anthropic/claude-3.5-sonnet', {
        knownProviderIds: new Set(['openrouter']),
        knownSlashModelIds: new Set(['anthropic/claude-3.5-sonnet'])
      })
    ).toEqual({
      providerId: 'openrouter',
      modelId: 'anthropic/claude-3.5-sonnet'
    })
  })

  it('handles bare model IDs and empty input cleanly', () => {
    expect(parseModelSpecParts('fake-chat')).toEqual({ modelId: 'fake-chat' })
    expect(parseModelSpecParts('   ')).toEqual({})
  })
})
