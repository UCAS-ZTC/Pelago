// Unit tests for W0-02: AgentAwakeService in-process Direct/Pipeline leases (with 45s tail grace) & automatic install blocking.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  powerMonitor: { on: vi.fn(), off: vi.fn() },
  powerSaveBlocker: { start: vi.fn(), stop: vi.fn(), isStarted: vi.fn(() => false) }
}))

import {
  _resetActivePelagoPipelineRunsForTests,
  registerActivePelagoPipelineRun
} from '../bots/pelago-pipelines/pelago-pipeline-active-registry'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { quitKeepsStructuredAgent } from '../native-chat/agent-session-wire/termination/structured-agent-session-quit-keeps-agent'
import {
  _resetActivePelagoDirectTurnsForTests,
  registerActivePelagoDirectTurn
} from '../pelago-direct/pelago-direct-active-turns-registry'
import { hasAutomaticInstallBlockingWork } from '../updater/lifecycle/automatic-install-blocking-work'
import {
  AGENT_AWAKE_IN_PROCESS_TAIL_GRACE_MS,
  AgentAwakeService
} from './agent-awake-service'
import {
  _resetInProcessAwakeLeasesForTests,
  listActiveInProcessAwakeLeases,
  subscribeInProcessAwakeLeases
} from './in-process-awake-leases'

function makeFakeBlocker() {
  let nextId = 1
  const active = new Set<number>()
  return {
    active,
    start: vi.fn((_type: 'prevent-app-suspension' | 'prevent-display-sleep') => {
      const id = nextId++
      active.add(id)
      return id
    }),
    stop: vi.fn((id: number) => {
      active.delete(id)
    }),
    isStarted: vi.fn((id: number) => active.has(id))
  }
}

function makeNoopAssertion() {
  return {
    start: vi.fn(() => false),
    stop: vi.fn(),
    dispose: vi.fn()
  }
}

