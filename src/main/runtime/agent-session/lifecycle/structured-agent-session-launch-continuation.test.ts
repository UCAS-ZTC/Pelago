import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentSessionResumeMarker } from '../../../../shared/agent-session/lifecycle/resume/agent-session-resume-marker'
import {
  AGENT_SESSION_RESTART_AUTO_CONTINUATION_NOTE,
  restartContinuationMessage
} from '../../../../shared/agent-session/lifecycle/stopping/agent-session-restart-continuation'
import { startStructuredAgentSessionContinuation } from '../../../native-chat/agent-session-wire/recovery/structured-agent-session-restart-continuation'
import type { RestartContinuationOptions } from '../../../native-chat/agent-session-wire/recovery/structured-agent-session-restart-resume-contract'
import {
  resumeStructuredAgentSessionsFromRestart,
  StructuredAgentSessionResumeAdmission
} from '../../../native-chat/agent-session-wire/recovery/structured-agent-session-restart-resume-runner'
import type { StructuredAgentSessionResumeCandidate } from '../../../native-chat/agent-session-wire/recovery/structured-agent-session-restart-resume-set'
import { AgentSessionRecoveryCapsule } from '../records/agent-session-recovery-capsule'
import {
  continueStructuredAgentSessionsAtLaunch,
  type StructuredAgentSessionLaunchContinuationDeps
} from './structured-agent-session-launch-continuation'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function candidateFromMarker(
  marker: AgentSessionResumeMarker,
  agent: 'pelago-direct' | 'antigravity' | 'codex' = 'pelago-direct'
): StructuredAgentSessionResumeCandidate {
  return {
    sessionId: marker.sessionId,
    workspaceId: 'folder::/bots/alice',
    agent,
    work: marker.work,
    trigger: marker.trigger,
    recordedAt: marker.recordedAt,
    latestPrompt: 'Finish delegated report',
    executionHostId: 'local',
    workspaceKind: 'folder'
  }
}

function makeMarker(
  sessionId: string,
  overrides: Partial<AgentSessionResumeMarker> = {}
): AgentSessionResumeMarker {
  return {
    sessionId,
    work: { kind: 'turn', id: `turn-${sessionId}` },
    recordedAt: 1_500,
    trigger: 'quit',
    providerHandleRoot: `root:${sessionId}`,
    teardownId: 'teardown-1',
    ...overrides
  }
}

// What the last run cut and this start left is the same set the restart offer shows, whether or not
// this start continues on its own; only `automatic` says which.
function deps(resumeWorkOnRestart: boolean) {
  const continueAfterRestart = vi.fn(async () => ({ resumed: [], continued: [] }))
  const launch: StructuredAgentSessionLaunchContinuationDeps = {
    restartResume: {
      adoptCrashCuts: async () => 1,
      continueAfterRestart,
      passOverAutomatic: async () => {},
      list: async () => [],
      listFailures: async () => []
    },
    store: {
      listHeldSessionIds: () => ['cut-chat'],
      replacedRuntime: () => ({ runtime: 'last-run', fence: 1, runtimeEnd: 'crash' })
    },
    startedAt: 2_000,
    previousRunStartedAt: async () => 1_000,
    resumeWorkOnRestart: () => resumeWorkOnRestart
  }
  return { launch, continueAfterRestart }
}

