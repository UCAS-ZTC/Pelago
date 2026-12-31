// Regression tests for D029:
// When update-recovery snapshot pruning takes longer than continueAfterRestart, launch.taken
// must still resolve with the reserved rows (not []), and waitForReservationIfStarted must not
// unblock before snapshot pruning finishes.
import { describe, expect, it, vi } from 'vitest'
import type { StructuredAgentSessionResumeCandidate } from '../../../native-chat/agent-session-wire/recovery/structured-agent-session-restart-resume-set'
import {
  StructuredAgentSessionLaunchContinuationOnce,
  type StructuredAgentSessionLaunchContinuationDeps
} from './structured-agent-session-launch-continuation'

function makeCandidate(sessionId: string): StructuredAgentSessionResumeCandidate {
  return {
    sessionId,
    workspaceId: 'folder::/bots/alice',
    agent: 'pelago-direct',
    work: { kind: 'turn', id: `turn-${sessionId}` },
    trigger: 'quit',
    recordedAt: 1_500,
    latestPrompt: 'Continue interrupted work',
    executionHostId: 'local',
    workspaceKind: 'folder'
  }
}

describe('launch continuation waits for snapshot pruning before resolving taken (D029)', () => {
  it('delivers reserved rows to launch.taken when pruneUpdateSnapshot finishes after continueAfterRestart', async () => {
    const candidate = makeCandidate('sess-fast-1')
    const pruneDeferred = Promise.withResolvers<void>()
    let pruneDone = false
    const pruneUpdateSnapshot = vi.fn(async () => {
      await pruneDeferred.promise
      pruneDone = true
    })

    const deps: StructuredAgentSessionLaunchContinuationDeps = {
      restartResume: {
        adoptCrashCuts: async () => 0,
        passOverAutomatic: async () => {},
        list: async () => [candidate],
        listFailures: async () => [],
        continueAfterRestart: async (_ids, _owner, _audience, options) => {
          options?.onReserved?.([candidate])
          // Return immediately before pruneUpdateSnapshot settles.
          return {
            resumed: [],
            continued: [{ sessionId: candidate.sessionId, outcome: 'continued' as const }]
          }
        }
      },
      store: {
        listHeldSessionIds: () => [],
        replacedRuntime: () => undefined
      },
      startedAt: 2_000,
      previousRunStartedAt: async () => 1_000,
      resumeWorkOnRestart: () => true,
      handedWork: {
        waitUntilReady: async () => {},
        classify: async () => ({
          workKeys: new Map([[candidate.sessionId, 'work-1']]),
          blocked: new Set<string>()
        }),
        pruneUpdateSnapshot
      }
    }

    const once = new StructuredAgentSessionLaunchContinuationOnce()
    once.start(deps)

    await vi.waitFor(() => expect(pruneUpdateSnapshot).toHaveBeenCalledWith(['sess-fast-1']))

    // While pruning is still in flight, waitForReservationIfStarted must stay pending.
    let waitResolved = false
    const waitPromise = once.waitForReservationIfStarted().then(() => {
      waitResolved = true
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(waitResolved).toBe(false)

    pruneDeferred.resolve()
    await waitPromise
    expect(pruneDone).toBe(true)

    const taken = await once.taken
    expect(taken).toHaveLength(1)
    expect(taken[0]?.sessionId).toBe('sess-fast-1')
  })

  it('holds waitForReservationIfStarted until handed-work-only snapshot pruning completes', async () => {
    const candidate = makeCandidate('sess-handed-1')
    const pruneDeferred = Promise.withResolvers<void>()
    let pruneDone = false
    const pruneUpdateSnapshot = vi.fn(async () => {
      await pruneDeferred.promise
      pruneDone = true
    })

    const deps: StructuredAgentSessionLaunchContinuationDeps = {
      restartResume: {
        adoptCrashCuts: async () => 0,
        passOverAutomatic: async () => {},
        list: async () => [candidate],
        listFailures: async () => [],
        continueAfterRestart: async (_ids, _owner, _audience, options) => {
          options?.onReserved?.([candidate])
          return {
            resumed: [],
            continued: [{ sessionId: candidate.sessionId, outcome: 'continued' as const }]
          }
        }
      },
      store: {
        listHeldSessionIds: () => [],
        replacedRuntime: () => undefined
      },
      startedAt: 2_000,
      previousRunStartedAt: async () => 1_000,
      resumeWorkOnRestart: () => false,
      handedWork: {
        waitUntilReady: async () => {},
        classify: async () => ({
          workKeys: new Map([[candidate.sessionId, 'work-handed-1']]),
          blocked: new Set<string>()
        }),
        pruneUpdateSnapshot
      }
    }

    const once = new StructuredAgentSessionLaunchContinuationOnce()
    once.start(deps)

    await vi.waitFor(() => expect(pruneUpdateSnapshot).toHaveBeenCalledWith(['sess-handed-1']))

    let waitResolved = false
    const waitPromise = once.waitForReservationIfStarted().then(() => {
      waitResolved = true
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(waitResolved).toBe(false)

    pruneDeferred.resolve()
    await waitPromise
    expect(pruneDone).toBe(true)
    expect(await once.taken).toEqual([])
  })
})
