// Comprehensive governance & security tests for Chief-of-Staff direct company-settings authority:
// - Full matrix: company-settings RPCs & native Direct tools x {chief, lead, member, local-cli}
//   x {balanced, autonomous, approval} x {owner_in_chat, scheduled_task, delegated_task, external_web_read}
// - Audit + 1-click rollback preservation for direct Chief mutations
// - Unauthenticated / spoofed / expired / paused / look-around / non-owner / read-error fail-closed checks
// - Owner-only redlines that remain forbidden even for Chief
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import type * as BotHomeModule from '../bot-home'
import {
  clearTurnExternalReadsForTests,
  markTurnReadExternalContent,
  noteSessionTurn
} from '../../pelago-direct/pelago-direct-turn-external-reads'

const state = vi.hoisted(() => ({
  botsRootOverride: null as string | null,
  turnFor: 'owner' as 'owner' | 'someone_else' | 'none'
}))

vi.mock('../bot-home', async () => {
  const actual = await vi.importActual<typeof BotHomeModule>('../bot-home')
  return {
    ...actual,
    botsRootFolder: () => state.botsRootOverride ?? actual.botsRootFolder(),
    botHomeFolder: (bot: Pick<Bot, 'folder'>, botsRoot?: string) =>
      actual.botHomeFolder(bot, botsRoot ?? state.botsRootOverride ?? actual.botsRootFolder())
  }
})
vi.mock('../bot-turn-for', () => ({
  sameSession: (a: string, b: string) => a === b,
  botTurnFor: vi.fn(async () => state.turnFor)
}))
vi.mock('./pelago-department-channel-sync', () => ({
  syncAffectedPelagoDepartmentChannels: vi.fn(async () => {}),
  syncPelagoDepartmentChannel: vi.fn(async () => ({
    status: 'synced',
    groupId: 'grp-dept',
    memberCount: 2
  }))
}))
vi.mock('../pelago-vault/pelago-credential-vault-store', () => ({
  collectAllPelagoCredentialVaultSecrets: async () => [],
  getHostPelagoCredentialVaultStore: () => ({
    listEntries: async () => ({ available: false, entries: [] }),
    pruneDeletedDepartmentAcl: async () => 0,
    pruneDeletedBotAcl: async () => 0,
    upsertEntry: async () => ({})
  })
}))
vi.mock('../../runtime/rpc/methods/bots-composio', () => ({
  composioBotsOf: () => ({ willDelete: async () => {}, forget: async () => {} })
}))
vi.mock('../../runtime/rpc/methods/bots-tools', () => ({ forgetDeletedBotTools: async () => {} }))
vi.mock('../../runtime/rpc/methods/bots-home-release', () => ({ releaseDeletedBotLinks: () => {} }))
vi.mock('../../google/google-setup-runs', () => ({ googleSetupRuns: () => ({ forget: () => {} }) }))
vi.mock('../bot-group-runtime', () => ({
  botGroupRoomOfSession: () => null,
  settleBotGroupPausedBot: vi.fn(async () => {}),
  runtimeBotGroups: () => ({ store: { listing: () => [{ id: 'grp-1', name: 'Ops Room' }] }, delete: vi.fn(async () => {}) })
}))
vi.mock('../memory-index/shared-memory-derived-index', () => ({
  searchSharedBrainDerivedMemory: vi.fn(async () => null),
  syncSharedBrainDerivedMemoryIndex: vi.fn(async () => undefined)
}))
vi.mock('../pelago-bot-provider-switch', () => ({ syncBotActiveSessionsAfterModelUpdate: vi.fn(async () => undefined) }))
vi.mock('../bot-own-skills', () => ({ linkBotOwnSkills: vi.fn(async () => undefined) }))
vi.mock('../bot-paused-mail', () => ({ releaseHeldBotMail: vi.fn() }))
vi.mock('../../runtime/rpc/methods/orchestration/messaging/bot-request-outcome', () => ({
  dropUnreadBotRequests: vi.fn(async () => undefined)
}))

