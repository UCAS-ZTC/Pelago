import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentSessionResumeMarker } from '../../../../shared/agent-session/lifecycle/resume/agent-session-resume-marker'
import type { AgentSessionRestartActivity } from '../../../../shared/agent-session/lifecycle/stopping/agent-session-restart-activity'
import {
  automaticallyContinuable,
  recordAutomaticContinuations
} from './agent-session-recovery-automatic-ledger'
import { AgentSessionRecoveryCapsule } from './agent-session-recovery-capsule'

const ledger = { taken: {}, passed: [], dismissed: [] }

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function cut(
  activity?: AgentSessionRestartActivity,
  overrides: Partial<AgentSessionResumeMarker> = {}
): AgentSessionResumeMarker {
  return {
    sessionId: 'chat',
    work: { kind: 'turn', id: 't1' },
    recordedAt: 1,
    trigger: 'quit',
    providerHandleRoot: 'root',
    teardownId: 'teardown',
    ...(activity ? { activity } : {}),
    ...overrides
  }
}

describe('automatic continuation after a restart', () => {
  it('starts no agent for a chat only waiting on its person, but resumes its cut background work', () => {
    const question = { kind: 'question' as const, label: 'Which branch?' }
    expect(
      automaticallyContinuable(
        ledger,
        cut({ state: 'blocked', prompts: [question], tasks: [] }),
        10
      )
    ).toBe(false)
    expect(
      automaticallyContinuable(
        ledger,
        cut({
          state: 'blocked',
          prompts: [question],
          tasks: [{ kind: 'command', label: 'build' }]
        }),
        10
      )
    ).toBe(true)
    // A cut subagent may be the one asking: it waits with the prompt.
    expect(
      automaticallyContinuable(
        ledger,
        cut({ state: 'blocked', prompts: [question], tasks: [{ kind: 'agent', label: 'review' }] }),
        10
      )
    ).toBe(false)
  })

  it('allows at most 1 automatic resume per handed work item across restarts and persists the count to disk', async () => {
    const workKey = 'delegation:D-42:r0'
    const first = cut(undefined, { work: { kind: 'turn', id: 't1' }, recordedAt: 1_000 })
    const second = cut(undefined, {
      work: { kind: 'turn', id: 't2' },
      teardownId: 'teardown-2',
      recordedAt: 10 * 60_000
    })

    // Pure ledger check: even with a brand-new turn id and past the 5-minute window, same workKey is blocked.
    expect(automaticallyContinuable(ledger, first, 1_000, workKey)).toBe(true)
    const afterFirst = recordAutomaticContinuations(
      ledger,
      [first],
      1_000,
      new Map([[first.sessionId, workKey]])
    )
    expect(automaticallyContinuable(afterFirst, second, 10 * 60_000, workKey)).toBe(false)
    // A genuinely new revision of the delegation gets its own 1 budget.
    expect(automaticallyContinuable(afterFirst, second, 10 * 60_000, 'delegation:D-42:r1')).toBe(
      true
    )

    // Disk persistence across two separate AgentSessionRecoveryCapsule instances (two restarts).
    const dir = await mkdtemp(join(tmpdir(), 'pelago-auto-ledger-'))
    tempDirs.push(dir)
    const workKeys = new Map([[first.sessionId, workKey]])

    const run1 = new AgentSessionRecoveryCapsule(dir)
    await run1.record([first], 1_000)
    const reserved1 = await run1.beginResume([first.sessionId], 'op-1', 1_100, true, workKeys)
    expect(reserved1.map((m) => m.sessionId)).toEqual(['chat'])
    await run1.completeResume('op-1', [first.sessionId], 1_200)

    const persisted = JSON.parse(
      await readFile(join(dir, 'agent-session-recovery-automatic.json'), 'utf8')
    ) as { handedWork?: Record<string, { at: number; sessionId: string }> }
    expect(persisted.handedWork?.[workKey]).toEqual({ at: 1_100, sessionId: 'chat' })

    // Second restart with a fresh capsule instance reading disk: must NOT auto-resume again; stays pending for owner.
    const run2 = new AgentSessionRecoveryCapsule(dir)
    await run2.record([second], 2_000)
    const reserved2 = await run2.beginResume([second.sessionId], 'op-2', 2_100, true, workKeys)
    expect(reserved2).toEqual([])
    expect((await run2.list(2_100)).map((m) => m.work.id)).toEqual(['t2'])
  })
})
