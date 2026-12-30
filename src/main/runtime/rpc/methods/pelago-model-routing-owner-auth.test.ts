import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { attachBotCliAuthToContext } from '../server/bot-cli-auth-tokens'
import type { RpcContext } from '../core'

const mocks = vi.hoisted(() => ({
  buildPelagoModelCatalog: vi.fn(),
  readCompanyModelPolicy: vi.fn(),
  loadEffectiveModelPolicyForBot: vi.fn(),
  resolveBotModelRouteRuntime: vi.fn(),
  executeBotModelSubrun: vi.fn(),
  switchBotSessionProviderInPlace: vi.fn(),
  syncBotAfterOwnerModelUpdate: vi.fn(),
  requireStructuredHost: vi.fn(),
  resolveBotForZtcEventSession: vi.fn(),
  botTurnFor: vi.fn()
}))

vi.mock('../../../bots/bot-turn-for', async (actual) => ({
  ...(await actual<Record<string, unknown>>()),
  botTurnFor: (...args: unknown[]) => mocks.botTurnFor(...args)
}))

vi.mock('../../../bots/pelago-model-routing/pelago-model-catalog-aggregator', () => ({
  buildPelagoModelCatalog: (...args: unknown[]) => mocks.buildPelagoModelCatalog(...args)
}))
vi.mock('../../../bots/pelago-model-routing/pelago-model-registry-store', async () => {
  const actual = await vi.importActual<Record<string, unknown>>(
    '../../../bots/pelago-model-routing/pelago-model-registry-store'
  )
  return {
    ...actual,
    readCompanyModelPolicy: (...args: unknown[]) => mocks.readCompanyModelPolicy(...args)
  }
})
vi.mock('../../../bots/pelago-model-routing/pelago-model-router-runtime', () => ({
  loadEffectiveModelPolicyForBot: (...args: unknown[]) =>
    mocks.loadEffectiveModelPolicyForBot(...args),
  resolveBotModelRouteRuntime: (...args: unknown[]) => mocks.resolveBotModelRouteRuntime(...args)
}))
vi.mock('../../../bots/pelago-model-routing/pelago-model-subrun', () => ({
  executeBotModelSubrun: (...args: unknown[]) => mocks.executeBotModelSubrun(...args)
}))
vi.mock('../../../bots/pelago-bot-provider-switch', () => ({
  switchBotSessionProviderInPlace: (...args: unknown[]) =>
    mocks.switchBotSessionProviderInPlace(...args),
  syncBotAfterOwnerModelUpdate: (...args: unknown[]) => mocks.syncBotAfterOwnerModelUpdate(...args)
}))
vi.mock('../../../bots/bot-structured-host', () => ({
  requireStructuredHost: (...args: unknown[]) => mocks.requireStructuredHost(...args)
}))
vi.mock('../../../bots/ztc-events/ztc-event-producers', () => ({
  resolveBotForZtcEventSession: (...args: unknown[]) => mocks.resolveBotForZtcEventSession(...args)
}))

import { PELAGO_MODEL_ROUTING_METHODS } from './pelago-model-routing-methods'
import { PELAGO_DELEGATION_METHODS } from './pelago-delegation-methods'

function getMethod(methods: readonly { name: string; handler: (...args: never[]) => unknown }[], name: string) {
  const found = methods.find((entry) => entry.name === name)
  if (!found) {
    throw new Error(`Missing method ${name}`)
  }
  return found.handler as (params: Record<string, unknown>, context: RpcContext) => Promise<unknown>
}

function makeBot(id: string, name: string, chatSessionId = `sess-${id}`): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'claude',
    avatar: null,
    chatSessionId,
    paused: false,
    members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null,
    linear: null,
    github: null,
    createdAt: 1,
    updatedAt: 1
  }
}

const botA = makeBot('bot-a', 'Alpha')
const botB = makeBot('bot-b', 'Beta')