import { createBotMemoryHistory } from '../bot-memory-history'
import { createBotMemoryRecord } from '../bot-memory-record'
import { localBotHomeFilesystem } from '../bot-home'
import { botToolRelay } from '../tool-relay/bot-tool-relay'
import {
  addZtcSharedMemoryFact,
  readZtcSharedSnapshot,
  writeZtcSharedSoul,
  writeZtcSharedTopic
} from '../ztc-shared/ztc-shared-bot-store'
import { writeZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import { BOT_CREATE_METHOD } from '../../runtime/rpc/methods/bots-create'
import { PELAGO_CREDENTIAL_VAULT_METHODS } from '../../runtime/rpc/methods/pelago-credential-vault-methods'
import { PELAGO_DEPARTMENT_METHODS } from '../../runtime/rpc/methods/pelago-department-methods'
import { PELAGO_MODEL_FABRIC_METHODS } from '../../runtime/rpc/methods/pelago-model-fabric-methods'
import { PELAGO_ORG_METHODS } from '../../runtime/rpc/methods/pelago-org-methods'
import { ZTC_BOTS_SHARED_METHODS } from '../../runtime/rpc/methods/ztc-bots-shared'
import { attachBotCliAuthToContext } from '../../runtime/rpc/server/bot-cli-auth-tokens'
import { writeCollabSharedMemory } from '../../pelago-direct/pelago-direct-collab-memory-ops'
import { writeCollabSubordinate } from '../../pelago-direct/pelago-direct-collab-subordinate-ops'
import { answerApprovalAsManager } from './pelago-approval-manager-answer'
import { writePelagoDepartmentMemory } from './pelago-department-memory'
import { rollbackPelagoAuditRecord } from './pelago-governance-executor'
import { authorizePelagoGovernance } from './pelago-governance-runtime-auth'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'
import { decideAndApplyPelagoProposal } from './pelago-proposal-decision'

const tempDirs: string[] = []

function makeBot(id: string, name: string, org: Bot['org'], extra?: Partial<Bot>): Bot {
  return {
    id, name, hostId: 'local', folder: id, folderWorkspaceId: `fw-${id}`, agent: 'pelago-direct',
    avatar: null, chatSessionId: `sess-${id}`, paused: false, members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null, linear: null, github: null, org, createdAt: 1, updatedAt: 1, ...extra
  }
}

function createInMemoryHistory(): ReturnType<typeof createBotMemoryHistory> {
  const files = new Map<string, string>()
  return createBotMemoryHistory({
    read: async (botId) => files.get(botId) ?? null,
    write: async (botId, text) => {
      if (text === null) {
        files.delete(botId)
      } else {
        files.set(botId, text)
      }
    },
    bots: async () => [...files.keys()]
  })
}

const findMethod = <T extends readonly { name: string; handler: (...args: never[]) => unknown }[]>(
  list: T,
  name: string
) => list.find((m) => m.name === name)!

type ActorKind = 'chief' | 'lead' | 'member' | 'local-cli'
type TurnContextKind = 'owner_in_chat' | 'scheduled_task' | 'delegated_task' | 'external_web_read'

function createHarness() {
  const root = mkdtempSync(join(tmpdir(), 'pelago-chief-cfg-'))
  tempDirs.push(root)
  state.botsRootOverride = root
  const store = PelagoOrgStore.open(':memory:')
  const remote = inProcessPelagoOrg(() => store)
  const memory = createBotMemoryRecord(localBotHomeFilesystem, createInMemoryHistory())

  const botsMap = new Map<string, Bot>([
    ['chief', makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })],
    ['lead', makeBot('lead', 'EngLead', { role: 'lead', managerBotId: 'chief', departmentId: 'dept-eng', department: 'Engineering' })],
    ['fe', makeBot('fe', 'Frontend', { role: 'member', managerBotId: 'lead', departmentId: 'dept-eng', department: 'Engineering' }, { description: 'Builds UI' })],
    ['ops', makeBot('ops', 'Ops', { role: 'member', managerBotId: 'chief', departmentId: 'dept-ops', department: 'Ops' }, { description: 'Runs Ops' })],
    ['paused-chief', makeBot('paused-chief', 'PausedChief', { role: 'chief', managerBotId: null }, { paused: true })]
  ])

  for (const bot of botsMap.values()) {
    mkdirSync(join(root, bot.folder, 'memory'), { recursive: true })
    writeFileSync(join(root, bot.folder, 'SOUL.md'), `# ${bot.name}\n\nInitial soul.\n`)
  }

  store.upsertDepartment({ deptId: 'dept-eng', name: 'Engineering', headBotId: 'lead' })
  store.upsertDepartment({ deptId: 'dept-ops', name: 'Ops' })
  store.upsertDepartment({
    deptId: 'dept-fin',
    name: 'Finance',
    modelPolicy: { routingMode: 'policy', maxTier: 'economy' }
  })

  let automationRuns: { automationId: string; chatSessionId: string; status: string }[] = []
  let activeDelegationBySession = new Map<string, Record<string, unknown>>()
  let lookAroundSession: string | null = null
  let listAutomationRunsError: Error | null = null
  let createdSeq = 0

  const runtime = {
    bots: {
      enabled: () => true,
      assertEnabled: () => {},
      list: () => [...botsMap.values()],
      memory,
      create: vi.fn(async (input: Record<string, unknown>) => {
        createdSeq += 1
        const id = `new-bot-${createdSeq}`
        const bot = makeBot(id, String(input.name), input.org as Bot['org'])
        mkdirSync(join(root, bot.folder), { recursive: true })
        botsMap.set(id, bot)
        return bot
      }),
      update: vi.fn(async (botId: string, patch: Record<string, unknown>) => {
        const cur = botsMap.get(botId)!
        const next = { ...cur, ...patch } as Bot
        if (patch.description === null || patch.description === '') {
          delete next.description
        }
        botsMap.set(botId, next)
        return next
      }),
      delete: vi.fn(async ({ botId }: { botId: string }) => {
        botsMap.delete(botId)
      })
    },
    listAutomationRuns: () => {
      if (listAutomationRunsError) {
        throw listAutomationRunsError
      }
      return automationRuns
    },
    notifyBotsChanged: vi.fn(),
    pelagoDesktopBriefing: { syncFromDefaults: vi.fn() },
    pelagoArtifacts: {
      unlinkMemoryProvenance: vi.fn(async () => true),
      listMemoryProvenance: vi.fn(async () => [])
    },
    lookAround: {
      botOfLook: (sid: string) => (sid === lookAroundSession ? 'chief' : null),
      botOfTidyUp: () => null
    },
    pelagoPipelines: {
      onBotUnavailable: vi.fn(),
      onBotDeleted: vi.fn(async () => {}),
      getBoundBotIdForSession: (sid: string) =>
        [...botsMap.values()].find((b) => b.chatSessionId === sid)?.id ?? null
    },
    pelagoOrg: {
      ...remote,
      decideProposalWithScreenAskId: async (id: string, d: 'approved' | 'rejected', n?: string | null, expected?: string) =>
        remote.decideProposalWithScreenAskId(id, d, n, expected),
      findActiveDelegationForSession: async (sid: string) => activeDelegationBySession.get(sid) ?? null,
      listDelegations: async () => [],
      notifyProposalDecided: vi.fn(),
      recordAudit: async (input: Parameters<PelagoOrgStore['appendAudit']>[0]) => remote.appendAudit(input),
      onBotUnavailable: vi.fn(async () => {}),
      onBotDeleted: vi.fn(async () => {})
    }
  }

  const botCtx = (botId: string) => {
    const ctx = { runtime: runtime as never, caller: { kind: 'local-cli' as const } } as never
    attachBotCliAuthToContext(ctx, { kind: 'session', sessionId: `sess-${botId}` })
    return ctx
  }
  const localCliCtx = () =>
    ({ runtime: runtime as never, caller: { kind: 'local-cli' as const } }) as never

  const setupContext = (actor: ActorKind, turnCtx: TurnContextKind) => {
    clearTurnExternalReadsForTests()
    automationRuns = []
    activeDelegationBySession = new Map()
    lookAroundSession = null
    listAutomationRunsError = null
    if (actor === 'local-cli') {
      return localCliCtx()
    }
    const botId = actor === 'member' ? 'ops' : actor
    const sessionId = `sess-${botId}`
    noteSessionTurn(sessionId, 'turn-1')
    if (turnCtx === 'scheduled_task') {
      automationRuns = [{ automationId: 'auto-1', chatSessionId: sessionId, status: 'running' }]
    } else if (turnCtx === 'delegated_task') {
      activeDelegationBySession.set(sessionId, {
        delegationId: 'D-ext-1',
        issuerBotId: 'chief',
        assigneeBotId: botId,
        grantScopes: []
      })
    } else if (turnCtx === 'external_web_read') {
      markTurnReadExternalContent(sessionId, 'turn-1')
    }
    return botCtx(botId)
  }

  return {
    root,
    store,
    botsMap,
    memory,
    runtime,
    botCtx,
    localCliCtx,
    setupContext,
    setLookAroundSession: (sid: string | null) => {
      lookAroundSession = sid
    },
    setListAutomationRunsError: (err: Error | null) => {
      listAutomationRunsError = err
    },
    setActiveDelegation: (sid: string, del: Record<string, unknown> | null) => {
      if (del) {
        activeDelegationBySession.set(sid, del)
      } else {
        activeDelegationBySession.delete(sid)
      }
    }
  }
}

