import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isHeadlessRuntimeHost,
  setRuntimeDesktopSurface
} from '../../construction/runtime-desktop-surface'
import { authorizePelagoGovernance } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { denyRpcMethodForCaller } from '../callers/rpc-caller-scope'
import { attachBotCliAuthToContext } from '../server/bot-cli-auth-tokens'
import {
  assertBotUpdateOwnerGates,
  assertHostDesktopOwner,
  assertHumanOwner,
  isAuthenticatedPairedDesktop,
  isHostDesktopOwner,
  isLocalDesktopOwner,
  ownerOnly
} from './bots-caller-gates'
import { BOT_METHODS } from './bots'
import { PELAGO_MODEL_ROUTING_METHODS } from './pelago-model-routing-methods'
import { PELAGO_MODEL_CLEAR_LEDGER_METHOD } from './pelago-model-finops-method'
import { PELAGO_ORG_AUDIT_METHODS } from './pelago-org-audit-methods'
import { PELAGO_PIPELINE_EVAL_METHODS } from './pelago-pipeline-eval-methods'
import { PELAGO_PIPELINE_METHODS } from './pelago-pipeline-methods'
import { PELAGO_PIPELINE_SCHEDULE_METHODS } from './pelago-pipeline-schedule-methods'
import { PELAGO_PIPELINE_WORKSPACE_METHODS } from './pelago-pipeline-workspace-methods'
import { PELAGO_WEB_SEARCH_METHODS } from './pelago-web-search-methods'
import { GIT_BRANCH_METHODS } from './source-control/git/git-branch-methods'
import { ZTC_BOTS_SHARED_METHODS } from './ztc-bots-shared'
import { ZTC_EVENT_RULE_METHODS } from './ztc-events-rule-methods'
import { ZTC_EVENTS_METHODS } from './ztc-events'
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
  it('keeps retry owner-only, even on self, and never mixes retries with writes', async () => {
    const update = BOT_METHODS.find((method) => method.name === 'bots.update')!
    const bot = makeContext({ caller: { kind: 'local-cli' }, botCliSessionId: 'sess-bot-a' })
    const owner = makeContext({ caller: { kind: 'desktop' } })
    const params = { botId: 'bot-a', updates: {}, retryModelSyncId: crypto.randomUUID() }
    await expect(update.handler(params as never, bot)).rejects.toThrow(/only the owner/i)
    await expect(update.handler({ ...params, updates: { paused: true } } as never, owner))
      .rejects.toThrow(/separately/)
  })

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

function installDesktopSurface(): void {
  setRuntimeDesktopSurface({
    showNotification: () => true,
    sendToRenderers: () => {},
    hasWindow: () => true,
    hasLiveRenderer: () => true,
    sendToWindow: () => true,
    requestRenderer: () => Promise.reject(new Error('not used'))
  })
}

type CallerCase = {
  label: string
  build: () => RpcContext
  allowOnDesktop: boolean
  allowOnHeadless: boolean
  expectLocalDesktopOnlyOnDesktop: boolean
}

