// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'

const mocks = vi.hoisted(() => ({
  bots: [] as Bot[]
}))

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => mocks.bots
}))
vi.mock('@/lib/bot-host-views', () => ({
  useBotHostOffline: () => false
}))
vi.mock('./use-pelago-host-selection', () => ({
  usePelagoHostSelection: () => ({
    hosts: [{ hostId: LOCAL_EXECUTION_HOST_ID, target: { kind: 'local' as const } }],
    activeHost: { hostId: LOCAL_EXECUTION_HOST_ID, target: { kind: 'local' as const } },
    activeTarget: { kind: 'local' as const },
    hostOptions: [],
    setSelectedHostId: vi.fn()
  })
}))
vi.mock('./ztc-cards-client', () => ({
  useZtcCards: () => ({ cards: [], loading: false, error: null, refresh: vi.fn() }),
  removeZtcCard: vi.fn()
}))
vi.mock('../ztc-events/ztc-events-client', () => ({
  useZtcEventsData: () => ({ rules: [], refresh: vi.fn() })
}))
vi.mock('../pelago-org/pelago-org-client', () => ({
  usePelagoOrgState: () => ({ state: null, refresh: vi.fn() })
}))

import { usePelagoDashboardState } from './use-pelago-dashboard-state'

function makeBot(id: string, name: string, paused: boolean, role: 'chief' | 'member'): Bot {
  return {
    id,
    name,
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'pelago-direct',
    avatar: null,
    paused,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: `sess-${id}`,
    org: { role, managerBotId: null },
    createdAt: 1,
    updatedAt: 1
  }
}

describe('usePelagoDashboardState chiefBot paused fallback (P1-24)', () => {
  it('falls back to a paused chief bot so the home capsule can show its paused state and Resume button', () => {
    mocks.bots = [
      makeBot('chief-1', 'Atlas', true, 'chief'),
      makeBot('member-1', 'Worker', false, 'member')
    ]
    const { result } = renderHook(() => usePelagoDashboardState('cards'))
    expect(result.current.chiefBot?.id).toBe('chief-1')
    expect(result.current.chiefBot?.paused).toBe(true)
  })

  it('prefers an active chief bot over a paused one when both exist', () => {
    mocks.bots = [
      makeBot('chief-paused', 'OldChief', true, 'chief'),
      makeBot('chief-active', 'LiveChief', false, 'chief')
    ]
    const { result } = renderHook(() => usePelagoDashboardState('cards'))
    expect(result.current.chiefBot?.id).toBe('chief-active')
    expect(result.current.chiefBot?.paused).toBe(false)
  })
})
