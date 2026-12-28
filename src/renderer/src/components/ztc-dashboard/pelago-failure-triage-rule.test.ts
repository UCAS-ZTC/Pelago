import { describe, expect, it } from 'vitest'
import { evaluateZtcCondition } from '../../../../shared/ztc-events/ztc-event-matcher'
import type { ZtcEventEnvelope } from '../../../../shared/ztc-events/ztc-event-types'
import { buildFailureTriageRule } from './pelago-failure-triage-rule'

describe('failure triage rule', () => {
  const rule = buildFailureTriageRule('system', ((_key: string, fallback: string) => fallback) as never)
  const wakes = (type: string, payload: Record<string, unknown>) =>
    rule.eventTypes?.includes(type) === true &&
    evaluateZtcCondition(rule.routes?.[0]?.when, { type, payload, result: {} } as ZtcEventEnvelope)

  it('covers routines, workers and chat turns', () => {
    expect(wakes('automation.failed', { automationId: 'a' })).toBe(true)
    expect(wakes('worker.failed', { dispatchId: 'd' })).toBe(true)
    expect(wakes('bot.turn.failed', { botId: 'writer' })).toBe(true)
  })

  it('never wakes the triage employee for their own failed turn or for a failure already reported', () => {
    expect(wakes('bot.turn.failed', { botId: 'system' })).toBe(false)
    expect(wakes('bot.turn.failed', { botId: 'writer', delegationHandled: true })).toBe(false)
    expect(wakes('bot.turn.failed', { botId: 'writer', automationHandled: true })).toBe(false)
  })
})
