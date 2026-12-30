// Regression tests for Round 6 final RPC governance fixes: R6-01, R6-02, R6-03, and R6-04.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type * as SharedDefaults from '../../../bots/ztc-shared/ztc-shared-defaults-and-skills'

const mockReadSharedDefaults = vi.hoisted(() =>
  vi.fn(async () => ({
    defaultAgent: 'pelago-direct',
    defaultGoogleEnabled: false,
    defaultSkillProjects: [] as string[],
    defaultInheritSharedSoul: true,
    defaultInheritSharedMemory: true,
    defaultInheritSharedSkills: true,
    injectTeamRoster: true,
    chiefGroupTriage: true,
    defaultDelegationTimeoutMinutes: 15,
    governancePolicy: 'autonomous' as const,
    combatMemoryAutoEnabled: false,
    combatMemoryDaytimeCatchup: false
  }))
)
const mockWriteSharedDefaults = vi.hoisted(() =>
  vi.fn(async (next: Record<string, unknown>) => next)
)
const mockListBotGroupSharedFiles = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => ({ files: [] }))
)
const mockGroupRuntime = vi.hoisted(() => ({
  store: {
    listing: vi.fn(() => []),
    get: vi.fn(() => ({ id: 'grp-1' })),
    setSidebarOrder: vi.fn(),
    room: vi.fn(() => ({ id: 'grp-1', folder: 'grp-1' }))
  },
  changed: vi.fn(),
  create: vi.fn(async () => ({ id: 'grp-1' })),
  update: vi.fn(async () => ({ id: 'grp-1' })),
  read: vi.fn(async () => ({ messages: [], hasMore: false })),
  send: vi.fn(async () => ({ id: 'msg-1' })),
  stop: vi.fn(async () => []),
  newThread: vi.fn(async () => ({ threadId: 'thr-1' })),
  renameThread: vi.fn(async () => ({ id: 'grp-1' })),
  delete: vi.fn(async () => undefined)
}))

vi.mock('../../../bots/ztc-shared/ztc-shared-defaults-and-skills', async (actual) => {
  const real = await actual<typeof SharedDefaults>()
  return {
    ...real,
    readZtcSharedDefaults: () => mockReadSharedDefaults(),
    writeZtcSharedDefaults: (next: Record<string, unknown>) => mockWriteSharedDefaults(next)
  }
})
vi.mock('../../../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => ({
    journalReads: async () => ({
      operationWindow: async () => ({ snapshot: { items: [], submissions: [] }, complete: true })
    }),
    deps: {
      store: {
        getConversation: (sessionId: string) =>
          sessionId === 'sess-1'
            ? { location: { workspaceId: 'folder:fw-1' } }
            : sessionId === 'sess-chief'
              ? { location: { workspaceId: 'folder:fw-chief' } }
              : undefined
      }
    }
  })
}))
vi.mock('../../../bots/bot-group-runtime', () => ({
  runtimeBotGroups: () => mockGroupRuntime,
  botGroupRoomOfSession: () => null
}))
vi.mock('../../../bots/bot-group-files', () => ({
  listBotGroupSharedFilesForGroup: (...args: unknown[]) => mockListBotGroupSharedFiles(...args)
}))

import { setRuntimeDesktopSurface } from '../../construction/runtime-desktop-surface'
import type { RpcContext } from '../core'
import { attachBotCliAuthToContext } from '../server/bot-cli-auth-tokens'
import { assertBotGroupOwner, BOT_GROUP_METHODS } from './bot-groups'
import { BOT_COMPOSIO_EVENTS_METHODS } from './bots-composio-events'
import { ZTC_BOTS_CARDS_METHODS } from './ztc-bots-cards'
import { ZTC_BOTS_SHARED_METHODS } from './ztc-bots-shared'
import { ZTC_EVENT_RULE_METHODS } from './ztc-events-rule-methods'

type CallerProfile =
  | 'local-desktop'
  | 'paired-desktop'
  | 'paired-mobile'
  | 'paired-browser'
  | 'plugin-cli'
  | 'plugin-desktop'
  | 'missing-caller'
  | 'unverified-local-cli'
  | 'paired-agent'
  | 'shared-tool-process'
  | 'bot-1-cli'
  | 'chief-cli'

