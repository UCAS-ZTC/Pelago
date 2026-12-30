import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BotChatRow } from '../../shared/bots/bot-chat-row'
import type { HandlerContext } from '../dispatch/dispatch'
import { BOT_HANDLERS } from './bot'
import { formatBotChats, type BotChatsResult } from './bot-chats-format'

const NOW = 1_760_000_000_000

const sampleRows: BotChatRow[] = [
  {
    id: 'home-1',
    title: null,
    lastActivityAt: NOW - 60_000,
    lastAsked: 'Status?',
    lastSaid: 'All clear.',
    home: true,
    self: false,
    closed: false
  },
  {
    id: 'active-task',
    title: 'Awaiting review task',
    lastActivityAt: NOW - 120_000,
    lastAsked: 'Review this',
    lastSaid: 'Submitted report.',
    home: false,
    self: false,
    closed: false
  },
  {
    id: 'fin-1',
    title: 'Accepted drill #1',
    lastActivityAt: NOW - 3_600_000,
    lastAsked: 'Run drill 1',
    lastSaid: 'Passed.',
    home: false,
    self: false,
    closed: false,
    finishedTask: {
      delegationId: 'D-1',
      status: 'accepted',
      finishedAt: NOW - 3_500_000,
      folded: true
    }
  },
  {
    id: 'fin-2',
    title: 'Canceled drill #2',
    lastActivityAt: NOW - 7_200_000,
    lastAsked: 'Run drill 2',
    lastSaid: null,
    home: false,
    self: false,
    closed: false,
    finishedTask: {
      delegationId: 'D-2',
      status: 'canceled',
      finishedAt: NOW - 7_000_000,
      folded: true
    }
  },
  {
    id: 'fin-spoken',
    title: 'Accepted but spoken in recently',
    lastActivityAt: NOW - 300_000,
    lastAsked: 'One more question',
    lastSaid: 'Here you go',
    home: false,
    self: false,
    closed: false,
    finishedTask: {
      delegationId: 'D-3',
      status: 'accepted',
      finishedAt: NOW - 9_000_000,
      folded: false
    }
  }
]

afterEach(() => {
  vi.restoreAllMocks()
})

describe('pelago bot chats finished-task folding', () => {
  it('hides folded finished-task chats by default and appends a footer line with --all', () => {
    const out = formatBotChats({ bot: 'Engineer', chats: sampleRows }, NOW)
    expect(out).toContain('chat:home-1')
    expect(out).toContain('chat:active-task')
    expect(out).toContain('chat:fin-spoken')
    expect(out).not.toContain('chat:fin-1')
    expect(out).not.toContain('chat:fin-2')
    expect(out.trimEnd().split('\n').at(-1)).toBe(
      '2 more finished task chats; add --all to see them.'
    )
  })

  it('shows all finished-task chats when showAll is true without the hidden footer', () => {
    const out = formatBotChats({ bot: 'Engineer', chats: sampleRows }, NOW, { showAll: true })
    expect(out).toContain('chat:home-1')
    expect(out).toContain('chat:fin-1')
    expect(out).toContain('chat:fin-2')
    expect(out).toContain('(finished task)')
    expect(out).not.toContain('add --all to see')
  })

  it('still reports hidden finished tasks cleanly when every chat is folded', () => {
    const out = formatBotChats({ bot: 'Engineer', chats: [sampleRows[2]!] }, NOW)
    expect(out).toContain('1 more finished task chat; add --all to see it.')
    expect(out).not.toContain('has no chat that takes mail')
  })

  it('keeps every entry with its finishedTask marker field in --json output', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const call = vi.fn(async (method: string) => {
      if (method === 'bots.chats') {
        return { result: { bot: 'Engineer', chats: sampleRows } satisfies BotChatsResult }
      }
      throw new Error(`unexpected ${method}`)
    })
    const ctx = {
      flags: new Map<string, string | boolean>(),
      client: { call },
      json: true
    } as unknown as HandlerContext

    await BOT_HANDLERS['bot chats']!(ctx)

    expect(call).toHaveBeenCalledWith('bots.chats', {})
    const printed = log.mock.calls.map(([chunk]) => String(chunk)).join('\n')
    const parsed = JSON.parse(printed) as { result: BotChatsResult }
    expect(parsed.result.chats).toHaveLength(sampleRows.length)
    expect(parsed.result.chats.find((row) => row.id === 'fin-1')?.finishedTask).toEqual({
      delegationId: 'D-1',
      status: 'accepted',
      finishedAt: NOW - 3_500_000,
      folded: true
    })
    expect(parsed.result.chats.find((row) => row.id === 'fin-spoken')?.finishedTask?.folded).toBe(
      false
    )
  })

  it('passes all: true to RPC and renders all rows when --all is passed in text mode', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const call = vi.fn(async () => ({
      result: { bot: 'Engineer', chats: sampleRows } satisfies BotChatsResult
    }))
    const flags = new Map<string, string | boolean>([['all', true]])
    const ctx = { flags, client: { call }, json: false } as unknown as HandlerContext

    await BOT_HANDLERS['bot chats']!(ctx)

    expect(call).toHaveBeenCalledWith('bots.chats', { all: true })
    const printed = log.mock.calls.map(([chunk]) => String(chunk)).join('\n')
    expect(printed).toContain('chat:fin-1')
    expect(printed).toContain('chat:fin-2')
    expect(printed).not.toContain('add --all to see')
  })
})
