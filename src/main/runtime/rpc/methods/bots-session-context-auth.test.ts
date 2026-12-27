// Tests for Finding #7: `bots.chats`, `bots.work.list`, `bots.items.list` & `bots.items.show` session context resolution via transport-bound botCliAuth.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { RpcContext } from '../core'
import { attachBotCliAuthToContext } from '../server/bot-cli-auth-tokens'

const testState = vi.hoisted(() => ({
  bot: {
    id: 'chief',
    name: 'Chief',
    agent: 'antigravity',
    folderWorkspaceId: 'ws-chief',
    chatSessionId: 'sess-agy-chief',
    paused: false
  } as unknown as Bot
}))

vi.mock('../../../bots/bot-session-tabs', () => ({
  botOfSession: (_bots: unknown, sessionId: string) =>
    sessionId === 'sess-agy-chief' ? testState.bot : null
}))
vi.mock('../../orchestration/addressing/session-lineage/structured-session-lineage', () => ({
  clearedInto: () => null,
  readAgentSessionRecordStore: () => null
}))

import { BOT_CHATS_METHODS } from './bots-chats'
import { BOT_WORK_METHODS } from './bots-work'
import { BOT_ITEMS_METHODS } from './bots-items'

const botsChatsHandler = BOT_CHATS_METHODS.find((m) => m.name === 'bots.chats')!.handler
const botsWorkListHandler = BOT_WORK_METHODS.find((m) => m.name === 'bots.work.list')!.handler
const botsItemsListHandler = BOT_ITEMS_METHODS.find((m) => m.name === 'bots.items.list')!.handler
const botsItemsShowHandler = BOT_ITEMS_METHODS.find((m) => m.name === 'bots.items.show')!.handler

function makeContext(opts: {
  callerKind?: 'local-cli' | 'desktop' | 'paired-device' | 'none'
  browser?: boolean
  plugin?: boolean
  pairedDeviceId?: string
  botCliSessionId?: string
  sharedToolProcess?: boolean
} = {}): RpcContext {
  const sampleItem = {
    uid: 'item-uid-1',
    number: 1,
    ownerBotId: 'chief',
    chatId: 'sess-agy-chief',
    title: 'Review PR',
    status: 'working',
    links: [],
    lastActivityAt: 1000
  }
  const ctx = {
    ...(opts.callerKind === 'none'
      ? {}
      : opts.callerKind === 'paired-device'
        ? {
            caller: { kind: 'paired-device', deviceId: 'web-1', agent: false },
            ...(opts.browser ? { callerScope: { kind: 'runtime-paired', browser: true } } : {})
          }
        : { caller: { kind: opts.callerKind ?? 'local-cli' } }),
    ...(opts.pairedDeviceId ? { pairedDeviceId: opts.pairedDeviceId } : {}),
    ...(opts.plugin ? { plugin: { key: 'third-party', name: 'ThirdParty' } } : {}),
    runtime: {
      bots: {
        assertEnabled: () => {},
        enabled: () => true,
        list: () => [testState.bot]
      },
      lookAround: {
        botOfLook: () => null,
        botOfTidyUp: () => null
      },
      ensureStructuredAgentSessionHost: async () => {},
      getOrchestrationDb: () => ({}),
      botWork: {
        list: async () => [],
        forget: async () => true
      },
      botItems: {
        store: () => ({
          list: async () => ({ items: [], counts: {} }),
          byNumber: async (n: number) => (n === 1 ? sampleItem : null),
          get: async () => sampleItem
        }),
        views: async () => [],
        showView: async () => ({
          item: {
            uid: 'item-uid-1',
            number: 1,
            owner: { botId: 'chief', name: 'Chief' },
            title: 'Review PR',
            description: null,
            doneMeans: null,
            status: 'working',
            chat: { id: 'sess-agy-chief', kind: 'home', title: null },
            madeBy: null,
            question: null,
            closeNote: null,
            wait: null,
            links: [],
            version: 1,
            lastEventId: null,
            othersLastEventId: null,
            snoozedUntil: null,
            lastActivityAt: 1000,
            createdAt: 1000,
            updatedAt: 1000,
            closedAt: null
          },
          events: []
        })
      }
    }
  } as unknown as RpcContext
  if (opts.botCliSessionId) {
    attachBotCliAuthToContext(ctx, { kind: 'session', sessionId: opts.botCliSessionId })
  } else if (opts.sharedToolProcess) {
    attachBotCliAuthToContext(ctx, { kind: 'shared-tool-process', sessionId: null })
  }
  return ctx
}

