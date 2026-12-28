import { describe, expect, it } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { pickTriageBot } from './pelago-triage-bot'

const bot = (id: string, name: string, extra: Partial<Bot> = {}) =>
  ({ id, name, agent: 'pelago-direct', paused: false, ...extra }) as Bot
const chief = (id: string) => bot(id, 'Helper', { org: { role: 'chief' } } as Partial<Bot>)

const WRITER = bot('writer', 'X \u8fd0\u8425\u4e13\u5458')
const SYSTEM = bot('system', '\u7cfb\u7edf\u63a7\u5236\u4e13\u5458')

describe('pickTriageBot', () => {
  it('prefers the employee in charge of the system over the first one hired', () => {
    expect(pickTriageBot([WRITER, chief('chief'), SYSTEM])?.id).toBe('system')
  })

  it('falls back to an engineer, then the chief, then anyone who works', () => {
    expect(pickTriageBot([WRITER, chief('chief'), bot('dev', 'Backend developer')])?.id).toBe('dev')
    expect(pickTriageBot([WRITER, chief('chief')])?.id).toBe('chief')
    expect(pickTriageBot([WRITER])?.id).toBe('writer')
    expect(pickTriageBot([])).toBeNull()
  })

  it('never picks a paused employee', () => {
    expect(pickTriageBot([WRITER, { ...SYSTEM, paused: true }])?.id).toBe('writer')
  })
})
