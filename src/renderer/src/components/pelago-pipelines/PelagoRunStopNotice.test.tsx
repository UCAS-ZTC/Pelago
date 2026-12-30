// @vitest-environment happy-dom
// Why a run is not going on, in words a person without technical knowledge understands.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  PelagoPipelineRun,
  PelagoPipelineStepExecution
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoRunStopNotice } from './PelagoRunStopNotice'

afterEach(cleanup)

const step = {
  stepExecId: 's1',
  nodeKind: 'agent_step',
  nodeTitle: 'Find news',
  status: 'completed'
} as PelagoPipelineStepExecution

function words(
  overrides: Partial<PelagoPipelineRun>,
  steps: PelagoPipelineStepExecution[] = [step]
): string {
  cleanup()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the notice reads only these fields.
  const run = {
    runId: 'r1',
    status: 'failed',
    pausedReason: null,
    errorMessage: null,
    cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 1 },
    ...overrides
  } as PelagoPipelineRun
  render(<PelagoRunStopNotice run={run} steps={steps} />)
  return screen.queryByRole('status')?.textContent ?? ''
}

describe('a run that stopped', () => {
  it.each([
    ['Step timed out after 180000ms.', 'took longer than allowed', 'full time again'],
    [
      'Pipeline run exceeded maxDurationMs (600000ms).',
      'longer than the 10 minutes',
      'full time again'
    ],
    [
      'Pipeline cost $2.0100 reached maxTotalCostUsd ($2).',
      'limit of $2 for one run',
      'Raise the limit'
    ],
    ['Step "Write" cannot run because bot "Ben" is paused.', 'Ben is paused', 'Resume Ben'],
    [
      'No authorized, healthy model is available within tier ceiling "economy".',
      'No AI model was available',
      'Connect a model'
    ],
    ['Bot "Ben" hit budget hard cap (daily).', 'Ben has used up the budget', 'Raise the budget'],
    ['Gate rejected by owner.', 'You did not agree', 'Go on from the step that failed']
  ])('explains "%s"', (errorMessage, what, next) => {
    const text = words({ errorMessage })
    expect(text).toContain(what)
    expect(text).toContain(next)
    expect(text).toContain('Already done and kept: Find news.')
    expect(text).not.toMatch(/\d+ms|maxTotalCostUsd|maxDurationMs|bot "/)
  })

  it('counts the checks and gives the words of the reviewer', () => {
    const text = words({
      status: 'input-required',
      pausedReason: 'gate_escalated',
      cursor: {
        completedNodeIds: [],
        loopIterations: { loop: 3 },
        escalatedLoopNodeId: 'loop',
        lastFeedback: '检查未通过：没有查到新闻 JSON condition evaluated to false.',
        totalStepExecutions: 6
      }
    })
    expect(text).toContain('The check was done 3 times and never passed, so it waits for you')
    expect(text).toContain('没有查到新闻')
    expect(text).not.toContain('JSON')
  })

  it('says that a tool was not used, and that going on does the step again', () => {
    const text = words({ status: 'input-required', pausedReason: 'gate_escalated' })
    expect(text).toContain('A tool that had to be used was not used')
    expect(text).toContain('Have the step done again')
  })

  it('says what a planned stop waits for, and that nothing is done yet', () => {
    const gate = {
      ...step,
      nodeKind: 'gate_step',
      nodeTitle: 'Look at the report',
      status: 'input-required',
      gateResult: { gateKind: 'human_approval', passed: false, reason: '', evaluatedAt: 1 }
    } as PelagoPipelineStepExecution
    const text = words({ status: 'input-required', pausedReason: 'human_approval' }, [gate])
    expect(text).toContain('asks you: Look at the report')
    expect(text).toContain('No step was finished yet.')
  })

  it('says nothing about a run that goes on or is finished', () => {
    expect(words({ status: 'working' })).toBe('')
    expect(words({ status: 'completed' })).toBe('')
  })
})