describe('Finding #7: transport-bound botCliAuth session context for bot chats, bot work, and bot items', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('resolves bot chats, bot work list, bot item list, and bot item show via transport botCliAuth without ORCA_AGENT_SESSION_ID', async () => {
    const agyCtx = makeContext({ botCliSessionId: 'sess-agy-chief' })

    const chats = await botsChatsHandler({}, agyCtx)
    expect(chats).toEqual({ bot: 'Chief', chats: [] })

    const work = await botsWorkListHandler({}, agyCtx)
    expect(work).toEqual({ botName: 'Chief', items: [] })

    const items = await botsItemsListHandler({}, agyCtx)
    expect(items).toMatchObject({ botId: 'chief', botName: 'Chief', items: [] })

    const shown = await botsItemsShowHandler({ item: '1' }, agyCtx)
    expect(shown.item.number).toBe(1)
  })

  it('fails closed on mismatched callerSessionId, shared-tool-process, and outside any bot chat', async () => {
    const agyCtx = makeContext({ botCliSessionId: 'sess-agy-chief' })
    await expect(botsChatsHandler({ callerSessionId: 'sess-other' }, agyCtx)).rejects.toThrow(
      'callerSessionId does not match the authenticated bot session.'
    )
    await expect(botsWorkListHandler({ callerSessionId: 'sess-other' }, agyCtx)).rejects.toThrow(
      'callerSessionId does not match the authenticated bot session.'
    )
    await expect(botsItemsListHandler({ callerSessionId: 'sess-other' }, agyCtx)).rejects.toThrow(
      'callerSessionId does not match the authenticated bot session.'
    )

    const sharedCtx = makeContext({ sharedToolProcess: true })
    await expect(botsChatsHandler({}, sharedCtx)).rejects.toThrow("Run this from a bot's chat.")
    await expect(botsWorkListHandler({}, sharedCtx)).rejects.toThrow("Run this from a bot's chat.")
    await expect(botsItemsListHandler({}, sharedCtx)).rejects.toThrow("Run this from a bot's chat.")

    const unauthCtx = makeContext({})
    await expect(botsChatsHandler({}, unauthCtx)).rejects.toThrow(/Run this from a bot's chat/)
    await expect(botsWorkListHandler({}, unauthCtx)).rejects.toThrow(/Run this from a bot's chat/)
    await expect(botsItemsListHandler({}, unauthCtx)).rejects.toThrow(/Run this from a bot's chat/)
  })

  it('preserves assertNonBrowserNonPluginCaller across bots.chats, bots.work.list, bots.items.list, and bots.items.show', async () => {
    const deniedContexts = [
      makeContext({ callerKind: 'paired-device', browser: true }),
      makeContext({ plugin: true }),
      makeContext({ callerKind: 'none' })
    ]
    for (const ctx of deniedContexts) {
      await expect(botsChatsHandler({ botId: 'chief' }, ctx)).rejects.toThrow(
        "Run this from a bot's chat."
      )
      await expect(botsWorkListHandler({ botId: 'chief' }, ctx)).rejects.toThrow(
        "Run this from a bot's chat."
      )
      await expect(botsItemsListHandler({ botId: 'chief' }, ctx)).rejects.toThrow(
        "Run this from a bot's chat."
      )
      await expect(botsItemsShowHandler({ item: '1' }, ctx)).rejects.toThrow(
        "Run this from a bot's chat."
      )
    }
  })

  it('rejects shared-tool-process, unmapped botCliAuth session, and unmapped callerSessionId even when params.botId is supplied', async () => {
    const sharedCtx = makeContext({ sharedToolProcess: true })
    const unmappedSessionCtx = makeContext({ botCliSessionId: 'sess-deleted-bot' })
    const localCliCtx = makeContext({ callerKind: 'local-cli' })

    for (const [label, ctx, extra] of [
      ['shared-tool-process', sharedCtx, {}],
      ['unmapped botCliAuth session', unmappedSessionCtx, {}],
      ['non-bot callerSessionId', localCliCtx, { callerSessionId: 'sess-workspace-agent' }]
    ] as const) {
      await expect(
        botsWorkListHandler({ botId: 'chief', ...extra }, ctx),
        `bots.work.list denies ${label} with params.botId`
      ).rejects.toThrow("Run this from a bot's chat.")
      await expect(
        botsItemsListHandler({ botId: 'chief', ...extra }, ctx),
        `bots.items.list denies ${label} with params.botId`
      ).rejects.toThrow("Run this from a bot's chat.")
      await expect(
        botsItemsShowHandler({ item: '1', botId: 'chief', ...extra }, ctx),
        `bots.items.show denies ${label} with params.botId`
      ).rejects.toThrow("Run this from a bot's chat.")
      await expect(
        botsChatsHandler({ botId: 'chief', ...extra }, ctx),
        `bots.chats denies ${label} with params.botId`
      ).rejects.toThrow("Run this from a bot's chat.")
    }

    // Pure human local CLI (no botCliAuth, no callerSessionId) with params.botId still succeeds
    await expect(botsWorkListHandler({ botId: 'chief' }, localCliCtx)).resolves.toEqual({
      botName: 'Chief',
      items: []
    })
    await expect(botsItemsListHandler({ botId: 'chief' }, localCliCtx)).resolves.toMatchObject({
      botId: 'chief',
      botName: 'Chief'
    })
    await expect(
      botsItemsShowHandler({ item: '1', botId: 'chief' }, localCliCtx)
    ).resolves.toMatchObject({ item: { number: 1 } })
    await expect(botsChatsHandler({ botId: 'chief' }, localCliCtx)).resolves.toEqual({
      bot: 'Chief',
      chats: []
    })
  })
})
