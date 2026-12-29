import { describe, expect, it } from 'vitest'
import type { PelagoPipelineStepExecution } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { stepResultWords } from './pelago-run-step-words'

const t = ((_key: string, english: string) => english) as never
const step = (fields: Record<string, unknown>): PelagoPipelineStepExecution =>
  ({ status: 'completed', gateResult: null, output: null, ...fields }) as never

describe('what a step came to', () => {
  it('is never a piece of code for a condition or a check', () => {
    expect(
      stepResultWords(step({ nodeKind: 'branch', output: { matched: true, branch: 'then' } }), t)
    ).toMatch(/condition is met/)
    expect(
      stepResultWords(step({ nodeKind: 'branch', output: { matched: false, branch: 'else' } }), t)
    ).toMatch(/condition is not met/)
    const gate = { passed: true, reason: 'Passed', decision: 'approved' }
    expect(stepResultWords(step({ nodeKind: 'gate_step', output: { x: 1 }, gateResult: gate }), t)).toBeNull()
    expect(
      stepResultWords(step({ nodeKind: 'gate_step', gateResult: { ...gate, decisionNote: 'Fine by me' } }), t)
    ).toBe('Fine by me')
  })

  it('stays the answer of an employee', () => {
    expect(stepResultWords(step({ nodeKind: 'agent_step', output: { summary: 'Done' } }), t)).toBe('Done')
  })
})