/** Backs `restartResume` with a real on-disk `AgentSessionRecoveryCapsule` and real concurrency runner. */
function capsuleBackedRestartResume(input: {
  capsule: AgentSessionRecoveryCapsule
  agents: Record<string, 'pelago-direct' | 'antigravity' | 'codex'>
  now: () => number
  onResume?: (sessionId: string, options?: RestartContinuationOptions) => Promise<'continued' | 'refused'>
}) {
  const admission = new StructuredAgentSessionResumeAdmission(6)
  return {
    adoptCrashCuts: async () => 0,
    passOverAutomatic: (recordedBy: number) => input.capsule.passOverAutomatic(recordedBy, input.now()),
    list: async () =>
      (await input.capsule.list(input.now())).map((m) =>
        candidateFromMarker(m, input.agents[m.sessionId] ?? 'pelago-direct')
      ),
    listFailures: async () =>
      (await input.capsule.listFailed(input.now())).map((f) => ({
        ...candidateFromMarker(f.marker, input.agents[f.marker.sessionId] ?? 'pelago-direct'),
        failedAt: f.failedAt,
        outcome: f.outcome,
        reason: f.reason,
        retryable: true
      })),
    continueAfterRestart: async (
      sessionIds: readonly string[] | undefined,
      owner: string,
      _audience: unknown,
      options?: RestartContinuationOptions
    ) => {
      const opId = `op-${input.now()}-${Math.random().toString(16).slice(2, 6)}`
      const reserved = await input.capsule.beginResume(
        sessionIds,
        opId,
        input.now(),
        options?.automatic === true,
        options?.automaticWorkKeys
      )
      const candidates = reserved.map((m) =>
        candidateFromMarker(m, input.agents[m.sessionId] ?? 'pelago-direct')
      )
      options?.onReserved?.(candidates)
      const continued: { sessionId: string; outcome: 'continued' | 'refused'; reason?: string }[] = []
      const resumed = await resumeStructuredAgentSessionsFromRestart(
        {
          admission,
          ...(options?.maxConcurrency ? { maxConcurrency: options.maxConcurrency } : {}),
          consumeMarker: async () => true,
          resume: async (sessionId) => {
            const verdict = (await input.onResume?.(sessionId, options)) ?? 'continued'
            continued.push(
              verdict === 'continued'
                ? { sessionId, outcome: 'continued' }
                : { sessionId, outcome: 'refused', reason: 'provider_failed' }
            )
            if (verdict === 'refused') {
              throw new Error('provider_failed')
            }
          }
        },
        candidates,
        owner
      )
      const okIds = continued.filter((c) => c.outcome === 'continued').map((c) => c.sessionId)
      const bad = continued.filter((c) => c.outcome !== 'continued')
      if (okIds.length > 0) {
        await input.capsule.completeResume(opId, okIds, input.now())
      }
      if (bad.length > 0) {
        await input.capsule.failResume(
          opId,
          bad.map((b) => ({
            sessionId: b.sessionId,
            failedAt: input.now(),
            outcome: 'refused' as const,
            reason: b.reason ?? 'provider_failed',
            latestPrompt: 'Finish delegated report',
            latestUserItemId: null
          })),
          input.now()
        )
      }
      return { resumed, continued }
    }
  }
}