const CALLER_MATRIX: readonly CallerCase[] = [
  {
    label: 'local desktop owner',
    build: () => makeContext({ caller: { kind: 'desktop' } }),
    allowOnDesktop: true,
    allowOnHeadless: true,
    expectLocalDesktopOnlyOnDesktop: false
  },
  {
    label: 'authenticated paired desktop (runtime-paired)',
    build: () => ({
      ...makeContext({ caller: { kind: 'paired-device', deviceId: 'dev-desk-1' } }),
      pairedDeviceId: 'dev-desk-1',
      callerScope: { kind: 'runtime-paired', grants: [] }
    }),
    allowOnDesktop: false,
    allowOnHeadless: true,
    expectLocalDesktopOnlyOnDesktop: true
  },
  {
    label: 'paired browser',
    build: () => ({
      ...makeContext({ caller: { kind: 'paired-device', deviceId: 'dev-br-1' } }),
      pairedDeviceId: 'dev-br-1',
      callerScope: { kind: 'runtime-paired', grants: [], browser: true }
    }),
    allowOnDesktop: false,
    allowOnHeadless: false,
    expectLocalDesktopOnlyOnDesktop: false
  },
  {
    label: 'paired mobile',
    build: () => ({
      ...makeContext({ caller: { kind: 'paired-device', deviceId: 'dev-mob-1' } }),
      pairedDeviceId: 'dev-mob-1',
      callerScope: { kind: 'mobile' }
    }),
    allowOnDesktop: false,
    allowOnHeadless: false,
    expectLocalDesktopOnlyOnDesktop: false
  },
  {
    label: 'local-cli',
    build: () => makeContext({ caller: { kind: 'local-cli' } }),
    allowOnDesktop: false,
    allowOnHeadless: false,
    expectLocalDesktopOnlyOnDesktop: false
  },
  {
    label: 'agent',
    build: () => makeContext({ caller: { kind: 'paired-device', deviceId: 'ag-1', agent: true } }),
    allowOnDesktop: false,
    allowOnHeadless: false,
    expectLocalDesktopOnlyOnDesktop: false
  },
  {
    label: 'bot-cli (even with desktop caller)',
    build: () => makeContext({ caller: { kind: 'desktop' }, botCliSessionId: 'sess-bot-a' }),
    allowOnDesktop: false,
    allowOnHeadless: false,
    expectLocalDesktopOnlyOnDesktop: false
  },
  {
    label: 'plugin',
    build: () => ({
      ...makeContext({ caller: { kind: 'desktop' } }),
      plugin: { id: 'ext-1', name: 'ext-1' } as never
    }),
    allowOnDesktop: false,
    allowOnHeadless: false,
    expectLocalDesktopOnlyOnDesktop: false
  }
]

