import { describe, expect, it } from 'vitest'
import type { PelagoDelegationRecord } from './pelago-delegation-contract'
import { delegationAsksOwner, delegationNeedsOwner, EMPLOYEE_ANSWER_MS } from './pelago-owner-attention'

const NOW = 10 * EMPLOYEE_ANSWER_MS
const task = (
  status: PelagoDelegationRecord['status'],
  issuerBotId: string | null,
  waitedMs = 0
) => delegationNeedsOwner({ status, issuerBotId, updatedAt: NOW - waitedMs }, NOW)

describe('tasks that wait for the owner', () => {
  it('are the ones the owner gave, as soon as they are reported or in trouble', () => {
    for (const status of ['submitted', 'failed', 'escalated', 'stalled'] as const) {
      expect([status, task(status, null)]).toEqual([status, true])
    }
    expect(task('in_progress', null)).toBe(false)
    expect(task('accepted', null)).toBe(false)
  })

  it('are not the ones a manager gave, unless the manager leaves them lying', () => {
    expect(task('submitted', 'lead')).toBe(false)
    expect(task('failed', 'lead', EMPLOYEE_ANSWER_MS - 1)).toBe(false)
    expect(task('submitted', 'lead', EMPLOYEE_ANSWER_MS)).toBe(true)
    expect(task('accepted', 'lead', EMPLOYEE_ANSWER_MS)).toBe(false)
  })

  it('do not include a patrol that found nothing', () => {
    const reported = { status: 'submitted', issuerBotId: null, updatedAt: NOW, title: 'Patrol' } as const
    expect(delegationAsksOwner({ ...reported, summary: 'HEARTBEAT_OK' }, NOW)).toBe(false)
    expect(delegationAsksOwner({ ...reported, summary: 'Two orders are late' }, NOW)).toBe(true)
    expect(delegationAsksOwner({ ...reported, status: 'accepted', summary: 'Done' }, NOW)).toBe(false)
  })
})