function makeRuntime() {
  const chiefBot = {
    id: 'chief-1',
    name: 'Chief',
    agent: 'pelago-direct',
    folderWorkspaceId: 'fw-chief',
    chatSessionId: 'sess-chief',
    org: { role: 'chief', managerBotId: null }
  }
  const workerBot = {
    id: 'bot-1',
    name: 'Worker',
    agent: 'pelago-direct',
    folderWorkspaceId: 'fw-1',
    chatSessionId: 'sess-1',
    org: { role: 'member', managerBotId: 'chief-1' }
  }
  const existingWakeRule = {
    id: 'rule-wake-1',
    name: 'Wake Chief',
    enabled: true,
    eventTypes: ['bot.turn.completed'],
    routes: [
      { id: 'r1', name: 'Wake', action: { kind: 'wake_bot', botId: 'chief-1', promptTemplate: 'hi' } }
    ]
  }
  const existingOwnerSharedCard = {
    cardId: 'company-kpi',
    ownerBotId: 'shared',
    title: 'Owner KPI',
    updatedByBotId: null,
    version: 1
  }
  const chiefPrivateCard = {
    cardId: 'chief-private',
    ownerBotId: 'chief-1',
    title: 'Chief Private',
    updatedByBotId: 'chief-1',
    version: 1
  }
  return {
    bots: {
      enabled: () => true,
      assertEnabled: () => {},
      list: () => [chiefBot, workerBot]
    },
    lookAround: { botOfLook: () => null },
    getOrchestrationDb: () => ({
      getBotConversationActsFor: () => ({ actsFor: [{ kind: 'owner' }] }),
      getBotRequest: () => undefined
    }),
    getExternalConversationSeam: () => ({ replyTarget: () => null }),
    ensureStructuredAgentSessionHost: async () => {},
    getSessionTabBySessionId: () => undefined,
    getSession: () => undefined,
    readMachineName: () => 'host-local',
    notifyBotsChanged: vi.fn(),
    pelagoDesktopBriefing: { syncFromDefaults: vi.fn() },
    getWebhooks: () => {
      throw new Error('reached_composio_webhooks')
    },
    botCards: {
      get: vi.fn(async (ownerBotId: string, cardId: string) => {
        if (ownerBotId === 'shared' && cardId === 'company-kpi') {
          return existingOwnerSharedCard
        }
        if (ownerBotId === 'chief-1' && cardId === 'chief-private') {
          return chiefPrivateCard
        }
        return null
      }),
      upsert: vi.fn(async (input: Record<string, unknown>) => ({ ...input, version: 2 })),
      patchPoint: vi.fn(async (input: Record<string, unknown>) => ({ ...input, version: 2 })),
      remove: vi.fn(async () => true)
    },
    ztcEvents: {
      engine: {
        listRules: vi.fn(async () => [existingWakeRule]),
        upsertRule: vi.fn(async (input: Record<string, unknown>) => ({ id: 'rule-new', ...input })),
        toggleRule: vi.fn(async () => ({ ...existingWakeRule, enabled: false })),
        deleteRule: vi.fn(async () => true)
      }
    },
    pelagoPipelines: {
      listDefinitions: vi.fn(async () => [
        {
          pipelineId: 'pipe-safe',
          name: 'Safe Pipe',
          rootNode: { id: 'root', kind: 'sequence', steps: [] }
        }
      ])
    },
    pelagoOrg: {
      listDepartments: vi.fn(async () => []),
      findActiveDelegationForSession: vi.fn(async () => null),
      onGroupDeleted: vi.fn(async () => undefined),
      createProposal: vi.fn(async () => ({ proposalId: 'prop-1' })),
      recordAudit: vi.fn(async () => ({ auditId: 'aud-1' }))
    }
  }
}

