import { describe, expect, it, vi } from 'vitest'
import { attachBotCliAuthToContext } from '../server/bot-cli-auth-tokens'
import { assertBotUpdateOwnerGates, ownerOnly } from './bots-caller-gates'
import { BOT_METHODS } from './bots'
import type { RpcContext } from '../core'

function makeContext(opts: {
  caller?: RpcContext['caller']
  botCliSessionId?: string | null
  bots?: { id: string; name: string; chatSessionId?: string | null }[]
}): RpcContext {
  const bots = opts.bots ?? [
    { id: 'bot-a', name: 'Alpha', chatSessionId: 'sess-bot-a' },
    { id: 'bot-b', name: 'Beta', chatSessionId: 'sess-bot-b' }
  ]
  const ctx = {
    caller: opts.caller ?? { kind: 'local-cli' },
    runtime: {
      bots: {
        enabled: () => true,
        list: () => bots,
        update: vi.fn(async (id: string) => bots.find((b) => b.id === id)!),
        setAvatarImage: vi.fn(async () => bots[0]),
        slackIcons: { store: vi.fn(async () => true) }
      },
      lookAround: {
        botOfLook: (sessionId: string) =>
          bots.find((b) => b.chatSessionId === sessionId)?.id ?? null
      },
      listRepos: () => []
    }
  } as unknown as RpcContext
  if (opts.botCliSessionId !== undefined) {
    attachBotCliAuthToContext(
      ctx,
      opts.botCliSessionId === null
        ? { kind: 'shared-tool-process', sessionId: null }
        : { kind: 'session', sessionId: opts.botCliSessionId }
    )
  }
  return ctx
}

describe('bots.update & bots.avatar.upload cross-bot and owner gates (P0-12a-part2)', () => {
  it('blocks a bot-cli session from mutating any other bot via bots.update', () => {
    const ctx = makeContext({ caller: { kind: 'local-cli' }, botCliSessionId: 'sess-bot-a' })
    expect(() => assertBotUpdateOwnerGates({ sidebarOrder: 2 }, ctx, 'bot-b')).toThrow(
      /cannot modify another bot/i
    )
    // Shared tool process with no session fails closed too.
    const sharedCtx = makeContext({ caller: { kind: 'local-cli' }, botCliSessionId: null })
    expect(() => assertBotUpdateOwnerGates({ sidebarOrder: 2 }, sharedCtx, 'bot-a')).toThrow(
      /cannot modify another bot/i
    )
    // Self-target non-owner-only cosmetic update is allowed.
    expect(() => assertBotUpdateOwnerGates({ sidebarOrder: 2 }, ctx, 'bot-a')).not.toThrow()
  })

  it('blocks owner-only fields (skillProjects, integrations, schedules, offerAnswer, name) for agent & bot-cli callers', () => {
    const botCtx = makeContext({ caller: { kind: 'local-cli' }, botCliSessionId: 'sess-bot-a' })
    const desktopOwnerCtx = makeContext({ caller: { kind: 'desktop' } })

    const blockedPayloads = [
      { name: 'Hijacked' },
      { skillProjects: ['repo-1'] },
      { slack: null },
      { slackApps: [] },
      { linear: null },
      { linearWorkspaces: [] },
      { github: null },
      { lookAround: { on: true } },
      { tidyUp: { on: true } },
      { webAccessEnabled: true },
      { webAccessEnabled: false },
      { webAccessEnabled: null },
      {
        offerAnswer: {
          offerId: 'offer-1',
          choice: 'yes',
          claim: true
        }
      }
    ] as const

    for (const updates of blockedPayloads) {
      expect(() => assertBotUpdateOwnerGates(updates as never, botCtx, 'bot-a')).toThrow(
        /Only the owner/i
      )
      expect(() => assertBotUpdateOwnerGates(updates as never, desktopOwnerCtx, 'bot-a')).not.toThrow()
    }
  })

  it('rejects bots.avatar.upload and bots.avatar.slackIcon.upload from bot-cli / agent callers while allowing desktop owner', async () => {
    const avatarUpload = BOT_METHODS.find((m) => m.name === 'bots.avatar.upload')!
    const slackIconUpload = BOT_METHODS.find((m) => m.name === 'bots.avatar.slackIcon.upload')!

    const botCtx = makeContext({ caller: { kind: 'desktop' }, botCliSessionId: 'sess-bot-a' })
    const cliCtx = makeContext({ caller: { kind: 'local-cli' } })
    const ownerCtx = makeContext({ caller: { kind: 'desktop' } })

    expect(() => ownerOnly(botCtx, 'owner only')).toThrow(/owner only/i)

    await expect(
      avatarUpload.handler({ botId: 'bot-b', png: 'AA==' } as never, botCtx)
    ).rejects.toThrow(/Only the owner/i)
    await expect(
      avatarUpload.handler({ botId: 'bot-a', png: 'AA==' } as never, cliCtx)
    ).rejects.toThrow(/Only the owner/i)
    await expect(
      slackIconUpload.handler({ botId: 'bot-b', look: 'x', png: 'AA==' } as never, botCtx)
    ).rejects.toThrow(/Only the owner/i)

    await expect(
      avatarUpload.handler({ botId: 'bot-a', png: 'AA==' } as never, ownerCtx)
    ).resolves.toMatchObject({ bot: { id: 'bot-a' } })
  })
})
