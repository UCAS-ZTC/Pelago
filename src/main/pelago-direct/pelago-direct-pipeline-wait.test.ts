// "Run it once and show me": the employee waits for the run on the host instead of asking again and again.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { getCollabPipelineRunStatus } from './pelago-direct-collab-pipeline-ops'

const ADA = { id: 'ada', name: 'Ada', org: { role: 'chief' } } as Bot

function runtimeWith(statuses: string[]) {
  const getRun = vi.fn(async () => ({
    runId: 'r1',
    pipelineId: 'p1',
    initiatedByBotId: 'ada',
    status: statuses.length > 1 ? statuses.shift()! : statuses[0]!,
    startedAt: 1,
    settledAt: null,
    errorMessage: null
  }))
  const listStepExecutions = async () => [
    { stepExecId: 's1', nodeId: 'a', nodeTitle: 'Write', status: 'completed', botId: 'ada', output: { summary: 'first draft' } },
    { stepExecId: 's2', nodeId: 'b', nodeTitle: 'Publish', status: 'completed', botId: 'ada', output: { summary: 'Coffee at dawn' } }
  ]
  return { getRun, runtime: { pelagoPipelines: { getRun, listStepExecutions } } as unknown as OrcaRuntimeService }
}
const look = (runtime: OrcaRuntimeService, waitSeconds?: number) =>
  getCollabPipelineRunStatus(runtime, ADA, 'chat', { runId: 'r1', waitSeconds }) as Promise<{
    run: { status: string }
    result: string | null
  }>

describe('looking at a workflow run', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('waits until it has finished and brings the last result', async () => {
    const { runtime, getRun } = runtimeWith(['working', 'working', 'completed'])
    const answer = look(runtime, 60)
    await vi.advanceTimersByTimeAsync(5_000)
    await expect(answer).resolves.toMatchObject({ run: { status: 'completed' }, result: 'Coffee at dawn' })
    expect(getRun).toHaveBeenCalledTimes(3)
  })

  it('comes back at once when it needs somebody, and when the time is up', async () => {
    const needsOwner = runtimeWith(['input-required'])
    await expect(look(needsOwner.runtime, 60)).resolves.toMatchObject({ run: { status: 'input-required' }, result: null })

    const slow = look(runtimeWith(['working']).runtime, 10)
    await vi.advanceTimersByTimeAsync(10_000)
    await expect(slow).resolves.toMatchObject({ run: { status: 'working' }, result: null })
  })

  it('does not wait unless asked', async () => {
    const { runtime, getRun } = runtimeWith(['working', 'completed'])
    await expect(look(runtime)).resolves.toMatchObject({ run: { status: 'working' } })
    expect(getRun).toHaveBeenCalledTimes(1)
  })
})