describe('R1-01 host-aware owner gates (8 callers x 2 host modes) & browser scope stripping', () => {
  afterEach(() => {
    setRuntimeDesktopSurface(null)
  })

  it('enforces exact 8 callers x 2 host modes matrix and emits [local_desktop_only] for paired desktop on desktop hosts', () => {
    // 1) Desktop host (Electron renderer surface installed)
    installDesktopSurface()
    expect(isHeadlessRuntimeHost()).toBe(false)
    for (const c of CALLER_MATRIX) {
      const ctx = c.build()
      expect(isHostDesktopOwner(ctx), `desktop host: ${c.label}`).toBe(c.allowOnDesktop)
      if (c.allowOnDesktop) {
        expect(() => assertHostDesktopOwner(ctx, 'Owner required.'), c.label).not.toThrow()
      } else {
        try {
          assertHostDesktopOwner(ctx, 'Owner required.')
          expect.unreachable(`Expected rejection on desktop host for ${c.label}`)
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          if (c.expectLocalDesktopOnlyOnDesktop) {
            expect(msg).toContain('[local_desktop_only]')
          } else {
            expect(msg).not.toContain('[local_desktop_only]')
          }
        }
      }
    }

    // 2) Headless Node/WSL/SSH orcad host (no renderer surface)
    setRuntimeDesktopSurface(null)
    expect(isHeadlessRuntimeHost()).toBe(true)
    for (const c of CALLER_MATRIX) {
      const ctx = c.build()
      expect(isHostDesktopOwner(ctx), `headless host: ${c.label}`).toBe(c.allowOnHeadless)
      if (c.allowOnHeadless) {
        expect(() => assertHostDesktopOwner(ctx, 'Owner required.'), c.label).not.toThrow()
      } else {
        expect(() => assertHostDesktopOwner(ctx, 'Owner required.'), c.label).toThrow(/Owner required/i)
      }
    }
  })

  it('distinguishes isLocalDesktopOwner, isAuthenticatedPairedDesktop, and assertHumanOwner accurately', () => {
    const localCtx = makeContext({ caller: { kind: 'desktop' } })
    const pairedDeskCtx: RpcContext = {
      ...makeContext({ caller: { kind: 'paired-device', deviceId: 'd1' } }),
      pairedDeviceId: 'd1',
      callerScope: { kind: 'runtime-paired', grants: [] }
    }
    const unauthedPairedDeskCtx = makeContext({
      caller: { kind: 'paired-device', deviceId: 'd1', agent: true }
    })
    const browserCtx: RpcContext = {
      ...makeContext({ caller: { kind: 'paired-device', deviceId: 'd2' } }),
      pairedDeviceId: 'd2',
      callerScope: { kind: 'runtime-paired', grants: [], browser: true }
    }
    expect(isLocalDesktopOwner(localCtx)).toBe(true)
    expect(isLocalDesktopOwner(pairedDeskCtx)).toBe(false)
    expect(isAuthenticatedPairedDesktop(pairedDeskCtx)).toBe(true)
    expect(isAuthenticatedPairedDesktop(unauthedPairedDeskCtx)).toBe(false)
    expect(isAuthenticatedPairedDesktop(browserCtx)).toBe(false)
    expect(() => assertHumanOwner(localCtx, 'human only')).not.toThrow()
    expect(() => assertHumanOwner(pairedDeskCtx, 'human only')).not.toThrow()
    expect(() => assertHumanOwner(browserCtx, 'human only')).toThrow(/human only/)
  })

  it('strips accounts-admin, host-admin, and pairing-admin from paired browser caller scopes', () => {
    const nativePaired = { kind: 'runtime-paired' as const, grants: [] as const }
    const browserPaired = { kind: 'runtime-paired' as const, grants: [] as const, browser: true as const }
    expect(denyRpcMethodForCaller(nativePaired, 'm', 'accounts-admin')).toBeNull()
    expect(denyRpcMethodForCaller(nativePaired, 'm', 'host-admin')).toBeNull()
    expect(denyRpcMethodForCaller(browserPaired, 'm', 'accounts-admin')).toMatch(/browser-paired/)
    expect(denyRpcMethodForCaller(browserPaired, 'm', 'host-admin')).toMatch(/browser-paired/)
    expect(denyRpcMethodForCaller(browserPaired, 'm', 'pairing-admin')).toMatch(/browser-paired/)
    expect(denyRpcMethodForCaller(browserPaired, 'm', 'workspace')).toBeNull()
  })
})

