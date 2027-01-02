import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdsOutsideWords } from '../../../shared/ztc-bots/pelago-outside-words'
import { pelagoWorkNotice } from '../../../shared/ztc-bots/pelago-work-notice'
import type { BotRunFields } from '../bot-run-message-body'

const runs = vi.hoisted((): { run?: unknown; from?: unknown }[] => [])
vi.mock('../bot-chat-session', () => ({
  runtimeBotChats: () => ({
    sendToChat: async (_bot: string, _text: string, from: unknown, run: unknown) => {
      runs.push({ from, run })
      return { sessionId: 'chat', outcome: { kind: 'sent', clientMessageId: 'm' } }
    }
  }),
  startBotSession: async (_runtime: unknown, _bot: unknown, options: { sessionId: string; message: { run: unknown } }) => {
    runs.push({ run: options.message.run })
    return options.sessionId
  }
}))
vi.mock('../pelago-model-routing/pelago-auto-routing', () => ({
  PelagoPolicyRouteBlockedError: class extends Error {},
  resolveTaskRouteForBot: async () => null
}))

import { eventHoldsOutsideWords, wakeBotFromZtcEvent } from './ztc-event-bot-wake'

const runtime = {
  pelagoOrg: { listDepartments: async () => [] },
  bots: { list: () => [{ id: 'servers', name: 'Servers', paused: false, chatSessionId: null, agent: 'pelago-direct' }] }
} as never
const wake = async (event: { type: string; source: string }, target: 'chat' | 'new_chat') => {
  await wakeBotFromZtcEvent(runtime, { botId: 'servers', prompt: 'p', target, event: event as never })
  return runs.at(-1)!
}

describe('an employee called by an event rule', () => {
  beforeEach(() => {
    runs.length = 0
  })

  it.each(['chat', 'new_chat'] as const)('is not treated as talking to a stranger (%s)', async (target) => {
    const inside = await wake({ type: 'automation.failed', source: 'automation:1' }, target)
    expect(inside.from).toBeUndefined()
    const { memorySource, origin } = inside.run as BotRunFields
    expect(origin).toBeUndefined()
    expect(holdsOutsideWords(memorySource)).toBe(false)
    const outside = (await wake({ type: 'server.disk_low', source: 'local.webhook' }, target)).run as BotRunFields
    expect(holdsOutsideWords(outside.memorySource)).toBe(true)
    // Both are still shown as a rule's, never as the owner's words.
    const text = 'Look.\n\n[Event: server.disk_low \u00b7 rule: Disk \u00b7 correlation: c]\n<<<\n{}\n>>>'
    for (const source of [memorySource, outside.memorySource]) {
      expect(
        pelagoWorkNotice({ blocks: [{ type: 'text', text }], memorySource: source } as never)?.mark
      ).toEqual({ kind: 'event', origin: 'event' })
    }
  })

  it('knows which events an employee or an outside program could have written', () => {
    const outside = (type: string, source = 'bot:x') => eventHoldsOutsideWords({ type, source })
    expect(outside('delegation.reported')).toBe(false)
    expect(outside('bot.turn.completed')).toBe(false)
    expect(outside('bot.custom')).toBe(true)
    expect(outside('paper.published')).toBe(true)
    expect(outside('card.action')).toBe(true)
    expect(outside('local.webhook.x', 'local.webhook')).toBe(true)
  })
})