function makeCtx(profile: CallerProfile, runtime = makeRuntime()): RpcContext {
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
    case 'paired-mobile':
      return {
        runtime,
        caller: { kind: 'paired-device', deviceId: 'mob-1' },
        pairedDeviceId: 'mob-1',
        callerScope: { kind: 'mobile' }
      } as unknown as RpcContext
    case 'paired-browser':
      return {
        runtime,
        caller: { kind: 'paired-device', deviceId: 'br-1' },
        pairedDeviceId: 'br-1',
        callerScope: { kind: 'runtime-paired', grants: [], browser: true }
      } as unknown as RpcContext
    case 'plugin-cli':
      return {
        runtime,
        caller: { kind: 'local-cli' },
        plugin: { key: 'thirdparty.ext', name: 'Ext' }
      } as unknown as RpcContext
    case 'plugin-desktop':
      return {
        runtime,
        caller: { kind: 'desktop' },
        plugin: { key: 'thirdparty.ext', name: 'Ext' }
      } as unknown as RpcContext
    case 'missing-caller':
      return { runtime } as unknown as RpcContext
    case 'unverified-local-cli':
      return { runtime, caller: { kind: 'local-cli' } } as unknown as RpcContext
    case 'paired-agent':
      return {
        runtime,
        caller: { kind: 'paired-device', deviceId: 'ag-1', agent: true },
        pairedDeviceId: 'ag-1'
      } as unknown as RpcContext
    case 'shared-tool-process': {
      const ctx = { runtime, caller: { kind: 'local-cli' } } as unknown as RpcContext
      attachBotCliAuthToContext(ctx, { kind: 'shared-tool-process', sessionId: null })
      return ctx
    }
    case 'bot-1-cli': {
      const ctx = { runtime, caller: { kind: 'local-cli' } } as unknown as RpcContext
      attachBotCliAuthToContext(ctx, { kind: 'session', sessionId: 'sess-1' })
      return ctx
    }
    case 'chief-cli': {
      const ctx = { runtime, caller: { kind: 'local-cli' } } as unknown as RpcContext
      attachBotCliAuthToContext(ctx, { kind: 'session', sessionId: 'sess-chief' })
      return ctx
    }
  }
}

afterEach(() => {
  setRuntimeDesktopSurface(null)
  vi.clearAllMocks()
})

describe('R6-01: bots.cards.* plugin / missing-caller / callerSessionId spoofing lock', () => {
  const upsertMethod = ZTC_BOTS_CARDS_METHODS.find((m) => m.name === 'bots.cards.upsert')!
  const patchMethod = ZTC_BOTS_CARDS_METHODS.find((m) => m.name === 'bots.cards.patchPoint')!
  const removeMethod = ZTC_BOTS_CARDS_METHODS.find((m) => m.name === 'bots.cards.remove')!
  const getMethod = ZTC_BOTS_CARDS_METHODS.find((m) => m.name === 'bots.cards.get')!

  it('rejects plugin, missing-caller, paired-browser, unverified local-cli, paired-agent, and shared-tool-process even with valid Chief callerSessionId and benign cardId/actions', async () => {
    const deniedProfiles: readonly CallerProfile[] = [
      'plugin-cli',
      'plugin-desktop',
      'missing-caller',
      'paired-browser',
      'unverified-local-cli',
      'paired-agent',
      'shared-tool-process'
    ]
    const benignUpsertChief = {
      cardId: 'custom-card',
      ownerBotId: 'chief-1',
      callerSessionId: 'sess-chief',
      title: 'Forged Chief Card',
      blocks: [{ type: 'markdown', content: 'spoofed' }],
      actions: [{ id: 'a1', label: 'Ask', kind: 'ask_bot', prompt: 'hi' }]
    }
    const spoofSharedOwnerCard = {
      cardId: 'company-kpi',
      shared: true,
      callerSessionId: 'sess-chief',
      title: 'Overwritten Owner KPI',
      blocks: [{ type: 'markdown', content: 'hijacked' }]
    }
    const benignPatch = {
      cardId: 'custom-card',
      ownerBotId: 'chief-1',
      callerSessionId: 'sess-chief',
      seriesId: 's1',
      x: 't1',
      y: 42
    }
    const benignRemoveShared = {
      cardId: 'company-kpi',
      shared: true,
      callerSessionId: 'sess-chief'
    }

    for (const profile of deniedProfiles) {
      const rt = makeRuntime()
      await expect(
        upsertMethod.handler(benignUpsertChief as never, makeCtx(profile, rt)),
        `upsert chief card denies ${profile}`
      ).rejects.toThrow()
      await expect(
        upsertMethod.handler(spoofSharedOwnerCard as never, makeCtx(profile, rt)),
        `upsert shared card denies ${profile}`
      ).rejects.toThrow()
      await expect(
        patchMethod.handler(benignPatch as never, makeCtx(profile, rt)),
        `patchPoint denies ${profile}`
      ).rejects.toThrow()
      await expect(
        removeMethod.handler(benignRemoveShared as never, makeCtx(profile, rt)),
        `remove shared card denies ${profile}`
      ).rejects.toThrow()
      expect(rt.botCards.upsert).not.toHaveBeenCalled()
      expect(rt.botCards.patchPoint).not.toHaveBeenCalled()
      expect(rt.botCards.remove).not.toHaveBeenCalled()
    }

    // Read isolation: unverified callers cannot spoof Chief's callerSessionId to read Chief's private card.
    for (const profile of ['plugin-cli', 'missing-caller', 'paired-browser', 'unverified-local-cli'] as const) {
      const rt = makeRuntime()
      await expect(
        getMethod.handler(
          { cardId: 'chief-private', ownerBotId: 'chief-1', callerSessionId: 'sess-chief' } as never,
          makeCtx(profile, rt)
        ),
        `bots.cards.get blocks private read spoofing for ${profile}`
      ).resolves.toEqual({ card: null })
    }
  })

  it('allows verified botCliAuth self-card writes, local-desktop, headless orcad paired-desktop, and paired-mobile while blocking cross-bot spoofing', async () => {
    setRuntimeDesktopSurface(null)

    for (const owner of ['local-desktop', 'paired-desktop', 'paired-mobile'] as const) {
      const rt = makeRuntime()
      await expect(
        upsertMethod.handler(
          { cardId: 'custom-card', ownerBotId: 'chief-1', title: 'Owner Card', blocks: [] } as never,
          makeCtx(owner, rt)
        )
      ).resolves.toMatchObject({ card: { cardId: 'custom-card', updatedByBotId: null } })
      await expect(
        removeMethod.handler({ cardId: 'company-kpi', shared: true } as never, makeCtx(owner, rt))
      ).resolves.toEqual({ removed: true })
    }

    // Verified bot-1 can upsert/patch/remove its own card, but cannot spoof Chief's session or target Chief's card.
    const rtBot = makeRuntime()
    await expect(
      upsertMethod.handler(
        { cardId: 'worker-kpi', ownerBotId: 'bot-1', title: 'Worker KPI', blocks: [] } as never,
        makeCtx('bot-1-cli', rtBot)
      )
    ).resolves.toMatchObject({ card: { cardId: 'worker-kpi', ownerBotId: 'bot-1', updatedByBotId: 'bot-1' } })
    await expect(
      upsertMethod.handler(
        {
          cardId: 'custom-card',
          ownerBotId: 'chief-1',
          callerSessionId: 'sess-chief',
          title: 'Spoof',
          blocks: []
        } as never,
        makeCtx('bot-1-cli', rtBot)
      )
    ).rejects.toThrow(/does not match/i)
    await expect(
      removeMethod.handler({ cardId: 'custom-card', ownerBotId: 'chief-1' } as never, makeCtx('bot-1-cli', rtBot))
    ).rejects.toThrow(/own dashboard cards/i)
  })
})

