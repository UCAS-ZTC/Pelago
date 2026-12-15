import { describe, expect, it } from 'vitest'
import { pickTuiAgent } from './tui-agent-selection'

describe('pickTuiAgent Pelago Direct fallback policy', () => {
  it('does not silently substitute pelago-direct when an explicit external default is unavailable or filtered out', () => {
    // Explicit external default unavailable as CLI or chat -> must return null, NOT pelago-direct.
    expect(
      pickTuiAgent('claude', [], [], (agent) => agent === 'pelago-direct', ['claude'])
    ).toBeNull()

    // Explicit external default detected on PATH but filtered out by pelagoEnabledExternalAgents -> must NOT substitute pelago-direct.
    expect(
      pickTuiAgent('claude', ['claude'], [], (agent) => agent === 'pelago-direct', [])
    ).toBeNull()
  })

  it('keeps pelago-direct fallback when default is null/undefined or explicitly pelago-direct', () => {
    expect(
      pickTuiAgent(null, ['claude'], [], (agent) => agent === 'pelago-direct', [])
    ).toBe('pelago-direct')

    expect(
      pickTuiAgent(undefined, [], [], (agent) => agent === 'pelago-direct', [])
    ).toBe('pelago-direct')

    expect(
      pickTuiAgent('pelago-direct', [], [], (agent) => agent === 'pelago-direct', [])
    ).toBe('pelago-direct')
  })
})
