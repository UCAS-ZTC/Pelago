// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'

const mocks = vi.hoisted(() => ({
  detectedIds: null as TuiAgent[] | null,
  settings: {
    pelagoEnabledExternalAgents: [] as TuiAgent[],
    disabledTuiAgents: [] as TuiAgent[]
  } as Record<string, unknown> | null
}))

vi.mock('@/lib/agent-session/launch/inventory/useDetectedAgents', () => ({
  useDetectedAgents: () => ({ detectedIds: mocks.detectedIds })
}))
vi.mock('@/store/index', () => ({
  useAppStore: (selector: (s: { settings: typeof mocks.settings }) => unknown) =>
    selector({ settings: mocks.settings })
}))
vi.mock('@/store/slices/runtime-status/views/use-runtime-status-view', () => ({
  useRuntimeHostStatusViewSelector: () => null
}))

import { useMcpServerAgents } from './mcp-server-agents'

describe('useMcpServerAgents Plan A gating', () => {
  beforeEach(() => {
    mocks.detectedIds = ['claude', 'codex', 'cursor', 'copilot', 'opencode2', 'grok']
    mocks.settings = { pelagoEnabledExternalAgents: [], disabledTuiAgents: [] }
  })

  afterEach(cleanup)

  it('exposes only built-in pelago-direct on local host when pelagoEnabledExternalAgents is empty', () => {
    const { result } = renderHook(() => useMcpServerAgents({ kind: 'local' }))
    expect(result.current).toEqual(['pelago-direct'])
  })

  it('exposes explicitly enabled external MCP agents (including opencode2 -> opencode mapping)', () => {
    mocks.settings = {
      pelagoEnabledExternalAgents: ['claude', 'opencode2'],
      disabledTuiAgents: []
    }
    const { result } = renderHook(() => useMcpServerAgents({ kind: 'local' }))
    expect(result.current).toEqual(['pelago-direct', 'claude', 'opencode'])
  })
})
