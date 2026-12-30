import { describe, expect, it } from 'vitest'
import { translateZh as t } from '@/i18n/catalog-translate.test-fixture'
import { failureTriageRule } from '../../../../shared/ztc-events/pelago-failure-triage'
import { summarizeZtcEventCondition } from './ztc-event-condition-summary'

const bots = new Map([['system', { name: '系统控制专员' }]])
const say = (condition: unknown) => summarizeZtcEventCondition(condition, bots, t)
const wording = { name: '', description: '', routeName: '', prompt: '' }

describe('when a rule acts, in words', () => {
  it('says what the ready-made failure rule checks, without field names', () => {
    const when = failureTriageRule('system', wording).routes[0]!.when
    expect(say(when)).toEqual({
      kind: 'expr',
      text: '条件：还没有通知过别人，并且是真的出错（不是没活可干或在等你处理），并且不是系统控制专员自己出的错'
    })
    expect(say(failureTriageRule('gone', wording).routes[0]!.when).text).toContain('不是这位员工自己出的错')
  })

  it('says the usual conditions', () => {
    expect(say({ path: 'result.ok', op: '=', value: false }).text).toBe('条件：失败了')
    expect(say({ path: 'result.score', op: '<', value: 90 }).text).toBe('条件：分数低于 90')
    expect(say({ path: 'result.outputPreview', op: 'contains', value: 'error' }).text).toBe(
      '条件：回复内容里有“error”'
    )
  })

  it('gives any other condition a readable form', () => {
    expect(
      say({ any: [{ path: 'payload.build.branch', op: '=', value: 'main' }, { path: 'result.x', op: 'exists' }] }).text
    ).toBe('条件：「branch」是“main”，或者有「x」')
    expect(say({ path: 'payload.a', op: 'in', value: [1, 'b'] }).text).toBe('条件：「a」是其中之一：1, b')
  })

  it('tells always from never', () => {
    expect(say(undefined)).toEqual({ kind: 'any', text: '总是执行' })
    expect(say({ all: [] }).kind).toBe('any')
    expect(say({ any: [] }).kind).toBe('never')
    expect(say({ broken: true })).toEqual({ kind: 'never', text: '从不执行' })
    expect(say({ all: [{ path: 'result.ok', op: '=', value: true }, { any: [] }] }).kind).toBe('never')
  })
})