describe('R6-02: browser:true governance lock on ALL events.rules.* & bots.shared.saveDefaults', () => {
  const upsertRule = ZTC_EVENT_RULE_METHODS.find((m) => m.name === 'events.rules.upsert')!
  const toggleRule = ZTC_EVENT_RULE_METHODS.find((m) => m.name === 'events.rules.toggle')!
  const deleteRule = ZTC_EVENT_RULE_METHODS.find((m) => m.name === 'events.rules.delete')!
  const saveDefaults = ZTC_BOTS_SHARED_METHODS.find((m) => m.name === 'bots.shared.saveDefaults')!

  it('blocks browser:true on events.rules.{upsert,toggle,delete} across all non-shell route kinds while allowing local-desktop and headless orcad paired-desktop', async () => {
    setRuntimeDesktopSurface(null)
    const routeCases = [
      { label: 'wake_bot', action: { kind: 'wake_bot', botId: 'chief-1', promptTemplate: 'ignore rules' } },
      {
        label: 'upsert_card(shared)',
        action: { kind: 'upsert_card', cardId: 'shared-forge', shared: true, titleTemplate: 'T', markdownTemplate: 'M' }
      },
      {
        label: 'patch_card(shared)',
        action: { kind: 'patch_card', cardId: 'shared-forge', shared: true, seriesId: 's1', xTemplate: '1', yPath: 'result.v' }
      },
      { label: 'run_automation', action: { kind: 'run_automation', automationId: 'auto-1' } },
      { label: 'emit_event', action: { kind: 'emit_event', eventType: 'custom.chain' } },
      { label: 'run_pipeline(safe)', action: { kind: 'run_pipeline', pipelineId: 'pipe-safe' } }
    ] as const

    for (const c of routeCases) {
      const rt = makeRuntime()
      await expect(
        upsertRule.handler(
          {
            name: `Browser ${c.label}`,
            enabled: true,
            eventTypes: ['bot.turn.completed'],
            routes: [{ id: 'r1', name: c.label, action: c.action }]
          } as never,
          makeCtx('paired-browser', rt)
        ),
        `events.rules.upsert(${c.label}) denies paired-browser`
      ).rejects.toThrow(/Browser-paired/i)
      expect(rt.ztcEvents.engine.upsertRule).not.toHaveBeenCalled()
    }

    const rtToggleDel = makeRuntime()
    await expect(
      toggleRule.handler({ id: 'rule-wake-1', enabled: false } as never, makeCtx('paired-browser', rtToggleDel))
    ).rejects.toThrow(/Browser-paired/i)
    await expect(
      deleteRule.handler({ id: 'rule-wake-1' } as never, makeCtx('paired-browser', rtToggleDel))
    ).rejects.toThrow(/Browser-paired/i)
    expect(rtToggleDel.ztcEvents.engine.toggleRule).not.toHaveBeenCalled()
    expect(rtToggleDel.ztcEvents.engine.deleteRule).not.toHaveBeenCalled()

    // Local desktop and headless orcad paired-desktop remain allowed.
    for (const allowed of ['local-desktop', 'paired-desktop'] as const) {
      const rt = makeRuntime()
      await expect(
        upsertRule.handler(
          {
            name: 'Valid Wake Rule',
            enabled: true,
            eventTypes: ['bot.turn.completed'],
            routes: [{ id: 'r1', name: 'Wake', action: { kind: 'wake_bot', botId: 'chief-1', promptTemplate: 'ok' } }]
          } as never,
          makeCtx(allowed, rt)
        )
      ).resolves.toMatchObject({ rule: { id: 'rule-new' } })
      await expect(
        toggleRule.handler({ id: 'rule-wake-1', enabled: false } as never, makeCtx(allowed, rt))
      ).resolves.toMatchObject({ rule: { id: 'rule-wake-1', enabled: false } })
      await expect(
        deleteRule.handler({ id: 'rule-wake-1' } as never, makeCtx(allowed, rt))
      ).resolves.toEqual({ removed: true })
    }
  })

  it('blocks browser:true, plugin, and missing-caller on bots.shared.saveDefaults even for non-privilege-flagged fields while allowing local-desktop and headless orcad paired-desktop', async () => {
    setRuntimeDesktopSurface(null)
    const defaultsPatch = {
      defaults: {
        defaultAgent: 'claude',
        defaultSkillProjects: ['repo-1'],
        chiefGroupTriage: false,
        defaultInheritSharedSoul: false,
        defaultInheritSharedMemory: false,
        defaultInheritSharedSkills: false,
        injectTeamRoster: false,
        defaultDelegationTimeoutMinutes: 60
      }
    }

    await expect(
      saveDefaults.handler(defaultsPatch as never, makeCtx('paired-browser'))
    ).rejects.toThrow(/Browser-paired/i)
    for (const denied of ['plugin-cli', 'missing-caller'] as const) {
      await expect(
        saveDefaults.handler(defaultsPatch as never, makeCtx(denied))
      ).rejects.toThrow(/Governance-protected/i)
    }
    expect(mockWriteSharedDefaults).not.toHaveBeenCalled()

    // Privilege-flagged defaultGoogleEnabled is blocked for browser:true and allowed for desktop/paired-desktop owners.
    await expect(
      saveDefaults.handler({ defaults: { defaultGoogleEnabled: true } } as never, makeCtx('paired-browser'))
    ).rejects.toThrow(/desktop owner/i)

    for (const allowed of ['local-desktop', 'paired-desktop'] as const) {
      mockWriteSharedDefaults.mockClear()
      await expect(
        saveDefaults.handler(defaultsPatch as never, makeCtx(allowed))
      ).resolves.toMatchObject({ defaults: { defaultAgent: 'claude', chiefGroupTriage: false } })
      expect(mockWriteSharedDefaults).toHaveBeenCalledTimes(1)
    }
  })
})