describe('W0-02: AgentAwakeService Direct + Pipelines lease & 45s tail grace', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-26T06:00:00Z'))
    _resetInProcessAwakeLeasesForTests()
    _resetActivePelagoDirectTurnsForTests()
    _resetActivePelagoPipelineRunsForTests()
    setStructuredAgentSessionHost(null)
  })

  afterEach(() => {
    _resetInProcessAwakeLeasesForTests()
    _resetActivePelagoDirectTurnsForTests()
    _resetActivePelagoPipelineRunsForTests()
    setStructuredAgentSessionHost(null)
    vi.useRealTimers()
  })

  it('keeps the computer awake during active Pelago Direct turns and through the 45-second tail grace window', () => {
    const blocker = makeFakeBlocker()
    const awake = new AgentAwakeService({
      blocker,
      linuxAssertion: makeNoopAssertion(),
      macosAssertion: makeNoopAssertion(),
      now: () => Date.now(),
      platform: 'win32',
      powerMonitor: null
    })
    awake.setMode('auto')
    const unsub = subscribeInProcessAwakeLeases((ev) => {
      if (ev.type === 'acquired') {
        awake.beginInProcessWorkLease(ev.leaseKey)
      } else {
        awake.endInProcessWorkLease(ev.leaseKey)
      }
    })

    try {
      expect(AGENT_AWAKE_IN_PROCESS_TAIL_GRACE_MS).toBe(45_000)
      expect(awake.getStatus().active).toBe(false)
      expect(blocker.active.size).toBe(0)

      const releaseDirect = registerActivePelagoDirectTurn({
        sessionId: 'sess-direct-1',
        turnId: 'turn-1',
        workspaceId: 'ws-1',
        startedAt: Date.now()
      })
      expect(awake.getStatus().active).toBe(true)
      expect(awake.getWorkingAgentCount()).toBe(1)
      expect(blocker.active.size).toBe(1)

      // Turn finishes -> active count drops to 0, but blocker stays held for 45s tail grace.
      releaseDirect()
      expect(awake.getWorkingAgentCount()).toBe(0)
      expect(awake.getStatus().active).toBe(true)
      expect(blocker.active.size).toBe(1)

      // At +30s, still inside 45s tail grace; starting a follow-up step keeps sleep inhibition uninterrupted.
      vi.advanceTimersByTime(30_000)
      expect(awake.getStatus().active).toBe(true)
      expect(blocker.stop).not.toHaveBeenCalled()

      const releaseDirect2 = registerActivePelagoDirectTurn({
        sessionId: 'sess-direct-1',
        turnId: 'turn-2',
        workspaceId: 'ws-1',
        startedAt: Date.now()
      })
      vi.advanceTimersByTime(20_000) // Past original 45s mark, still running turn-2!
      expect(awake.getStatus().active).toBe(true)
      expect(blocker.stop).not.toHaveBeenCalled()

      // End turn-2 and let full 45s tail grace expire -> blocker releases cleanly.
      releaseDirect2()
      vi.advanceTimersByTime(44_999)
      expect(awake.getStatus().active).toBe(true)
      vi.advanceTimersByTime(2)
      expect(awake.getStatus().active).toBe(false)
      expect(blocker.active.size).toBe(0)
    } finally {
      unsub()
      awake.dispose()
    }
  })

  it('keeps the computer awake during active Pelago SOP Pipeline runs including pre-existing synced leases', () => {
    const blocker = makeFakeBlocker()
    const releasePipe = registerActivePelagoPipelineRun({
      runId: 'prun-1',
      pipelineId: 'pipe-1',
      pipelineName: 'Nightly Release',
      worktreeId: 'ws-1',
      startedAt: Date.now()
    })

    const awake = new AgentAwakeService({
      blocker,
      linuxAssertion: makeNoopAssertion(),
      macosAssertion: makeNoopAssertion(),
      now: () => Date.now(),
      platform: 'win32',
      powerMonitor: null
    })
    awake.setMode('auto')
    awake.syncInProcessWorkLeases(listActiveInProcessAwakeLeases().map((l) => l.leaseKey))
    const unsub = subscribeInProcessAwakeLeases((ev) => {
      if (ev.type === 'acquired') {
        awake.beginInProcessWorkLease(ev.leaseKey)
      } else {
        awake.endInProcessWorkLease(ev.leaseKey)
      }
    })

    try {
      expect(awake.getStatus().active).toBe(true)
      expect(blocker.active.size).toBe(1)

      releasePipe()
      // Tail grace still active immediately after pipeline completes.
      expect(awake.getStatus().active).toBe(true)
      vi.advanceTimersByTime(AGENT_AWAKE_IN_PROCESS_TAIL_GRACE_MS + 5)
      expect(awake.getStatus().active).toBe(false)
      expect(blocker.active.size).toBe(0)
    } finally {
      unsub()
      awake.dispose()
    }
  })

  it('blocks automatic update installs for BOTH active Pelago Direct sessions (via agentsStoppedByQuit) AND active Pelago Pipelines', () => {
    // Baseline: idle -> not blocking.
    expect(hasAutomaticInstallBlockingWork()).toBe(false)

    // 1. Regression lock: in-process Pelago Direct is never kept alive by daemon relay across quit.
    expect(
      quitKeepsStructuredAgent('sess-direct-quit', {
        agent: 'pelago-direct',
        phase: 'ready',
        keptByDaemon: false
      } as never)
    ).toBe(false)

    // Mock structured host reporting active pelago-direct session in agentsStoppedByQuit():
    setStructuredAgentSessionHost({
      reads: {
        agentsStoppedByQuit: () => [
          {
            sessionId: 'sess-direct-quit',
            agent: 'pelago-direct',
            worktreeId: 'ws-1',
            title: 'Direct Task'
          }
        ]
      }
    } as never)
    expect(hasAutomaticInstallBlockingWork()).toBe(true)

    // Clear Direct host -> back to false.
    setStructuredAgentSessionHost(null)
    expect(hasAutomaticInstallBlockingWork()).toBe(false)

    // 2. Regression lock: active Pelago SOP Pipeline blocks automatic update install.
    const releasePipeline = registerActivePelagoPipelineRun({
      runId: 'prun-block-1',
      pipelineId: 'pipe-deploy',
      pipelineName: 'Deploy Pipeline',
      worktreeId: 'ws-1',
      startedAt: Date.now()
    })
    expect(hasAutomaticInstallBlockingWork()).toBe(true)

    releasePipeline()
    expect(hasAutomaticInstallBlockingWork()).toBe(false)
  })
})