describe('continueStructuredAgentSessionsAtLaunch', () => {
  it('names the chats the last run cut with the setting off, continuing none', async () => {
    const { launch, continueAfterRestart } = deps(false)
    const settled = await continueStructuredAgentSessionsAtLaunch(launch)
    expect(settled.automatic).toBe(false)
    expect([...settled.cutByLastRun]).toEqual(['cut-chat'])
    expect(continueAfterRestart).not.toHaveBeenCalled()
  })

  it('names the same chats with the setting on when it continued none of them', async () => {
    const settled = await continueStructuredAgentSessionsAtLaunch(deps(true).launch)
    expect(settled.automatic).toBe(true)
    expect([...settled.cutByLastRun]).toEqual(['cut-chat'])
  })

  it('auto-resumes only handed work when setting is off, excludes it from owner offer count, and prunes update snapshot', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pelago-launch-handed-'))
    tempDirs.push(dir)
    const capsule = new AgentSessionRecoveryCapsule(dir)
    await capsule.record([makeMarker('handed-1'), makeMarker('owner-1')], 1_500)

    const events: string[] = []
    const reservedForToast: StructuredAgentSessionResumeCandidate[][] = []
    const seenOptions: RestartContinuationOptions[] = []
    const restartResume = capsuleBackedRestartResume({
      capsule,
      agents: { 'handed-1': 'pelago-direct', 'owner-1': 'pelago-direct' },
      now: () => 2_500,
      onResume: async (sessionId, options) => {
        events.push(`resume:${sessionId}`)
        if (options) {
          seenOptions.push(options)
        }
        return 'continued'
      }
    })

    const settled = await continueStructuredAgentSessionsAtLaunch(
      {
        restartResume,
        store: { listHeldSessionIds: () => [], replacedRuntime: () => undefined },
        startedAt: 2_000,
        previousRunStartedAt: async () => 1_000,
        resumeWorkOnRestart: () => false,
        handedWork: {
          waitUntilReady: async () => {
            events.push('ready')
          },
          classify: async () => ({
            workKeys: new Map([['handed-1', 'delegation:D-1:r0']]),
            blocked: new Set()
          }),
          pruneUpdateSnapshot: async (ids) => {
            events.push(`prune:${ids.join(',')}`)
          }
        }
      },
      (rows) => {
        events.push(`onReserved:${rows.length}`)
        reservedForToast.push(rows)
      }
    )

    expect(settled.automatic).toBe(false)
    expect([...settled.continued]).toEqual(['handed-1'])
    // Only owner-1 remains in pending restart offers ("中断了 1 项"); handed-1 is excluded.
    expect((await restartResume.list()).map((r) => r.sessionId)).toEqual(['owner-1'])
    // launch.taken resolves to [] after pruning update snapshot so owner toast counts only owner-1.
    expect(reservedForToast).toEqual([[]])
    expect(events.indexOf('ready')).toBeLessThan(events.indexOf('resume:handed-1'))
    expect(events.indexOf('prune:handed-1')).toBeLessThan(events.indexOf('onReserved:0'))
    expect(seenOptions[0]?.continuedNote).toBe(AGENT_SESSION_RESTART_AUTO_CONTINUATION_NOTE)
    expect(seenOptions[0]?.maxConcurrency).toBe(2)
  })

  it('auto-resumes at most once across two restarts and hands second interruption or failure back to owner', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pelago-launch-twice-'))
    tempDirs.push(dir)

    // First restart: delegation D-9 auto-resumes once.
    const capsule1 = new AgentSessionRecoveryCapsule(dir)
    await capsule1.record([makeMarker('del-chat', { work: { kind: 'turn', id: 't1' } })], 1_500)
    const resumedRun1: string[] = []
    const rr1 = capsuleBackedRestartResume({
      capsule: capsule1,
      agents: { 'del-chat': 'codex' },
      now: () => 2_500,
      onResume: async (id) => {
        resumedRun1.push(id)
        return 'continued'
      }
    })
    await continueStructuredAgentSessionsAtLaunch({
      restartResume: rr1,
      store: { listHeldSessionIds: () => [], replacedRuntime: () => undefined },
      startedAt: 2_000,
      previousRunStartedAt: async () => 1_000,
      resumeWorkOnRestart: () => false,
      handedWork: {
        waitUntilReady: async () => {},
        classify: async () => ({
          workKeys: new Map([['del-chat', 'delegation:D-9:r0']]),
          blocked: new Set()
        })
      }
    })
    expect(resumedRun1).toEqual(['del-chat'])

    // Second restart (fresh capsule reading disk): same work item interrupted again -> must NOT auto-resume.
    const capsule2 = new AgentSessionRecoveryCapsule(dir)
    await capsule2.record(
      [
        makeMarker('del-chat', {
          work: { kind: 'turn', id: 't2' },
          teardownId: 'teardown-2',
          recordedAt: 4_500
        })
      ],
      4_500
    )
    const resumedRun2: string[] = []
    const rr2 = capsuleBackedRestartResume({
      capsule: capsule2,
      agents: { 'del-chat': 'codex' },
      now: () => 5_500,
      onResume: async (id) => {
        resumedRun2.push(id)
        return 'continued'
      }
    })
    await continueStructuredAgentSessionsAtLaunch({
      restartResume: rr2,
      store: { listHeldSessionIds: () => [], replacedRuntime: () => undefined },
      startedAt: 5_000,
      previousRunStartedAt: async () => 4_000,
      resumeWorkOnRestart: () => false,
      handedWork: {
        waitUntilReady: async () => {},
        classify: async () => ({
          workKeys: new Map([['del-chat', 'delegation:D-9:r0']]),
          blocked: new Set()
        })
      }
    })
    expect(resumedRun2).toEqual([])
    expect((await rr2.list()).map((r) => r.sessionId)).toEqual(['del-chat'])

    // Failure case: auto-resume fails -> moves to failed list and notifies owner instead of looping.
    const capsule3 = new AgentSessionRecoveryCapsule(dir)
    await capsule3.record(
      [makeMarker('fail-chat', { teardownId: 'teardown-3', recordedAt: 7_500 })],
      7_500
    )
    const notifiedFailures: string[][] = []
    const rr3 = capsuleBackedRestartResume({
      capsule: capsule3,
      agents: { 'fail-chat': 'antigravity' },
      now: () => 8_500,
      onResume: async () => 'refused'
    })
    await continueStructuredAgentSessionsAtLaunch({
      restartResume: rr3,
      store: { listHeldSessionIds: () => [], replacedRuntime: () => undefined },
      startedAt: 8_000,
      previousRunStartedAt: async () => 7_000,
      resumeWorkOnRestart: () => false,
      handedWork: {
        waitUntilReady: async () => {},
        classify: async () => ({
          workKeys: new Map([['fail-chat', 'delegation:D-fail:r0']]),
          blocked: new Set()
        }),
        onFailed: (ids) => notifiedFailures.push([...ids])
      }
    })
    expect(notifiedFailures).toEqual([['fail-chat']])
    expect((await rr3.listFailures()).map((f) => f.sessionId)).toEqual(['fail-chat'])
  })

  it('waits until startup readiness resolves and bounds concurrent auto-resumes to at most 2', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pelago-launch-conc-'))
    tempDirs.push(dir)
    const capsule = new AgentSessionRecoveryCapsule(dir)
    const ids = ['h1', 'h2', 'h3', 'h4', 'h5']
    await capsule.record(
      ids.map((id) => makeMarker(id)),
      1_500
    )

    const readyGate = Promise.withResolvers<void>()
    let startedBeforeReady = false
    let readyResolved = false
    let inFlight = 0
    let peakInFlight = 0
    const completed: string[] = []

    const rr = capsuleBackedRestartResume({
      capsule,
      agents: Object.fromEntries(ids.map((id) => [id, 'pelago-direct' as const])),
      now: () => 2_500,
      onResume: async (id) => {
        if (!readyResolved) {
          startedBeforeReady = true
        }
        inFlight += 1
        peakInFlight = Math.max(peakInFlight, inFlight)
        await new Promise((resolve) => setTimeout(resolve, 25))
        inFlight -= 1
        completed.push(id)
        return 'continued'
      }
    })

    const launchPromise = continueStructuredAgentSessionsAtLaunch({
      restartResume: rr,
      store: { listHeldSessionIds: () => [], replacedRuntime: () => undefined },
      startedAt: 2_000,
      previousRunStartedAt: async () => 1_000,
      resumeWorkOnRestart: () => false,
      handedWork: {
        waitUntilReady: () => readyGate.promise,
        classify: async () => ({
          workKeys: new Map(ids.map((id) => [id, `delegation:${id}:r0`])),
          blocked: new Set()
        })
      }
    })

    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(completed).toEqual([])
    readyResolved = true
    readyGate.resolve()

    const settled = await launchPromise
    expect(startedBeforeReady).toBe(false)
    expect(peakInFlight).toBe(2)
    expect(settled.continued.size).toBe(5)
    expect(await rr.list()).toEqual([])
  })

  it('uses the shared continuation prompt without replaying original commands and writes the plain-language auto-resume note', async () => {
    const sentBodies: unknown[] = []
    const writtenNotes: { sessionId: string; text: string; tone?: string }[] = []
    const marker = makeMarker('handed-note')
    const started = await startStructuredAgentSessionContinuation(
      {
        currentFence: () => 1,
        send: async ({ body }) => {
          sentBodies.push(body)
          return { ok: true, value: { submission: { dispatchState: 'accepted' } } }
        },
        awaitHandedOver: async () => ({ dispatchState: 'accepted' }),
        awaitSettlement: async () => ({ dispatchState: 'accepted' }),
        awaitDispatched: async () => ({ dispatchState: 'accepted' }),
        note: async (sessionId, text, tone) => {
          writtenNotes.push({ sessionId, text, tone })
        },
        continuedNote: AGENT_SESSION_RESTART_AUTO_CONTINUATION_NOTE,
        liftRestartHold: async () => {},
        logger: { warn: () => {}, error: () => {} }
      },
      'handed-note',
      marker,
      'cont-op-1'
    )
    if ('verdict' in started) {
      expect((await started.verdict()).outcome).toBe('continued')
    }
    expect(sentBodies).toEqual([
      {
        kind: 'message',
        role: 'user',
        blocks: [{ type: 'text', text: restartContinuationMessage(marker) }]
      }
    ])
    expect(writtenNotes).toEqual([
      { sessionId: 'handed-note', text: AGENT_SESSION_RESTART_AUTO_CONTINUATION_NOTE, tone: undefined }
    ])
  })

  it.each(['pelago-direct', 'antigravity', 'codex'] as const)(
    'auto-resumes interrupted handed work identically for %s when setting is off',
    async (provider) => {
      const dir = await mkdtemp(join(tmpdir(), `pelago-launch-${provider}-`))
      tempDirs.push(dir)
      const capsule = new AgentSessionRecoveryCapsule(dir)
      const sessionId = `handed-${provider}`
      await capsule.record([makeMarker(sessionId)], 1_500)

      const resumed: string[] = []
      const rr = capsuleBackedRestartResume({
        capsule,
        agents: { [sessionId]: provider },
        now: () => 2_500,
        onResume: async (id) => {
          resumed.push(id)
          return 'continued'
        }
      })

      const settled = await continueStructuredAgentSessionsAtLaunch({
        restartResume: rr,
        store: { listHeldSessionIds: () => [], replacedRuntime: () => undefined },
        startedAt: 2_000,
        previousRunStartedAt: async () => 1_000,
        resumeWorkOnRestart: () => false,
        handedWork: {
          waitUntilReady: async () => {},
          classify: async () => ({
            workKeys: new Map([[sessionId, `delegation:D-${provider}:r0`]]),
            blocked: new Set()
          })
        }
      })

      expect(resumed).toEqual([sessionId])
      expect([...settled.continued]).toEqual([sessionId])
      expect(await rr.list()).toEqual([])
    }
  )
})