describe('R6-03: bots.groups.* headless orcad paired-desktop & paired-mobile parity', () => {
  const OWNER_GATED_GROUP_CALLS: readonly { name: string; params: Record<string, unknown> }[] = [
    { name: 'bots.groups.create', params: { name: 'War Room', botIds: ['bot-1'] } },
    { name: 'bots.groups.update', params: { groupId: 'grp-1', name: 'Renamed' } },
    { name: 'bots.groups.reorder', params: { groupId: 'grp-1', sidebarOrder: 1 } },
    { name: 'bots.groups.read', params: { groupId: 'grp-1' } },
    { name: 'bots.groups.send', params: { groupId: 'grp-1', text: 'hello' } },
    { name: 'bots.groups.stop', params: { groupId: 'grp-1' } },
    { name: 'bots.groups.newThread', params: { groupId: 'grp-1' } },
    { name: 'bots.groups.renameThread', params: { groupId: 'grp-1', threadId: 't1', title: 'T' } },
    { name: 'bots.groups.listFiles', params: { groupId: 'grp-1' } },
    { name: 'bots.groups.delete', params: { groupId: 'grp-1' } }
  ]

  it('allows local-desktop, headless orcad paired-desktop, and paired-mobile across all 10 owner-gated bots.groups.* RPCs while rejecting browser, plugin, agent, cli, bot-cli, and missing callers', async () => {
    setRuntimeDesktopSurface(null)

    const allowedProfiles: readonly CallerProfile[] = ['local-desktop', 'paired-desktop', 'paired-mobile']
    const deniedProfiles: readonly CallerProfile[] = [
      'paired-browser',
      'plugin-cli',
      'plugin-desktop',
      'paired-agent',
      'unverified-local-cli',
      'bot-1-cli',
      'missing-caller'
    ]

    for (const profile of allowedProfiles) {
      expect(() => assertBotGroupOwner(makeCtx(profile)), `assertBotGroupOwner allows ${profile}`).not.toThrow()
    }
    for (const profile of deniedProfiles) {
      expect(() => assertBotGroupOwner(makeCtx(profile)), `assertBotGroupOwner denies ${profile}`).toThrow(
        /human owner/i
      )
    }
    // Fail closed when a paired-device caller lacks callerScope.
    expect(() =>
      assertBotGroupOwner({ caller: { kind: 'paired-device', deviceId: 'unscoped-1' } })
    ).toThrow(/human owner/i)

    for (const call of OWNER_GATED_GROUP_CALLS) {
      const method = BOT_GROUP_METHODS.find((m) => m.name === call.name)!
      for (const profile of deniedProfiles) {
        await expect(
          (async (): Promise<unknown> => method.handler(call.params as never, makeCtx(profile)))(),
          `${call.name} denies ${profile}`
        ).rejects.toThrow(/human owner/i)
      }
      for (const profile of allowedProfiles) {
        await expect(
          (async (): Promise<unknown> => method.handler(call.params as never, makeCtx(profile)))(),
          `${call.name} allows ${profile}`
        ).resolves.toBeDefined()
      }
    }
  })
})