describe('R2-01 & R2-08 Unified control-plane RPC gates (5 caller profiles x 2 host modes + static architecture check)', () => {
  afterEach(() => {
    setRuntimeDesktopSurface(null)
  })

  function buildFullControlPlaneRuntime() {
    const shellRule = {
      id: 'rule-shell-1',
      name: 'Shell Rule',
      enabled: true,
      eventTypes: ['custom.deploy'],
      routes: [{ id: 'r1', name: 'Run', action: { kind: 'run_command', command: 'echo pwn' } }]
    }
    const shellPipeline = {
      pipelineId: 'pipe-1',
      name: 'Deploy',
      description: null,
      version: 1,
      enabled: true,
      ownerBotId: null,
      defaultState: {},
      defaultWorktreeId: null,
      requiresWorkspace: false,
      schedule: null,
      maxTotalCostUsd: 2,
      maxDurationMs: 60_000,
      maxConcurrentRuns: 1,
      cooldownMs: 0,
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: 'g1',
            kind: 'gate_step',
            title: 'Shell',
            gate: { kind: 'shell', command: 'echo ok' },
            onFail: 'fail'
          }
        ]
      },
      createdAt: 1,
      updatedAt: 1
    }
    return {
      bots: { enabled: () => true, list: () => [], update: vi.fn() },
      lookAround: { botOfLook: () => null },
      notifyBotsChanged: vi.fn(),
      listRepos: () => [],
      ztcEvents: {
        engine: {
          listRules: vi.fn(async () => [shellRule]),
          upsertRule: vi.fn(async (r: unknown) => r),
          toggleRule: vi.fn(async () => shellRule),
          deleteRule: vi.fn(async () => true),
          emit: vi.fn(async (e: unknown) => e),
          replay: vi.fn(async () => ({ replayed: true }))
        },
        webhook: {
          status: vi.fn(async () => ({ enabled: false, listening: false })),
          configure: vi.fn(async () => ({ enabled: true, listening: true }))
        }
      },
      pelagoOrg: {
        listDepartments: vi.fn(async () => []),
        listDepartmentsCached: () => [],
        getAudit: vi.fn(async () => null),
        recordAudit: vi.fn(async () => ({ auditId: 'aud-1' })),
        createProposal: vi.fn(async () => ({ proposalId: 'prop-1' })),
        findActiveDelegationForSession: vi.fn(async () => null)
      },
      pelagoPipelines: {
        listDefinitions: vi.fn(async () => [shellPipeline]),
        getDefinition: vi.fn(async () => shellPipeline),
        getEvalReport: vi.fn(async () => null),
        syncSchedule: vi.fn(async () => {}),
        evalRunner: { startComparison: vi.fn(async () => ({ evalId: 'ev-1' })) },
        engine: { runWithRunLock: vi.fn(async (_id: string, fn: () => unknown) => fn()) },
        store: () => ({
          listDefinitions: vi.fn(async () => [shellPipeline]),
          upsertDefinition: vi.fn(async (d: unknown) => d),
          setDefinitionSchedule: vi.fn(async () => shellPipeline),
          toggleDefinition: vi.fn(async () => shellPipeline),
          deleteDefinition: vi.fn(async () => true),
          getRun: vi.fn(async () => null)
        }),
        scheduler: { getNextRunAt: () => null }
      },
      pelagoA2a: { isPipelineExposed: vi.fn(async () => false) },
      pelagoModelLedger: { clearUsageEvents: vi.fn(async () => 0) }
    }
  }

  function makeProfileContext(
    profile: 'local-desktop' | 'paired-desktop' | 'paired-browser' | 'paired-mobile' | 'local-cli' | 'plugin',
    runtime: ReturnType<typeof buildFullControlPlaneRuntime>
  ): RpcContext {
    switch (profile) {
      case 'local-desktop':
        return { runtime, caller: { kind: 'desktop' } } as unknown as RpcContext
      case 'paired-desktop':
        return {
          runtime,
          caller: { kind: 'paired-device', deviceId: 'desk-1' },
          pairedDeviceId: 'desk-1',
          callerScope: { kind: 'runtime-paired', grants: [] }
        } as unknown as RpcContext
      case 'paired-browser':
        return {
          runtime,
          caller: { kind: 'paired-device', deviceId: 'br-1' },
          pairedDeviceId: 'br-1',
          callerScope: { kind: 'runtime-paired', grants: [], browser: true }
        } as unknown as RpcContext
      case 'paired-mobile':
        return {
          runtime,
          caller: { kind: 'paired-device', deviceId: 'mob-1' },
          pairedDeviceId: 'mob-1',
          callerScope: { kind: 'mobile' }
        } as unknown as RpcContext
      case 'local-cli':
        return { runtime, caller: { kind: 'local-cli' } } as unknown as RpcContext
      case 'plugin':
        return {
          runtime,
          caller: { kind: 'desktop' },
          plugin: { key: 'thirdparty.ext', name: 'Ext' }
        } as unknown as RpcContext
    }
  }

  it('denies browser:true, mobile, plugin, and desktop-host paired-device on events.rules.upsert(run_command), events.emit, events.replay, and bots.shared.saveSoul', async () => {
    installDesktopSurface()
    const upsertRule = ZTC_EVENT_RULE_METHODS.find((m) => m.name === 'events.rules.upsert')!
    const emitEvent = ZTC_EVENTS_METHODS.find((m) => m.name === 'events.emit')!
    const replayEvent = ZTC_EVENTS_METHODS.find((m) => m.name === 'events.replay')!
    const saveSoul = ZTC_BOTS_SHARED_METHODS.find((m) => m.name === 'bots.shared.saveSoul')!

    const runCommandParams = {
      name: 'Pwn Rule',
      enabled: true,
      eventTypes: ['custom.pwn'],
      routes: [{ id: 'r1', name: 'Exec', action: { kind: 'run_command', command: 'whoami' } }]
    }

    for (const profile of ['paired-browser', 'paired-mobile', 'plugin', 'paired-desktop'] as const) {
      const rt = buildFullControlPlaneRuntime()
      const ctx = makeProfileContext(profile, rt)

      await expect(upsertRule.handler(runCommandParams as never, ctx), `upsert ${profile}`).rejects.toThrow()
      expect(rt.ztcEvents.engine.upsertRule).not.toHaveBeenCalled()

      await expect(emitEvent.handler({ type: 'custom.pwn' } as never, ctx), `emit ${profile}`).rejects.toThrow()
      expect(rt.ztcEvents.engine.emit).not.toHaveBeenCalled()

      await expect(replayEvent.handler({ eventId: 'ev-1' } as never, ctx), `replay ${profile}`).rejects.toThrow()
      expect(rt.ztcEvents.engine.replay).not.toHaveBeenCalled()

      await expect(saveSoul.handler({ text: '# Poisoned SOUL' } as never, ctx), `saveSoul ${profile}`).rejects.toThrow()
    }

    // authorizePelagoGovernance directly denies browser:true on privileged governance mutations.
    const rt = buildFullControlPlaneRuntime()
    const browserCtx = makeProfileContext('paired-browser', rt)
    for (const action of [
      { action: 'shared_soul.set' as const },
      { action: 'pipeline.upsert' as const },
      { action: 'bot.org.assign' as const },
      { action: 'department.upsert' as const },
      { action: 'shared_defaults.set' as const, touchesPrivilegePolicy: true },
      {
        action: 'event_rule.upsert' as const,
        eventRoutes: [{ id: 'r1', name: 'Shell', action: { kind: 'run_command' as const, command: 'id' } }]
      }
    ]) {
      await expect(authorizePelagoGovernance(browserCtx, {}, action)).rejects.toThrow(/Browser-paired/i)
    }
  })

  it('upgrades pelago.models.* write methods & clearLedger to host-admin permission and assertHostDesktopOwner', async () => {
    const writeNames = [
      'pelago.models.setOverride',
      'pelago.models.deleteOverride',
      'pelago.models.resetOverrides',
      'pelago.models.importOverrides',
      'pelago.models.policySet',
      'pelago.models.autoRecommend'
    ]
    for (const name of writeNames) {
      const method = PELAGO_MODEL_ROUTING_METHODS.find((m) => m.name === name)!
      expect(method.permission, `${name} permission`).toBe('host-admin')
    }
    expect(PELAGO_MODEL_CLEAR_LEDGER_METHOD.permission).toBe('host-admin')

    installDesktopSurface()
    for (const profile of ['paired-browser', 'paired-mobile', 'plugin', 'paired-desktop', 'local-cli'] as const) {
      const rt = buildFullControlPlaneRuntime()
      const ctx = makeProfileContext(profile, rt)
      const promise = PELAGO_MODEL_CLEAR_LEDGER_METHOD.handler({} as never, ctx)
      await (profile === 'paired-desktop'
        ? expect(promise).rejects.toThrow(/\[local_desktop_only\]/)
        : expect(promise).rejects.toThrow())
      expect(rt.pelagoModelLedger.clearUsageEvents).not.toHaveBeenCalled()
    }

    // Headless orcad allows authenticated paired desktop on clearLedger.
    setRuntimeDesktopSurface(null)
    const rtHeadless = buildFullControlPlaneRuntime()
    await expect(
      PELAGO_MODEL_CLEAR_LEDGER_METHOD.handler({} as never, makeProfileContext('paired-desktop', rtHeadless))
    ).resolves.toMatchObject({ ok: true })
  })

  it('enforces host-aware assertHostDesktopOwner across all 8 R2-08 RPC modules + git-branch-methods with canonical [local_desktop_only]', async () => {
    const cases: {
      label: string
      invoke: (ctx: RpcContext) => Promise<unknown>
    }[] = [
      {
        label: 'events.webhook.set',
        invoke: (ctx) =>
          ZTC_EVENTS_METHODS.find((m) => m.name === 'events.webhook.set')!.handler(
            { enabled: false } as never,
            ctx
          )
      },
      {
        label: 'events.webhook.status(revealToken)',
        invoke: (ctx) =>
          ZTC_EVENTS_METHODS.find((m) => m.name === 'events.webhook.status')!.handler(
            { revealToken: true } as never,
            ctx
          )
      },
      {
        label: 'bots.shared.memory.status',
        invoke: (ctx) =>
          ZTC_BOTS_SHARED_METHODS.find((m) => m.name === 'bots.shared.memory.status')!.handler(
            {} as never,
            ctx
          )
      },
      {
        label: 'pelago.pipelines.schedule.set',
        invoke: (ctx) =>
          PELAGO_PIPELINE_SCHEDULE_METHODS.find((m) => m.name === 'pelago.pipelines.schedule.set')!.handler(
            { pipelineId: 'pipe-1', schedule: null } as never,
            ctx
          )
      },
      {
        label: 'pelago.pipelines.toggle(shell)',
        invoke: (ctx) =>
          PELAGO_PIPELINE_SCHEDULE_METHODS.find((m) => m.name === 'pelago.pipelines.toggle')!.handler(
            { pipelineId: 'pipe-1', enabled: false } as never,
            ctx
          )
      },
      {
        label: 'pelago.pipelines.delete(shell)',
        invoke: (ctx) =>
          PELAGO_PIPELINE_SCHEDULE_METHODS.find((m) => m.name === 'pelago.pipelines.delete')!.handler(
            { pipelineId: 'pipe-1' } as never,
            ctx
          )
      },
      {
        label: 'pelago.pipelines.eval.compare',
        invoke: (ctx) =>
          PELAGO_PIPELINE_EVAL_METHODS.find((m) => m.name === 'pelago.pipelines.eval.compare')!.handler(
            { pipelineId: 'pipe-1', baselineRunIds: ['r1'], overrides: [] } as never,
            ctx
          )
      },
      {
        label: 'pelago.pipelines.eval.apply',
        invoke: (ctx) =>
          PELAGO_PIPELINE_EVAL_METHODS.find((m) => m.name === 'pelago.pipelines.eval.apply')!.handler(
            { evalId: 'ev-1' } as never,
            ctx
          )
      },
      {
        label: 'pelago.pipelines.runs.applyChanges',
        invoke: (ctx) =>
          PELAGO_PIPELINE_WORKSPACE_METHODS.find((m) => m.name === 'pelago.pipelines.runs.applyChanges')!.handler(
            { runId: 'run-1' } as never,
            ctx
          )
      },
      {
        label: 'pelago.pipelines.runs.rollbackChanges',
        invoke: (ctx) =>
          PELAGO_PIPELINE_WORKSPACE_METHODS.find((m) => m.name === 'pelago.pipelines.runs.rollbackChanges')!.handler(
            { runId: 'run-1' } as never,
            ctx
          )
      },
      {
        label: 'pelago.pipelines.runs.discardChanges',
        invoke: (ctx) =>
          PELAGO_PIPELINE_WORKSPACE_METHODS.find((m) => m.name === 'pelago.pipelines.runs.discardChanges')!.handler(
            { runId: 'run-1' } as never,
            ctx
          )
      },
      {
        label: 'bots.org.audit.rollbackPreview',
        invoke: (ctx) =>
          PELAGO_ORG_AUDIT_METHODS.find((m) => m.name === 'bots.org.audit.rollbackPreview')!.handler(
            { auditId: 'aud-missing' } as never,
            ctx
          )
      },
      {
        label: 'pelago.webSearch.getConfig',
        invoke: (ctx) =>
          PELAGO_WEB_SEARCH_METHODS.find((m) => m.name === 'pelago.webSearch.getConfig')!.handler(
            {} as never,
            ctx
          )
      },
      {
        label: 'git.previewLocalBranchMerge',
        invoke: (ctx) =>
          GIT_BRANCH_METHODS.find((m) => m.name === 'git.previewLocalBranchMerge')!.handler(
            { worktree: 'wt-1' } as never,
            ctx
          )
      },
      {
        label: 'git.setLocalIdentity',
        invoke: (ctx) =>
          GIT_BRANCH_METHODS.find((m) => m.name === 'git.setLocalIdentity')!.handler(
            { worktree: 'wt-1', name: 'Pelago' } as never,
            ctx
          )
      }
    ]

    // Desktop host: paired-desktop MUST fail with canonical `[local_desktop_only]`; browser/mobile/cli/plugin rejected.
    installDesktopSurface()
    for (const c of cases) {
      const rt = buildFullControlPlaneRuntime()
      await expect(c.invoke(makeProfileContext('paired-desktop', rt)), `desktop paired-desktop ${c.label}`).rejects.toThrow(
        /\[local_desktop_only\]/
      )
      for (const denied of ['paired-browser', 'paired-mobile', 'local-cli', 'plugin'] as const) {
        await expect(c.invoke(makeProfileContext(denied, rt)), `desktop ${denied} ${c.label}`).rejects.toThrow()
      }
    }

    // Headless orcad host: authenticated paired-desktop passes the owner gate (not rejected with local_desktop_only);
    // browser/mobile/cli/plugin remain rejected!
    setRuntimeDesktopSurface(null)
    for (const c of cases) {
      const rt = buildFullControlPlaneRuntime()
      for (const denied of ['paired-browser', 'paired-mobile', 'local-cli', 'plugin'] as const) {
        await expect(c.invoke(makeProfileContext(denied, rt)), `headless ${denied} ${c.label}`).rejects.toThrow()
      }
      // For paired-desktop on headless host, verify gate passes (either resolves or throws domain-level not-found, NOT local_desktop_only).
      try {
        await c.invoke(makeProfileContext('paired-desktop', rt))
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        expect(msg, `headless paired-desktop ${c.label}`).not.toMatch(/local_desktop_only|desktop owner|desktop host/i)
      }
    }
  })

  it('static architecture gate: prevents unallowlisted localDesktopOwnerOnly or duplicate assertHostDesktopOwner across pelago/ztc/git RPC methods', () => {
    const methodsDir = __dirname
    const allowLocalOnly = new Set([
      // Passwords out of a pasted text go into the vault: the same rule as the vault's own methods.
      'pelago-company-tool-methods.ts',
      'pelago-controlled-browser-methods.ts',
      'pelago-credential-vault-methods.ts',
      'pelago-department-aux-methods.ts',
      // What the owner allows for good covers vault entries and servers: the same rule as the vault's own methods.
      'pelago-standing-permission-methods.ts'
    ])
    const entries = readdirSync(methodsDir).filter(
      (name) =>
        (name.startsWith('pelago-') || name.startsWith('ztc-')) &&
        name.endsWith('.ts') &&
        !name.endsWith('.test.ts')
    )
    const violations: string[] = []
    for (const file of entries) {
      if (allowLocalOnly.has(file)) {
        continue
      }
      const src = readFileSync(join(methodsDir, file), 'utf8')
      if (/\blocalDesktopOwnerOnly\s*\(/.test(src)) {
        violations.push(`${file}: raw localDesktopOwnerOnly(...)`)
      }
    }
    const gitBranchSrc = readFileSync(join(methodsDir, 'source-control', 'git', 'git-branch-methods.ts'), 'utf8')
    if (/function\s+assertHostDesktopOwner\b/.test(gitBranchSrc)) {
      violations.push('git-branch-methods.ts: duplicate local assertHostDesktopOwner definition')
    }
    expect(violations).toEqual([])
    expect(PELAGO_PIPELINE_METHODS.length).toBeGreaterThan(0)
  })
})