beforeEach(() => {
  state.turnFor = 'owner'
  clearTurnExternalReadsForTests()
})

afterEach(() => {
  vi.restoreAllMocks()
  clearTurnExternalReadsForTests()
  state.botsRootOverride = null
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Chief-of-Staff direct company-settings matrix across RPCs and native Direct tools', () => {
  const POLICIES: readonly PelagoGovernancePolicy[] = ['balanced', 'autonomous', 'approval']
  const ACTORS: readonly ActorKind[] = ['chief', 'lead', 'member', 'local-cli']
  const CONTEXTS: readonly TurnContextKind[] = [
    'owner_in_chat',
    'scheduled_task',
    'delegated_task',
    'external_web_read'
  ]

  const COMPANY_LEVEL_RPCS = [
    {
      name: 'shared_soul.set (bot shared-soul set)',
      run: async (_h: ReturnType<typeof createHarness>, ctx: never) => {
        const m = findMethod(ZTC_BOTS_SHARED_METHODS, 'bots.shared.saveSoul')
        return (await m.handler({ text: '# Company Rule\nCheck numbers twice.\n' } as never, ctx)) as Record<string, unknown>
      }
    },
    {
      name: 'shared_defaults.set (bot shared-defaults set)',
      run: async (_h: ReturnType<typeof createHarness>, ctx: never) => {
        const m = findMethod(ZTC_BOTS_SHARED_METHODS, 'bots.shared.saveDefaults')
        return (await m.handler({ defaults: { chiefGroupTriage: false } } as never, ctx)) as Record<string, unknown>
      }
    },
    {
      name: 'shared_memory topic-delete (bot shared-memory topic-delete)',
      run: async (_h: ReturnType<typeof createHarness>, ctx: never) => {
        await writeZtcSharedTopic('ops-notes.md', '# Ops\nOld note.\n')
        const m = findMethod(ZTC_BOTS_SHARED_METHODS, 'bots.shared.topic.delete')
        return (await m.handler({ name: 'ops-notes.md' } as never, ctx)) as Record<string, unknown>
      }
    },
    {
      name: 'shared_memory forget other (bot shared-memory forget)',
      run: async (h: ReturnType<typeof createHarness>, ctx: never) => {
        await addZtcSharedMemoryFact(h.memory, {
          text: 'Owner shared policy fact',
          by: { kind: 'owner' }
        })
        const m = findMethod(ZTC_BOTS_SHARED_METHODS, 'bots.shared.memory.forget')
        return (await m.handler({ fact: 'Owner shared policy fact' } as never, ctx)) as Record<string, unknown>
      }
    },
    {
      name: 'department.upsert create (bot dept create)',
      run: async (_h: ReturnType<typeof createHarness>, ctx: never) => {
        const m = findMethod(PELAGO_DEPARTMENT_METHODS, 'bots.org.departments.upsert')
        return (await m.handler({ name: 'Growth' } as never, ctx)) as Record<string, unknown>
      }
    },
    {
      name: 'department.upsert update (bot dept update)',
      run: async (_h: ReturnType<typeof createHarness>, ctx: never) => {
        const m = findMethod(PELAGO_DEPARTMENT_METHODS, 'bots.org.departments.upsert')
        return (await m.handler({ deptId: 'dept-ops', name: 'Operations' } as never, ctx)) as Record<string, unknown>
      }
    },
    {
      name: 'department.delete (bot dept delete)',
      run: async (_h: ReturnType<typeof createHarness>, ctx: never) => {
        const m = findMethod(PELAGO_DEPARTMENT_METHODS, 'bots.org.departments.delete')
        return (await m.handler({ deptId: 'dept-ops' } as never, ctx)) as Record<string, unknown>
      }
    },
    {
      name: 'department.assign (bot dept assign)',
      run: async (_h: ReturnType<typeof createHarness>, ctx: never) => {
        const m = findMethod(PELAGO_DEPARTMENT_METHODS, 'bots.org.departments.assign')
        return (await m.handler({ deptId: 'dept-ops', botIds: ['fe'] } as never, ctx)) as Record<string, unknown>
      }
    },
    {
      name: 'department.syncChannel (bot dept sync-channel)',
      run: async (_h: ReturnType<typeof createHarness>, ctx: never) => {
        const m = findMethod(PELAGO_DEPARTMENT_METHODS, 'bots.org.departments.syncChannel')
        return (await m.handler({ deptId: 'dept-ops' } as never, ctx)) as Record<string, unknown>
      }
    },
    {
      name: 'bot.org.assign cross-team (bot org assign)',
      run: async (_h: ReturnType<typeof createHarness>, ctx: never) => {
        const m = findMethod(PELAGO_ORG_METHODS, 'bots.org.assign')
        return (await m.handler({ botId: 'ops', title: 'Senior Ops' } as never, ctx)) as Record<string, unknown>
      }
    }
  ] as const

  it('enforces the full Chief / Lead / Member / local-cli x balanced / autonomous / approval x 4-context table for company-level RPCs', async () => {
    for (const policy of POLICIES) {
      for (const actor of ACTORS) {
        for (const turnCtx of CONTEXTS) {
          for (const entry of COMPANY_LEVEL_RPCS) {
            const h = createHarness()
            try {
              await writeZtcSharedDefaults({ governancePolicy: policy, chiefGroupTriage: true })
              await writeZtcSharedSoul('# Initial Company Rule\n')
              const ctx = h.setupContext(actor, turnCtx)
              const label = `${entry.name} | ${actor} | ${policy} | ${turnCtx}`

              if (actor === 'local-cli') {
                await expect(entry.run(h, ctx), label).rejects.toThrow(/desktop host|authenticated employee/i)
                expect(h.store.listProposals('pending'), label).toHaveLength(0)
                continue
              }
              if (actor === 'lead' || actor === 'member') {
                await expect(entry.run(h, ctx), label).rejects.toThrow(/Chief of Staff/i)
                expect(h.store.listProposals('pending'), label).toHaveLength(0)
                continue
              }

              const res = await entry.run(h, ctx)
              const chiefDirect = policy !== 'approval' && turnCtx === 'owner_in_chat'
              if (chiefDirect) {
                expect(res.pendingApproval, label).toBeFalsy()
                expect(h.store.listProposals('pending'), label).toHaveLength(0)
                expect(h.store.listAudits(5).length, label).toBeGreaterThan(0)
              } else {
                expect(res.pendingApproval, label).toBe(true)
                const pending = h.store.listProposals('pending')
                expect(pending, label).toHaveLength(1)
                expect(pending[0]!.action.startsWith('exec.'), label).toBe(false)
              }
            } finally {
              h.store.dispose()
            }
          }
        }
      }
    }
  })

  it('enforces the full matrix for bot.create, bot.configure (SOUL/description/model), and Pelago Direct native tools', async () => {
    const configureMethod = findMethod(PELAGO_ORG_METHODS, 'bots.org.configureBot')

    for (const policy of POLICIES) {
      for (const turnCtx of CONTEXTS) {
        const h = createHarness()
        try {
          await writeZtcSharedDefaults({ governancePolicy: policy })
          const chiefCtx = h.setupContext('chief', turnCtx)
          const chiefDirect = policy !== 'approval' && turnCtx === 'owner_in_chat'
          const label = `chief | ${policy} | ${turnCtx}`

          // 1. bot.create
          const created = (await BOT_CREATE_METHOD.handler(
            { name: 'XiaoWang', agent: 'pelago-direct', skipFirstRun: true, departmentId: 'dept-ops' } as never,
            chiefCtx
          )) as { bot?: Bot; pendingApproval?: boolean; proposal?: { action: string } }
          if (chiefDirect) {
            expect(created.pendingApproval, `bot.create ${label}`).toBeFalsy()
            expect(created.bot?.name).toBe('XiaoWang')
          } else {
            expect(created.pendingApproval, `bot.create ${label}`).toBe(true)
            expect(created.proposal?.action).toBe('bot.create')
          }

          // 2. bot.configure (SOUL + description + default model)
          const cfg = (await configureMethod.handler(
            {
              botId: 'ops',
              soulText: '# Ops\nUpdated by chief.\n',
              description: 'Owns daily operations',
              launch: { model: 'gpt-5' }
            } as never,
            chiefCtx
          )) as { pendingApproval?: boolean; soulUpdated?: boolean; descriptionUpdated?: boolean }
          if (chiefDirect) {
            expect(cfg.pendingApproval, `bot.configure ${label}`).toBeFalsy()
            expect(cfg.soulUpdated).toBe(true)
            expect(cfg.descriptionUpdated).toBe(true)
            expect(readFileSync(join(h.root, 'ops', 'SOUL.md'), 'utf8')).toContain('Updated by chief.')
            expect(h.botsMap.get('ops')?.description).toBe('Owns daily operations')
          } else {
            expect(cfg.pendingApproval, `bot.configure ${label}`).toBe(true)
          }

          // 3. Pelago Direct native tools: subordinate_write (soul & description) + shared_memory_write (company)
          const chiefBot = h.botsMap.get('chief')!
          const directSoul = await writeCollabSubordinate(h.runtime as never, chiefBot, 'sess-chief', {
            bot: 'Frontend',
            target: 'soul',
            content: '# Frontend\nDirect chief soul update.\n'
          })
          const directDesc = await writeCollabSubordinate(h.runtime as never, chiefBot, 'sess-chief', {
            bot: 'Frontend',
            target: 'description',
            content: 'Owns UI system'
          })
          const directMem = await writeCollabSharedMemory(h.runtime as never, chiefBot, 'sess-chief', {
            scope: 'company',
            mode: 'append',
            text: `Chief company note ${policy}-${turnCtx}`
          })
          if (chiefDirect) {
            expect(directSoul.pendingApproval, `subordinate_write soul ${label}`).toBeFalsy()
            expect(directSoul.applied).toBe(true)
            expect(directDesc.pendingApproval, `subordinate_write desc ${label}`).toBeFalsy()
            expect(directDesc.applied).toBe(true)
            expect(h.botsMap.get('fe')?.description).toBe('Owns UI system')
            expect(directMem.pendingApproval, `shared_memory_write ${label}`).toBe(false)
          } else {
            expect(directSoul.pendingApproval, `subordinate_write soul ${label}`).toBe(true)
            expect(directDesc.pendingApproval, `subordinate_write desc ${label}`).toBe(true)
            // Notes for everybody are daily work, by the clock too.
            expect(directMem.pendingApproval, `shared_memory_write ${label}`).toBe(policy === 'approval')
          }
        } finally {
          h.store.dispose()
        }
      }
    }
  })

  it('writes a department\u2019s notes by the clock without asking, and asks before a channel goes for good', async () => {
    const saveNotes = findMethod(PELAGO_DEPARTMENT_METHODS, 'bots.org.departments.memory.save')
    const deleteDepartment = findMethod(PELAGO_DEPARTMENT_METHODS, 'bots.org.departments.delete')
    for (const turnCtx of CONTEXTS) {
      const h = createHarness()
      try {
        await writeZtcSharedDefaults({ governancePolicy: 'balanced' })
        const ctx = h.setupContext('chief', turnCtx)
        const notes = (await saveNotes.handler(
          { deptId: 'dept-ops', text: '- New ops fact\n' } as never,
          ctx
        )) as { pendingApproval?: boolean }
        expect(notes.pendingApproval, turnCtx).toBeFalsy()
        const gone = (await deleteDepartment.handler(
          { deptId: 'dept-ops', deleteLinkedChannel: true } as never,
          ctx
        )) as { pendingApproval?: boolean }
        expect(gone.pendingApproval, turnCtx).toBe(true)
      } finally {
        h.store.dispose()
      }
    }
  })

  it('preserves audit + 1-click rollback for direct Chief mutations and preserves Lead subtree + grantScopes rules', async () => {
    const h = createHarness()
    try {
      await writeZtcSharedDefaults({ governancePolicy: 'balanced', chiefGroupTriage: true })
      await writeZtcSharedSoul('# Original Rules\n')
      const chiefCtx = h.setupContext('chief', 'owner_in_chat')

      // Chief directly edits shared SOUL -> rollback restores original
      const saveSoul = findMethod(ZTC_BOTS_SHARED_METHODS, 'bots.shared.saveSoul')
      await saveSoul.handler({ text: '# New Rules\n' } as never, chiefCtx)
      expect((await readZtcSharedSnapshot()).soul).toBe('# New Rules\n')
      const soulAudit = h.store.listAudits(1)[0]!
      await rollbackPelagoAuditRecord(h.runtime as never, soulAudit)
      expect((await readZtcSharedSnapshot()).soul).toBe('# Original Rules\n')

      // Chief directly creates a subordinate -> rollback removes created bot
      const created = (await BOT_CREATE_METHOD.handler(
        { name: 'TempHire', agent: 'pelago-direct', skipFirstRun: true } as never,
        chiefCtx
      )) as { bot: Bot }
      expect(h.botsMap.has(created.bot.id)).toBe(true)
      const createAudit = h.store.listAudits(1)[0]!
      await rollbackPelagoAuditRecord(h.runtime as never, createAudit)
      expect(h.botsMap.has(created.bot.id)).toBe(false)

      // Chief directly edits subordinate description via native tool -> rollback restores old description
      const chiefBot = h.botsMap.get('chief')!
      await writeCollabSubordinate(h.runtime as never, chiefBot, 'sess-chief', {
        bot: 'Frontend',
        target: 'description',
        content: 'Updated UI lead'
      })
      expect(h.botsMap.get('fe')?.description).toBe('Updated UI lead')
      const descAudit = h.store.listAudits(1)[0]!
      await rollbackPelagoAuditRecord(h.runtime as never, descAudit)
      expect(h.botsMap.get('fe')?.description).toBe('Builds UI')

      // Team Lead keeps existing subordinate permissions (own subtree assign, staged SOUL, propose bot.create, own dept memory)
      const leadCtx = h.setupContext('lead', 'owner_in_chat')
      const orgAssign = findMethod(PELAGO_ORG_METHODS, 'bots.org.assign')
      const leadAssign = (await orgAssign.handler(
        { botId: 'fe', title: 'Staff Frontend' } as never,
        leadCtx
      )) as { bot?: Bot; pendingApproval?: boolean }
      expect(leadAssign.pendingApproval).toBeFalsy()
      expect(leadAssign.bot?.org?.title).toBe('Staff Frontend')

      const configureMethod = findMethod(PELAGO_ORG_METHODS, 'bots.org.configureBot')
      const leadSoul = (await configureMethod.handler(
        { botId: 'fe', soulText: '# Frontend\nLead edit\n' } as never,
        leadCtx
      )) as { pendingApproval?: boolean }
      expect(leadSoul.pendingApproval).toBe(true)

      const leadCreate = (await BOT_CREATE_METHOD.handler(
        { name: 'JuniorFE', agent: 'pelago-direct', skipFirstRun: true } as never,
        leadCtx
      )) as { pendingApproval?: boolean }
      expect(leadCreate.pendingApproval).toBe(true)

      // Member CANNOT create bots (denied with Chief-of-Staff guidance, zero proposals)
      const memberCtx = h.setupContext('member', 'owner_in_chat')
      const beforeProposals = h.store.listProposals('pending').length
      await expect(
        BOT_CREATE_METHOD.handler({ name: 'RogueBot', agent: 'pelago-direct' } as never, memberCtx)
      ).rejects.toThrow(/Chief of Staff/i)
      expect(h.store.listProposals('pending').length).toBe(beforeProposals)

      // Explicit owner org.authority override on a non-Chief bot still works as before
      h.botsMap.set(
        'ops',
        makeBot('ops', 'Ops', {
          role: 'member',
          managerBotId: 'chief',
          authority: { manageSharedHub: true }
        })
      )
      const grantedCtx = h.setupContext('member', 'owner_in_chat')
      const overrideRes = (await saveSoul.handler({ text: '# Override Rule\n' } as never, grantedCtx)) as {
        pendingApproval?: boolean
      }
      expect(overrideRes.pendingApproval).toBe(true)

      // Delegated manage_shared_hub grant still follows existing rule
      h.botsMap.set('ops', makeBot('ops', 'Ops', { role: 'member', managerBotId: 'chief' }))
      h.setActiveDelegation('sess-ops', {
        delegationId: 'D-hub-1',
        issuerBotId: 'chief',
        assigneeBotId: 'ops',
        grantScopes: ['manage_shared_hub']
      })
      const delegatedRes = (await saveSoul.handler(
        { text: '# Delegated Rule\n' } as never,
        h.botCtx('ops')
      )) as { pendingApproval?: boolean; proposal?: { delegationId: string | null } }
      expect(delegatedRes.pendingApproval).toBe(true)
      expect(delegatedRes.proposal?.delegationId).toBe('D-hub-1')
    } finally {
      h.store.dispose()
    }
  })

  it('rejects local-cli, session-only without token, mismatched token, expired token, paused Chief, look-around, non-owner turns, and fails closed on automation read error', async () => {
    const h = createHarness()
    try {
      await writeZtcSharedDefaults({ governancePolicy: 'balanced' })
      const localCtx = h.localCliCtx()

      // 1. Bare local-cli without identity
      await expect(
        authorizePelagoGovernance(localCtx, {}, { action: 'shared_soul.set' })
      ).rejects.toThrow(/desktop host|authenticated employee/i)

      // 2. callerSessionId only without botToken
      await expect(
        authorizePelagoGovernance(localCtx, { callerSessionId: 'sess-chief' }, { action: 'shared_soul.set' })
      ).rejects.toThrow(/Only the owner or an authorized Pelago bot/i)

      // 3. Another bot's token paired with Chief's callerSessionId
      vi.spyOn(botToolRelay, 'botOf').mockImplementation((tok) =>
        tok === 'tok-ops' ? 'ops' : tok === 'tok-chief' ? 'chief' : null
      )
      await expect(
        authorizePelagoGovernance(
          localCtx,
          { callerSessionId: 'sess-chief', botToken: 'tok-ops' },
          { action: 'shared_soul.set' }
        )
      ).rejects.toThrow(/does not belong/i)

      // 4. Expired/invalid botToken
      await expect(
        authorizePelagoGovernance(
          localCtx,
          { callerSessionId: 'sess-chief', botToken: 'tok-expired' },
          { action: 'shared_soul.set' }
        )
      ).rejects.toThrow(/token has ended/i)

      // 5. Paused Chief (both via transport auth and via botToken)
      await expect(
        authorizePelagoGovernance(
          h.botCtx('paused-chief'),
          {},
          { action: 'shared_soul.set' }
        )
      ).rejects.toThrow(/Paused/i)

      // 6. Look-around run
      const chiefCtx = h.setupContext('chief', 'owner_in_chat')
      h.setLookAroundSession('sess-chief')
      await expect(
        authorizePelagoGovernance(chiefCtx, {}, { action: 'shared_soul.set' })
      ).rejects.toThrow(/look-around/i)
      h.setLookAroundSession(null)

      // 7. Non-owner turn (turnFor !== 'owner')
      state.turnFor = 'someone_else'
      await expect(
        authorizePelagoGovernance(chiefCtx, {}, { action: 'shared_soul.set' })
      ).rejects.toThrow(/externally triggered/i)
      state.turnFor = 'owner'

      // 8. Read failure on listAutomationRuns fails closed (asks once, never allows directly)
      h.setListAutomationRunsError(new Error('sqlite busy'))
      const readErrGate = await authorizePelagoGovernance(chiefCtx, {}, { action: 'shared_soul.set' })
      expect(readErrGate.verdict).toBe('propose')

      // 9. Approved sync-channel proposal executes cleanly
      h.setListAutomationRunsError(null)
      const syncCtx = h.setupContext('chief', 'scheduled_task')
      const syncChannel = findMethod(PELAGO_DEPARTMENT_METHODS, 'bots.org.departments.syncChannel')
      const queuedSync = (await syncChannel.handler({ deptId: 'dept-ops' } as never, syncCtx)) as {
        pendingApproval?: boolean
        proposal?: { proposalId: string }
      }
      expect(queuedSync.pendingApproval).toBe(true)
      const approvedSync = await decideAndApplyPelagoProposal(h.runtime as never, {
        proposalId: queuedSync.proposal!.proposalId,
        decision: 'approved'
      })
      expect(approvedSync.ok).toBe(true)
    } finally {
      h.store.dispose()
    }
  })

  it('keeps all owner-only redlines strictly forbidden even for Chief in balanced and autonomous modes', async () => {
    for (const policy of ['balanced', 'autonomous'] as const) {
      const h = createHarness()
      try {
        await writeZtcSharedDefaults({ governancePolicy: policy, defaultGoogleEnabled: false })
        const chiefCtx = h.setupContext('chief', 'owner_in_chat')
        const saveDefaults = findMethod(ZTC_BOTS_SHARED_METHODS, 'bots.shared.saveDefaults')
        const orgAssign = findMethod(PELAGO_ORG_METHODS, 'bots.org.assign')
        const deptUpsert = findMethod(PELAGO_DEPARTMENT_METHODS, 'bots.org.departments.upsert')
        const deptDelete = findMethod(PELAGO_DEPARTMENT_METHODS, 'bots.org.departments.delete')
        const deptAssign = findMethod(PELAGO_DEPARTMENT_METHODS, 'bots.org.departments.assign')
        const decideProposal = findMethod(PELAGO_ORG_METHODS, 'bots.org.proposals.decide')

        // 1. Change governancePolicy
        await expect(
          saveDefaults.handler({ defaults: { governancePolicy: policy === 'balanced' ? 'autonomous' : 'balanced' } } as never, chiefCtx)
        ).rejects.toThrow(/human owner/i)

        // 2. Appoint or replace Chief
        await expect(
          BOT_CREATE_METHOD.handler({ name: 'NewChief', org: { role: 'chief' } } as never, chiefCtx)
        ).rejects.toThrow(/human owner|cannot assign/i)
        await expect(
          orgAssign.handler({ botId: 'lead', role: 'chief' } as never, chiefCtx)
        ).rejects.toThrow(/human owner/i)
        await expect(
          orgAssign.handler({ botId: 'chief', role: 'lead' } as never, chiefCtx)
        ).rejects.toThrow(/subordinate|Chief of Staff/i)

        // 3. Grant high-risk authority, full-access, modelFabric, google, hostMcpServers, webAccessEnabled
        for (const badCreate of [
          { name: 'B1', org: { authority: { allowShellEventRules: true } } },
          { name: 'B2', permissionMode: 'full-access' },
          { name: 'B3', modelFabric: { providerId: 'p1', modelId: 'm1' } },
          { name: 'B4', google: true },
          { name: 'B5', hostMcpServers: true },
          { name: 'B6', webAccessEnabled: true }
        ]) {
          await expect(
            BOT_CREATE_METHOD.handler(badCreate as never, chiefCtx),
            JSON.stringify(badCreate)
          ).rejects.toThrow(/human owner|cannot assign/i)
        }
        await expect(
          orgAssign.handler({ botId: 'ops', authority: { manageSharedHub: true } } as never, chiefCtx)
        ).rejects.toThrow(/human owner/i)
        for (const badDefaults of [
          { defaultPermissionMode: 'full-access' },
          { defaultGoogleEnabled: true },
          { defaultHostMcpEnabled: false },
          { defaultWebAccessEnabled: false }
        ]) {
          await expect(
            saveDefaults.handler({ defaults: badDefaults } as never, chiefCtx),
            JSON.stringify(badDefaults)
          ).rejects.toThrow(/human owner/i)
        }

        // 4. Cross policy-restricted department boundaries
        await expect(
          deptUpsert.handler({ deptId: 'dept-fin', name: 'Finance', modelPolicy: { routingMode: 'autonomous', maxTier: 'frontier' } } as never, chiefCtx)
        ).rejects.toThrow(/Only the owner/i)
        await expect(
          deptDelete.handler({ deptId: 'dept-fin' } as never, chiefCtx)
        ).rejects.toThrow(/Only the owner/i)
        await expect(
          deptAssign.handler({ deptId: 'dept-ops', botIds: ['fe'] } as never, chiefCtx)
        ).resolves.toBeDefined()
        // Move bot out of policy-governed dept-fin
        h.botsMap.set('ops', makeBot('ops', 'Ops', { role: 'member', managerBotId: 'chief', departmentId: 'dept-fin' }))
        await expect(
          orgAssign.handler({ botId: 'ops', departmentId: 'dept-ops' } as never, chiefCtx)
        ).rejects.toThrow(/human owner/i)
        await expect(
          deptAssign.handler({ deptId: 'dept-ops', botIds: ['ops'] } as never, chiefCtx)
        ).rejects.toThrow(/Only the owner/i)

        // 5. Approve own proposal (both via owner RPC and manager answer path)
        const ownProposal = h.store.createProposal({
          actorBotId: 'chief',
          actorBotName: 'Chief',
          action: 'shared_soul.set',
          targetId: '_shared/SOUL.md',
          summary: 'Update shared rules',
          payloadJson: JSON.stringify({ text: '# Self approved?' })
        })
        await expect(
          decideProposal.handler({ proposalId: ownProposal.proposalId, decision: 'approved' } as never, chiefCtx)
        ).rejects.toThrow(/Only the human owner/i)
        await expect(
          answerApprovalAsManager(h.runtime as never, h.botsMap.get('chief')!, {
            proposalId: ownProposal.proposalId,
            decision: 'approve'
          })
        ).rejects.toThrow(/does not wait for you/i)

        // 6. Read or modify Credential Vault passwords/secrets
        for (const vaultMethod of PELAGO_CREDENTIAL_VAULT_METHODS) {
          await expect(
            vaultMethod.handler({ id: 'v1', limit: 10, field: 'secret' } as never, chiefCtx),
            vaultMethod.name
          ).rejects.toThrow(/local desktop owner/i)
        }

        // 7. Model Routing Center settings
        for (const fabricMethod of PELAGO_MODEL_FABRIC_METHODS.slice(0, 5)) {
          await expect(
            fabricMethod.handler({ id: 'p1', providerId: 'p1', label: 'x', secret: 's' } as never, chiefCtx),
            fabricMethod.name
          ).rejects.toThrow(/Only the owner/i)
        }
      } finally {
        h.store.dispose()
      }
    }
  })
})