function makeContext(overrides: Partial<RpcContext> = {}): RpcContext {
  const runtime = {
    bots: {
      assertEnabled: () => {},
      list: () => [botA, botB],
      update: vi.fn(async (_id: string, patch: Partial<Bot>) => ({ ...botA, ...patch }))
    },
    pelagoOrg: {
      listDepartments: async () => [],
      recordAudit: vi.fn(async () => ({})),
      armStallWatchdog: vi.fn(),
      supervisor: {
        dispatch: vi.fn(async (input: Record<string, unknown>) => ({
          delegationId: 'D-1',
          body: input.body
        }))
      }
    }
  }
  return {
    runtime,
    caller: { kind: 'local-cli' },
    ...overrides
  } as unknown as RpcContext
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.buildPelagoModelCatalog.mockResolvedValue({
    entries: [
      {
        key: 'claude::claude-sonnet-4-6',
        agent: 'claude',
        modelId: 'claude-sonnet-4-6',
        tier: 'balanced',
        isNewDiscovery: false
      }
    ],
    newDiscoveryCount: 0
  })
  mocks.readCompanyModelPolicy.mockResolvedValue({ maxTier: 'frontier' })
  mocks.loadEffectiveModelPolicyForBot.mockResolvedValue({
    effective: { maxTier: 'frontier', externalMaxTier: 'balanced', routingMode: 'autonomous' }
  })
  mocks.resolveBotModelRouteRuntime.mockResolvedValue({
    decision: {
      agent: 'claude',
      model: 'claude-sonnet-4-6',
      tier: 'balanced',
      reason: 'requested',
      permissionStepDownRequired: false
    },
    effective: { maxTier: 'frontier', externalMaxTier: 'balanced', routingMode: 'autonomous' }
  })
  mocks.executeBotModelSubrun.mockResolvedValue({
    sessionId: 'sub-1',
    agent: 'claude',
    model: 'claude-sonnet-4-6',
    tier: 'balanced',
    depth: 1,
    status: 'completed',
    durationMs: 12,
    fallbackUsed: false,
    cappedByExternal: false,
    permissionSteppedDown: false
  })
  mocks.requireStructuredHost.mockRejectedValue(new Error('no host'))
  mocks.botTurnFor.mockResolvedValue('none')
  mocks.switchBotSessionProviderInPlace.mockResolvedValue({
    ok: true,
    result: { applied: 'immediate' }
  })
  mocks.resolveBotForZtcEventSession.mockImplementation((_rt: unknown, sessionId: string) =>
    sessionId === botA.chatSessionId ? botA : null
  )
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Pelago model routing local human CLI owner authorization (I-02)', () => {
  const catalog = getMethod(PELAGO_MODEL_ROUTING_METHODS, 'pelago.models.catalog')
  const policyGet = getMethod(PELAGO_MODEL_ROUTING_METHODS, 'pelago.models.policyGet')
  const botRun = getMethod(PELAGO_MODEL_ROUTING_METHODS, 'pelago.models.botRun')
  const botSwitch = getMethod(PELAGO_MODEL_ROUTING_METHODS, 'pelago.models.botSwitch')
  const dispatch = getMethod(PELAGO_DELEGATION_METHODS, 'bots.delegation.dispatch')

  it('allows local human CLI for read-only catalog/policyGet while requiring desktop owner for botRun/botSwitch', async () => {
    const cliCtx = makeContext()
    const desktopCtx = makeContext({ caller: { kind: 'desktop' } })

    const catalogRes = (await catalog({ botId: 'Alpha' }, cliCtx)) as Record<string, unknown>
    expect(catalogRes.botId).toBe('bot-a')
    expect(catalogRes.actsForOwner).toBe(true)
    expect(catalogRes.companyPolicy).toEqual({ maxTier: 'frontier' })

    const policyRes = (await policyGet({ scope: 'bot', botId: 'Alpha' }, cliCtx)) as Record<
      string,
      unknown
    >
    expect(policyRes.botId).toBe('bot-a')

    // Anonymous local-cli must NOT impersonate owner on mutating model actions.
    await expect(botRun({ botId: 'Alpha', prompt: 'Summarize' }, cliCtx)).rejects.toThrow(
      /Run `pelago bot model run` from an active bot session/
    )
    await expect(
      botSwitch(
        { botId: 'Alpha', reason: 'Use balanced tier', tier: 'balanced', scope: 'session' },
        cliCtx
      )
    ).rejects.toThrow(/Run `pelago bot model switch` from an active bot session/)

    const runRes = (await botRun({ botId: 'Alpha', prompt: 'Summarize' }, desktopCtx)) as Record<
      string,
      unknown
    >
    expect(runRes.sessionId).toBe('sub-1')
    expect(mocks.executeBotModelSubrun).toHaveBeenCalledWith(
      desktopCtx.runtime,
      expect.objectContaining({ bot: botA, isOwner: true, actsForOwner: true })
    )

    const switchRes = (await botSwitch(
      { botId: 'Alpha', reason: 'Use balanced tier', tier: 'balanced', scope: 'session' },
      desktopCtx
    )) as Record<string, unknown>
    expect(switchRes).toMatchObject({ ok: true, sessionId: botA.chatSessionId, applied: 'immediate' })
  })

  it('keeps strict bot-cli session isolation even if env vars are cleared, and emits pelago hints', async () => {
    const botCliCtx = makeContext()
    attachBotCliAuthToContext(botCliCtx, { kind: 'session', sessionId: botA.chatSessionId! })

    // Bot-cli caller clearing botToken & callerSessionId is still bound to botA and NEVER owner.
    const cat = (await catalog({ botId: 'Beta' }, botCliCtx)) as Record<string, unknown>
    expect(cat.botId).toBe('bot-a')
    expect(cat.companyPolicy).toBeUndefined()

    await expect(botRun({ botId: 'Beta', prompt: 'Hijack' }, botCliCtx)).rejects.toThrow(
      /Run `pelago bot model run` from an active bot session/
    )
    await expect(
      botSwitch({ botId: 'Beta', reason: 'Hijack', tier: 'balanced' }, botCliCtx)
    ).rejects.toThrow(/Run `pelago bot model switch` from an active bot session/)

    // Paired remote device CLI without owner desktop transport cannot escalate via local-cli.
    const remoteCliCtx = makeContext({ pairedDeviceId: 'phone-other' })
    await expect(catalog({ botId: 'Alpha' }, remoteCliCtx)).rejects.toThrow(
      /Run `pelago bot model catalog` from inside a bot session/
    )
  })

  it('lets a sealed chat without the token start its own subtask, only in its owner turn', async () => {
    const ctx = makeContext()
    attachBotCliAuthToContext(ctx, { kind: 'session', sessionId: botA.chatSessionId! })
    await expect(botRun({ prompt: 'Summarize' }, ctx)).rejects.toThrow(/an outside trigger started/)

    mocks.botTurnFor.mockResolvedValue('owner')
    const run = (await botRun({ prompt: 'Summarize' }, ctx)) as Record<string, unknown>
    expect(run.sessionId).toBe('sub-1')
    expect(mocks.executeBotModelSubrun).toHaveBeenCalledWith(
      ctx.runtime,
      expect.objectContaining({
        bot: botA,
        isOwner: false,
        actsForOwner: true,
        callerSessionId: botA.chatSessionId
      })
    )
    await expect(botRun({ botId: 'Beta', prompt: 'Hijack' }, ctx)).rejects.toThrow(
      /only invoke model actions for itself/
    )
  })

  it('forwards structured model routing fields in bots.delegation.dispatch without legacy orca hints and blocks anonymous local-cli', async () => {
    const cliCtx = makeContext()
    await expect(
      dispatch(
        { toBot: 'Beta', title: 'Audit', body: 'Check logs', tier: 'economy', specialty: 'coding' },
        cliCtx
      )
    ).rejects.toThrow(/desktop host|command line/i)

    const desktopCtx = makeContext({ caller: { kind: 'desktop' } })
    const out = (await dispatch(
      { toBot: 'Beta', title: 'Audit', body: 'Check logs', tier: 'economy', specialty: 'coding' },
      desktopCtx
    )) as { delegation: { body: string } }
    expect(desktopCtx.runtime.pelagoOrg.supervisor.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        toBot: 'Beta',
        title: 'Audit',
        body: 'Check logs',
        tier: 'economy',
        specialty: 'coding'
      })
    )
    expect(out.delegation.body).toBe('Check logs')
    expect(out.delegation.body).not.toContain('orca bot model')
  })
})
