import { describe, expect, it } from 'vitest'
import type { Bot } from '../bot-types'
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

  it('finds the chief of staff by title, and else whoever leads the others', () => {
    const titled = bot('titled', 'Ann', { org: { title: '\u5e55\u50da\u957f' } } as Partial<Bot>)
    const lead = bot('lead', 'Ben')
    const report = bot('report', 'Cid', { org: { managerBotId: 'lead' } } as Partial<Bot>)
    expect(pickTriageBot([WRITER, titled])?.id).toBe('titled')
    expect(pickTriageBot([WRITER, report, lead])?.id).toBe('lead')
  })

  it('never picks a paused employee', () => {
    expect(pickTriageBot([WRITER, { ...SYSTEM, paused: true }])?.id).toBe('writer')
  })
})