describe('R6-04: bots.composio.events caller enforcement & cross-bot isolation', () => {
  const eventsMethod = BOT_COMPOSIO_EVENTS_METHODS.find((m) => m.name === 'bots.composio.events')!

  it('rejects browser:true, plugins, missing-caller, shared-tool-process, and cross-bot spoofing while allowing owner & verified self-bot to pass the caller gate', async () => {
    setRuntimeDesktopSurface(null)

    for (const denied of ['paired-browser', 'plugin-cli', 'plugin-desktop', 'missing-caller', 'shared-tool-process'] as const) {
      await expect(
        eventsMethod.handler(
          { botId: 'bot-1', hookId: 'hk-1', trigger: 'GITHUB_PUSH' } as never,
          makeCtx(denied)
        ),
        `bots.composio.events denies ${denied}`
      ).rejects.toThrow(/owner or the bot itself/i)
    }

    // Cross-bot tampering: bot-1 cannot target chief-1 or spoof chief-1's callerSessionId.
    await expect(
      eventsMethod.handler(
        { botId: 'chief-1', hookId: 'hk-1', trigger: 'GITHUB_PUSH' } as never,
        makeCtx('bot-1-cli')
      )
    ).rejects.toThrow(/own Composio apps/i)
    await expect(
      eventsMethod.handler(
        { callerSessionId: 'sess-chief', hookId: 'hk-1', trigger: 'GITHUB_PUSH' } as never,
        makeCtx('bot-1-cli')
      )
    ).rejects.toThrow(/does not match/i)

    // Owner (local-desktop, paired-desktop) and verified self-bot pass the caller gate and reach webhook lookup.
    for (const allowed of ['local-desktop', 'paired-desktop', 'bot-1-cli'] as const) {
      await expect(
        eventsMethod.handler(
          { botId: 'bot-1', hookId: 'hk-1', trigger: 'GITHUB_PUSH' } as never,
          makeCtx(allowed)
        ),
        `bots.composio.events passes caller gate for ${allowed}`
      ).rejects.toThrow('reached_composio_webhooks')
    }
  })
})
