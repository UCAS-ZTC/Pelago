// Regression tests for v0.1.37 Track 2:
// Finding #1: Governance priority inversion on shared_soul.set & shared_defaults.set (staged diff + CAS + matrix)
// Finding #2: Complete secret-scrubbed beforeJson/afterJson snapshots, rollback & restricted audit visibility
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { buildPelagoGovernanceMatrix } from '../../../shared/ztc-bots/pelago-governance-matrix'
import type { PelagoGovernanceAuditRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type * as BotHomeModule from '../bot-home'

const harnessState = vi.hoisted(() => ({
  botsRootOverride: null as string | null,
  vaultSecrets: [] as string[],
  turnFor: 'owner' as 'owner' | 'other' | 'none'
}))

vi.mock('../bot-home', async () => {
  const actual = await vi.importActual<typeof BotHomeModule>('../bot-home')
  return {
    ...actual,
    botsRootFolder: () => harnessState.botsRootOverride ?? actual.botsRootFolder(),
    botHomeFolder: (bot: Pick<Bot, 'folder'>, botsRoot?: string) =>
      actual.botHomeFolder(bot, botsRoot ?? harnessState.botsRootOverride ?? actual.botsRootFolder())
  }
})
vi.mock('../bot-turn-for', () => ({
  botTurnFor: vi.fn(async () => harnessState.turnFor)
}))
vi.mock('./pelago-department-channel-sync', () => ({
  syncAffectedPelagoDepartmentChannels: vi.fn(async () => {}),
  syncPelagoDepartmentChannel: vi.fn(async () => ({
    status: 'skipped',
    groupId: null,
    memberCount: 0
  }))
}))
vi.mock('../pelago-vault/pelago-credential-vault-store', () => ({
  collectAllPelagoCredentialVaultSecrets: async () => harnessState.vaultSecrets,
  getHostPelagoCredentialVaultStore: () => ({
    listEntries: async () => ({ available: false, entries: [] }),
    pruneDeletedDepartmentAcl: async () => 0,
    upsertEntry: async () => ({})
  })
}))
vi.mock('../bot-group-runtime', () => ({
  botGroupRoomOfSession: () => null,
  runtimeBotGroups: () => ({
    store: { listing: () => [{ id: 'grp-1', name: 'Ops Room' }] },
    delete: vi.fn(async () => {})
  })
}))

import { PELAGO_DEPARTMENT_METHODS } from '../../runtime/rpc/methods/pelago-department-methods'
import { PELAGO_ORG_METHODS } from '../../runtime/rpc/methods/pelago-org-methods'
import { ZTC_BOTS_SHARED_METHODS } from '../../runtime/rpc/methods/ztc-bots-shared'
import { attachBotCliAuthToContext } from '../../runtime/rpc/server/bot-cli-auth-tokens'
import { readPelagoDepartmentMemory, writePelagoDepartmentMemory } from './pelago-department-memory'
import { readZtcSharedSnapshot, writeZtcSharedSoul } from '../ztc-shared/ztc-shared-bot-store'
import { readZtcSharedDefaults, writeZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import { rollbackPelagoAuditRecord } from './pelago-governance-executor'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'
import { decideAndApplyPelagoProposal } from './pelago-proposal-decision'

const tempDirs: string[] = []

function makeBot(id: string, name: string, org: Bot['org']): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'pelago-direct',
    avatar: null,
    chatSessionId: `sess-${id}`,
    paused: false,
    members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null,
    linear: null,
    github: null,
    org,
    createdAt: 1,
    updatedAt: 1
  }
}

function createHarness() {
  const root = mkdtempSync(join(tmpdir(), 'pelago-v37-gov-'))
  tempDirs.push(root)
  harnessState.botsRootOverride = root
  const store = PelagoOrgStore.open(':memory:')
  const remote = inProcessPelagoOrg(() => store)

  const botsMap = new Map<string, Bot>([
    ['chief', makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })],
    ['lead', makeBot('lead', 'EngLead', { role: 'lead', managerBotId: 'chief' })],
    ['fe', makeBot('fe', 'Frontend', { role: 'member', managerBotId: 'lead' })],
    ['qa', makeBot('qa', 'QA', { role: 'member', managerBotId: 'chief' })]
  ])

  let automationRuns: { automationId: string; chatSessionId: string; status: string }[] = []
  const runtime = {
    bots: {
      enabled: () => true,
      list: () => [...botsMap.values()],
      update: vi.fn(async (botId: string, patch: Record<string, unknown>) => {
        const cur = botsMap.get(botId)!
        const next = { ...cur, ...patch } as Bot
        botsMap.set(botId, next)
        return next
      })
    },
    listAutomationRuns: () => automationRuns,
    notifyBotsChanged: vi.fn(),
    pelagoDesktopBriefing: { syncFromDefaults: vi.fn() },
    pelagoOrg: {
      listDepartments: async () => remote.listDepartments(),
      getDepartment: async (id: string) => remote.getDepartment(id),
      upsertDepartment: async (input: Parameters<PelagoOrgStore['upsertDepartment']>[0]) =>
        remote.upsertDepartment(input),
      deleteDepartment: async (id: string) => remote.deleteDepartment(id),
      listGroupMeta: async () => remote.listGroupMeta(),
      getGroupMeta: async (id: string) => remote.getGroupMeta(id),
      upsertGroupMeta: async (input: Parameters<PelagoOrgStore['upsertGroupMeta']>[0]) =>
        remote.upsertGroupMeta(input),
      deleteGroupMeta: async (id: string) => remote.deleteGroupMeta(id),
      findActiveDelegationForSession: async () => null,
      listDelegations: async () => [],
      createProposal: async (input: Parameters<PelagoOrgStore['createProposal']>[0]) =>
        remote.createProposal(input),
      getProposal: async (id: string) => remote.getProposal(id),
      listOwnerProposals: async () => remote.listOwnerProposals(),
      listManagerProposals: async () => remote.listManagerProposals(),
      listProposals: async (status?: 'pending' | 'approved' | 'rejected') =>
        remote.listProposals(status),
      decideProposal: async (id: string, d: 'approved' | 'rejected', n?: string | null) =>
        remote.decideProposal(id, d, n),
      decideProposalWithScreenAskId: async (
        id: string,
        d: 'approved' | 'rejected',
        n?: string | null,
        expected?: string
      ) => remote.decideProposalWithScreenAskId(id, d, n, expected),
      revertProposalToPending: async (id: string) => remote.revertProposalToPending(id),
      notifyProposalDecided: vi.fn(),
      recordAudit: async (input: Parameters<PelagoOrgStore['appendAudit']>[0]) =>
        remote.appendAudit(input),
      listAudits: async (limit?: number) => remote.listAudits(limit),
      getAudit: async (id: string) => remote.getAudit(id),
      markAuditRolledBack: async (id: string) => remote.markAuditRolledBack(id)
    },
    lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
    pelagoPipelines: {
      getBoundBotIdForSession: (sid: string) =>
        [...botsMap.values()].find((b) => b.chatSessionId === sid)?.id ?? null
    }
  }

  const makeChiefCtx = () => {
    const ctx = { runtime: runtime as never, caller: { kind: 'local-cli' as const } } as never
    attachBotCliAuthToContext(ctx, { kind: 'session', sessionId: 'sess-chief' })
    return ctx
  }
  const makeOwnerCtx = () =>
    ({ runtime: runtime as never, caller: { kind: 'desktop' as const } }) as never
  const makePluginCtx = () =>
    ({
      runtime: runtime as never,
      caller: { kind: 'local-cli' as const },
      plugin: { id: 'third-party-plugin' }
    }) as never

  return {
    root,
    store,
    botsMap,
    runtime,
    setScheduled: (active: boolean) => {
      automationRuns = active ? [{ automationId: 'a1', chatSessionId: 'sess-chief', status: 'running' }] : []
    },
    makeChiefCtx,
    makeOwnerCtx,
    makePluginCtx
  }
}

const findMethod = <T extends readonly { name: string; handler: (...args: never[]) => unknown }[]>(
  list: T,
  name: string
) => list.find((m) => m.name === name)!

beforeEach(() => {
  harnessState.vaultSecrets = []
  harnessState.turnFor = 'owner'
})

afterEach(() => {
  vi.restoreAllMocks()
  harnessState.botsRootOverride = null
  harnessState.vaultSecrets = []
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('v0.1.37 Finding #1: shared_soul.set & shared_defaults.set governance staging + CAS + matrix', () => {
  it('governance matrix reports shared_soul.set and shared_defaults.set as direct for Chief in Mode A & B, staged_approval in Mode C', () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const lead = makeBot('lead', 'EngLead', { role: 'lead', managerBotId: 'chief' })

    for (const policy of ['balanced', 'autonomous'] as const) {
      const chiefM = buildPelagoGovernanceMatrix(chief, policy)
      expect(chiefM.entries.find((e) => e.action === 'shared_soul.set')).toMatchObject({
        effect: 'direct',
        scope: 'global'
      })
      expect(chiefM.entries.find((e) => e.action === 'shared_defaults.set')).toMatchObject({
        effect: 'direct',
        scope: 'global'
      })
    }

    const chiefStrict = buildPelagoGovernanceMatrix(chief, 'approval')
    expect(chiefStrict.entries.find((e) => e.action === 'shared_soul.set')).toMatchObject({
      effect: 'staged_approval',
      scope: 'global'
    })
    expect(chiefStrict.entries.find((e) => e.action === 'shared_defaults.set')).toMatchObject({
      effect: 'staged_approval',
      scope: 'global'
    })

    const ownerM = buildPelagoGovernanceMatrix(null, 'balanced')
    expect(ownerM.entries.find((e) => e.action === 'shared_soul.set')?.effect).toBe('direct')
    expect(ownerM.entries.find((e) => e.action === 'shared_defaults.set')?.effect).toBe('direct')

    const leadM = buildPelagoGovernanceMatrix(lead, 'balanced')
    expect(leadM.entries.find((e) => e.action === 'shared_soul.set')?.effect).toBe('denied')
    expect(leadM.entries.find((e) => e.action === 'shared_defaults.set')?.effect).toBe('denied')
  })

  it('Mode A unattended/scheduled stages shared_soul.set & shared_defaults.set with Before->After diff, enforces CAS on approval, and rolls back cleanly', async () => {
    const { store, runtime, setScheduled, makeChiefCtx } = createHarness()
    await writeZtcSharedDefaults({ governancePolicy: 'balanced', chiefGroupTriage: true })
    await writeZtcSharedSoul('# Global Soul\nInitial shared rule.\n')
    setScheduled(true)

    const saveSoul = findMethod(ZTC_BOTS_SHARED_METHODS, 'bots.shared.saveSoul')
    const saveDefaults = findMethod(ZTC_BOTS_SHARED_METHODS, 'bots.shared.saveDefaults')

    // 1. Mode A shared_soul.set stages proposal with full diff metadata without mutating live SOUL.md
    const stagedSoul = (await saveSoul.handler(
      { text: '# Global Soul\nUpdated shared rule.\n', reason: 'Tighten standard' } as never,
      makeChiefCtx()
    )) as {
      pendingApproval: boolean
      staged: boolean
      diffSummary: string
      baseSha256: string
      proposal: { proposalId: string; payloadJson: string }
    }
    expect(stagedSoul.pendingApproval).toBe(true)
    expect(stagedSoul.staged).toBe(true)
    expect(stagedSoul.diffSummary).toContain('_shared/SOUL.md')
    expect(stagedSoul.baseSha256).toMatch(/^[a-f0-9]{64}$/)
    expect((await readZtcSharedSnapshot()).soul).toContain('Initial shared rule.')

    const soulPayload = JSON.parse(stagedSoul.proposal.payloadJson) as Record<string, unknown>
    expect(soulPayload).toMatchObject({
      kind: 'subordinate_staged_write',
      artifactKind: 'soul',
      targetLabel: '_shared/SOUL.md',
      beforeContent: '# Global Soul\nInitial shared rule.\n',
      afterContent: '# Global Soul\nUpdated shared rule.\n'
    })

    // 2. Concurrent edit causes CAS rejection when approving stale proposal
    await writeZtcSharedSoul('# Global Soul\nOwner edited meanwhile.\n')
    await expect(
      decideAndApplyPelagoProposal(runtime as never, {
        proposalId: stagedSoul.proposal.proposalId,
        decision: 'approved'
      })
    ).rejects.toThrow(/CAS conflict/i)
    expect((await readZtcSharedSnapshot()).soul).toContain('Owner edited meanwhile.')

    // 3. Re-stage against current live content -> approve -> activates & writes audit -> rollback restores
    const freshSoul = (await saveSoul.handler(
      { text: '# Global Soul\nFreshly staged rule.\n', reason: 'Rebased' } as never,
      makeChiefCtx()
    )) as { proposal: { proposalId: string } }
    const soulApproved = await decideAndApplyPelagoProposal(runtime as never, {
      proposalId: freshSoul.proposal.proposalId,
      decision: 'approved'
    })
    expect(soulApproved.ok).toBe(true)
    expect((await readZtcSharedSnapshot()).soul).toBe('# Global Soul\nFreshly staged rule.\n')
    if (soulApproved.ok) {
      expect(JSON.parse(soulApproved.audit!.beforeJson!)).toMatchObject({
        text: '# Global Soul\nOwner edited meanwhile.\n'
      })
      expect(JSON.parse(soulApproved.audit!.afterJson!)).toMatchObject({
        text: '# Global Soul\nFreshly staged rule.\n'
      })
      await rollbackPelagoAuditRecord(runtime as never, soulApproved.audit!)
      expect((await readZtcSharedSnapshot()).soul).toBe('# Global Soul\nOwner edited meanwhile.\n')
    }

    // 4. Mode A shared_defaults.set stages proposal with diff preview, rejects stale CAS, activates & rolls back
    const stagedDefaults = (await saveDefaults.handler(
      { defaults: { chiefGroupTriage: false, defaultDelegationTimeoutMinutes: 45 } } as never,
      makeChiefCtx()
    )) as {
      pendingApproval: boolean
      staged: boolean
      diffSummary: string
      baseSha256: string
      proposal: { proposalId: string; payloadJson: string }
    }
    expect(stagedDefaults.pendingApproval).toBe(true)
    expect(stagedDefaults.staged).toBe(true)
    expect(stagedDefaults.diffSummary).toContain('_shared/defaults.json')
    expect((await readZtcSharedDefaults()).chiefGroupTriage).toBe(true)
    const defPayload = JSON.parse(stagedDefaults.proposal.payloadJson) as Record<string, unknown>
    expect(defPayload).toMatchObject({
      kind: 'subordinate_staged_write',
      targetLabel: '_shared/defaults.json'
    })
    expect(String(defPayload.beforeContent)).toContain('"chiefGroupTriage": true')
    expect(String(defPayload.afterContent)).toContain('"chiefGroupTriage": false')

    // Stale CAS check on shared_defaults.set
    await writeZtcSharedDefaults({ governancePolicy: 'balanced', injectTeamRoster: false })
    await expect(
      decideAndApplyPelagoProposal(runtime as never, {
        proposalId: stagedDefaults.proposal.proposalId,
        decision: 'approved'
      })
    ).rejects.toThrow(/CAS conflict/i)

    // Fresh shared_defaults.set -> approve -> verify -> rollback
    const freshDefaults = (await saveDefaults.handler(
      { defaults: { chiefGroupTriage: false } } as never,
      makeChiefCtx()
    )) as { proposal: { proposalId: string } }
    const defApproved = await decideAndApplyPelagoProposal(runtime as never, {
      proposalId: freshDefaults.proposal.proposalId,
      decision: 'approved'
    })
    expect(defApproved.ok).toBe(true)
    expect((await readZtcSharedDefaults()).chiefGroupTriage).toBe(false)
    if (defApproved.ok) {
      expect(JSON.parse(defApproved.audit!.beforeJson!).defaults.chiefGroupTriage).toBe(true)
      expect(JSON.parse(defApproved.audit!.afterJson!).defaults.chiefGroupTriage).toBe(false)
      await rollbackPelagoAuditRecord(runtime as never, defApproved.audit!)
      expect((await readZtcSharedDefaults()).chiefGroupTriage).toBe(true)
    }

    store.dispose()
  })

  it('Mode B (autonomous) applies shared_soul.set & shared_defaults.set directly with audit snapshots and rollback', async () => {
    const { store, runtime, makeChiefCtx } = createHarness()
    await writeZtcSharedDefaults({ governancePolicy: 'autonomous', chiefGroupTriage: true })
    await writeZtcSharedSoul('# Auto Soul\nBefore.\n')

    const saveSoul = findMethod(ZTC_BOTS_SHARED_METHODS, 'bots.shared.saveSoul')
    const saveDefaults = findMethod(ZTC_BOTS_SHARED_METHODS, 'bots.shared.saveDefaults')

    const soulRes = (await saveSoul.handler(
      { text: '# Auto Soul\nDirect Mode B.\n' } as never,
      makeChiefCtx()
    )) as { ok?: boolean; pendingApproval?: boolean }
    expect(soulRes.ok).toBe(true)
    expect(soulRes.pendingApproval).toBeUndefined()
    expect((await readZtcSharedSnapshot()).soul).toBe('# Auto Soul\nDirect Mode B.\n')

    const defRes = (await saveDefaults.handler(
      { defaults: { chiefGroupTriage: false } } as never,
      makeChiefCtx()
    )) as { defaults: { chiefGroupTriage: boolean }; pendingApproval?: boolean }
    expect(defRes.pendingApproval).toBeUndefined()
    expect(defRes.defaults.chiefGroupTriage).toBe(false)

    const audits = store.listAudits(10)
    const soulAudit = audits.find((a) => a.action === 'shared_soul.set')!
    const defAudit = audits.find((a) => a.action === 'shared_defaults.set')!
    expect(JSON.parse(soulAudit.beforeJson!).text).toBe('# Auto Soul\nBefore.\n')
    expect(JSON.parse(soulAudit.afterJson!).text).toBe('# Auto Soul\nDirect Mode B.\n')
    expect(JSON.parse(defAudit.beforeJson!).defaults.chiefGroupTriage).toBe(true)
    expect(JSON.parse(defAudit.afterJson!).defaults.chiefGroupTriage).toBe(false)

    await rollbackPelagoAuditRecord(runtime as never, soulAudit)
    await rollbackPelagoAuditRecord(runtime as never, defAudit)
    expect((await readZtcSharedSnapshot()).soul).toBe('# Auto Soul\nBefore.\n')
    expect((await readZtcSharedDefaults()).chiefGroupTriage).toBe(true)
    store.dispose()
  })
})

describe('v0.1.37 Finding #2: complete beforeJson/afterJson snapshots, rollback & bots.org.state audit visibility', () => {
  it('records non-empty secret-scrubbed beforeJson/afterJson and supports full rollback across all org & department mutations (direct + approved proposals)', async () => {
    const { store, botsMap, runtime, makeChiefCtx, makeOwnerCtx } = createHarness()
    await writeZtcSharedDefaults({ governancePolicy: 'balanced' })
    const syntheticKey = ['sk', 'proj', 'syntheticAuditSecret9876543210'].join('-')

    const orgAssign = findMethod(PELAGO_ORG_METHODS, 'bots.org.assign')
    const deptUpsert = findMethod(PELAGO_DEPARTMENT_METHODS, 'bots.org.departments.upsert')
    const deptAssign = findMethod(PELAGO_DEPARTMENT_METHODS, 'bots.org.departments.assign')
    const deptMemSave = findMethod(PELAGO_DEPARTMENT_METHODS, 'bots.org.departments.memory.save')
    const groupMetaSet = findMethod(PELAGO_DEPARTMENT_METHODS, 'bots.org.groupMeta.set')
    const deptDelete = findMethod(PELAGO_DEPARTMENT_METHODS, 'bots.org.departments.delete')

    // 1. department.upsert (create) -> verify snapshots -> rollback removes department
    const created = (await deptUpsert.handler(
      { name: 'Engineering', headBotId: 'lead', charter: `Ships code ${syntheticKey}` } as never,
      makeChiefCtx()
    )) as { department: { deptId: string } }
    const deptId = created.department.deptId
    const upsertAudit = store.listAudits(1)[0]!
    expect(upsertAudit.action).toBe('department.upsert')
    expect(upsertAudit.beforeJson).not.toBeNull()
    expect(upsertAudit.afterJson).not.toBeNull()
    expect(upsertAudit.afterJson!).not.toContain(syntheticKey)
    expect(JSON.parse(upsertAudit.afterJson!).department.name).toBe('Engineering')

    // 2. department.assign -> verify snapshots include botSnapshots before & after -> rollback restores bot org
    await deptAssign.handler({ deptId, botIds: ['fe'] } as never, makeChiefCtx())
    const assignDeptAudit = store.listAudits(1)[0]!
    expect(assignDeptAudit.action).toBe('department.assign')
    expect(JSON.parse(assignDeptAudit.beforeJson!).botSnapshots[0]).toMatchObject({ botId: 'fe' })
    expect(JSON.parse(assignDeptAudit.afterJson!).botSnapshots[0].org.departmentId).toBe(deptId)
    expect(botsMap.get('fe')?.org?.departmentId).toBe(deptId)
    await rollbackPelagoAuditRecord(runtime as never, assignDeptAudit)
    expect(botsMap.get('fe')?.org?.departmentId).toBeUndefined()

    // 3. bot.org.assign -> verify snapshots -> rollback restores title & manager
    await orgAssign.handler(
      { botId: 'qa', title: 'Staff QA', managerBotId: 'lead' } as never,
      makeChiefCtx()
    )
    const orgAssignAudit = store.listAudits(1)[0]!
    expect(orgAssignAudit.action).toBe('bot.org.assign')
    expect(JSON.parse(orgAssignAudit.beforeJson!).org).toMatchObject({
      role: 'member',
      managerBotId: 'chief'
    })
    expect(JSON.parse(orgAssignAudit.afterJson!).org).toMatchObject({
      title: 'Staff QA',
      managerBotId: 'lead'
    })
    await rollbackPelagoAuditRecord(runtime as never, orgAssignAudit)
    expect(botsMap.get('qa')?.org?.managerBotId).toBe('chief')
    expect(botsMap.get('qa')?.org?.title).toBeUndefined()

    // 4. department.memory.set -> verify snapshots -> rollback restores memory
    await writePelagoDepartmentMemory(deptId, '- Initial dept fact\n')
    await deptMemSave.handler(
      { deptId, text: '- Updated dept fact\n' } as never,
      makeChiefCtx()
    )
    const memAudit = store.listAudits(1)[0]!
    expect(memAudit.action).toBe('department.memory.set')
    expect(JSON.parse(memAudit.beforeJson!)).toEqual({ deptId, text: '- Initial dept fact\n' })
    expect(JSON.parse(memAudit.afterJson!)).toEqual({ deptId, text: '- Updated dept fact\n' })
    await rollbackPelagoAuditRecord(runtime as never, memAudit)
    expect(await readPelagoDepartmentMemory(deptId)).toBe('- Initial dept fact\n')

    // 5. group_meta.set -> verify snapshots -> rollback deletes newly added group meta
    await groupMetaSet.handler(
      { groupId: 'grp-1', kind: 'squad', purpose: 'Coordinate deploys' } as never,
      makeChiefCtx()
    )
    const gmAudit = store.listAudits(1)[0]!
    expect(gmAudit.action).toBe('group_meta.set')
    expect(JSON.parse(gmAudit.beforeJson!)).toEqual({ groupMeta: null })
    expect(JSON.parse(gmAudit.afterJson!).groupMeta.purpose).toBe('Coordinate deploys')
    await rollbackPelagoAuditRecord(runtime as never, gmAudit)
    expect(store.getGroupMeta('grp-1')).toBeNull()

    // 6. department.delete -> verify snapshots -> rollback restores department + memory
    await deptDelete.handler({ deptId } as never, makeChiefCtx())
    const delAudit = store.listAudits(1)[0]!
    expect(delAudit.action).toBe('department.delete')
    expect(JSON.parse(delAudit.beforeJson!).department.name).toBe('Engineering')
    expect(JSON.parse(delAudit.afterJson!).deleted).toBe(true)
    expect(store.getDepartment(deptId)).toBeNull()
    await rollbackPelagoAuditRecord(runtime as never, delAudit)
    expect(store.getDepartment(deptId)?.name).toBe('Engineering')
    expect(await readPelagoDepartmentMemory(deptId)).toBe('- Initial dept fact\n')

    // 7. Approved-proposal path in Mode C (approval) records real beforeJson/afterJson for org & department actions
    await writeZtcSharedDefaults({ governancePolicy: 'approval' })
    const queuedOrg = (await orgAssign.handler(
      { botId: 'qa', title: 'QA Lead Candidate' } as never,
      makeChiefCtx()
    )) as { pendingApproval: boolean; proposal: { proposalId: string } }
    expect(queuedOrg.pendingApproval).toBe(true)
    const approvedOrg = await decideAndApplyPelagoProposal(runtime as never, {
      proposalId: queuedOrg.proposal.proposalId,
      decision: 'approved'
    })
    expect(approvedOrg.ok).toBe(true)
    if (approvedOrg.ok) {
      expect(JSON.parse(approvedOrg.audit!.beforeJson!).org.managerBotId).toBe('chief')
      expect(JSON.parse(approvedOrg.audit!.afterJson!).org.title).toBe('QA Lead Candidate')
      await rollbackPelagoAuditRecord(runtime as never, approvedOrg.audit!)
      expect(botsMap.get('qa')?.org?.title).toBeUndefined()
    }

    const queuedDept = (await deptUpsert.handler(
      { deptId, name: 'Platform Engineering' } as never,
      makeChiefCtx()
    )) as { pendingApproval: boolean; proposal: { proposalId: string } }
    expect(queuedDept.pendingApproval).toBe(true)
    const approvedDept = await decideAndApplyPelagoProposal(runtime as never, {
      proposalId: queuedDept.proposal.proposalId,
      decision: 'approved'
    })
    expect(approvedDept.ok).toBe(true)
    if (approvedDept.ok) {
      expect(JSON.parse(approvedDept.audit!.beforeJson!).department.name).toBe('Engineering')
      expect(JSON.parse(approvedDept.audit!.afterJson!).department.name).toBe('Platform Engineering')
      await rollbackPelagoAuditRecord(runtime as never, approvedDept.audit!)
      expect(store.getDepartment(deptId)?.name).toBe('Engineering')
    }

    // 8. Owner direct shared_soul.set & shared_defaults.set also record real audit snapshots
    await writeZtcSharedSoul('# Owner Soul\nBefore.\n')
    const saveSoul = findMethod(ZTC_BOTS_SHARED_METHODS, 'bots.shared.saveSoul')
    const saveDefaults = findMethod(ZTC_BOTS_SHARED_METHODS, 'bots.shared.saveDefaults')
    await saveSoul.handler({ text: '# Owner Soul\nAfter.\n' } as never, makeOwnerCtx())
    await saveDefaults.handler({ defaults: { chiefGroupTriage: false } } as never, makeOwnerCtx())
    const ownerAudits = store.listAudits(2)
    expect(ownerAudits.map((a) => a.action)).toEqual(['shared_defaults.set', 'shared_soul.set'])
    expect(JSON.parse(ownerAudits[0]!.beforeJson!).defaults.chiefGroupTriage).toBe(true)
    expect(JSON.parse(ownerAudits[0]!.afterJson!).defaults.chiefGroupTriage).toBe(false)
    expect(JSON.parse(ownerAudits[1]!.beforeJson!).text).toBe('# Owner Soul\nBefore.\n')
    expect(JSON.parse(ownerAudits[1]!.afterJson!).text).toBe('# Owner Soul\nAfter.\n')

    store.dispose()
  })

  it('bots.org.state exposes scrubbed org/dept/shared audit snapshots to Chief while keeping private/exec snapshots and plugin callers redacted', async () => {
    const { store, makeChiefCtx, makeOwnerCtx, makePluginCtx } = createHarness()
    const syntheticSecret = ['sk', 'proj', 'leakCheckAudit999888777666'].join('-')

    store.appendAudit({
      actorKind: 'bot',
      actorBotId: 'chief',
      actorBotName: 'Chief',
      action: 'department.upsert',
      targetId: 'dept-1',
      summary: 'Created Engineering',
      beforeJson: JSON.stringify({ department: null, botSnapshots: [] }),
      afterJson: JSON.stringify({
        department: { deptId: 'dept-1', name: 'Engineering', charter: `Key ${syntheticSecret}` }
      })
    })
    store.appendAudit({
      actorKind: 'bot',
      actorBotId: 'chief',
      actorBotName: 'Chief',
      action: 'department.delete',
      targetId: 'dept-2',
      summary: 'Deleted SecretDept',
      beforeJson: JSON.stringify({
        department: { deptId: 'dept-2', name: 'SecretDept' },
        childIds: [],
        botSnapshots: [],
        departmentMemory: 'Confidential dept memory line',
        vaultAclSnapshots: [{ entryId: 'vault-secret-1', visibility: 'departments' }]
      }),
      afterJson: JSON.stringify({ deleted: true, promotedChildIds: [] })
    })
    store.appendAudit({
      actorKind: 'bot',
      actorBotId: 'chief',
      actorBotName: 'Chief',
      action: 'bot.configure',
      targetId: 'fe',
      summary: 'Configured Frontend',
      beforeJson: JSON.stringify({ soulText: 'Private subordinate soul' }),
      afterJson: JSON.stringify({ soulText: 'Updated subordinate soul' })
    })
    store.appendAudit({
      actorKind: 'bot',
      actorBotId: 'chief',
      actorBotName: 'Chief',
      action: 'department.memory.set',
      targetId: 'dept-1',
      summary: 'Updated dept memory',
      beforeJson: JSON.stringify({ deptId: 'dept-1', text: 'Private dept memo' }),
      afterJson: JSON.stringify({ deptId: 'dept-1', text: 'New private dept memo' })
    })

    const orgState = findMethod(PELAGO_ORG_METHODS, 'bots.org.state')

    // Chief (bot-cli caller) sees scrubbed org/dept snapshots, with departmentMemory & vaultAclSnapshots stripped on delete,
    // and NULL for bot.configure & the memory of a department that no longer exists.
    const chiefRes = (await orgState.handler({} as never, makeChiefCtx())) as {
      recentAudits: PelagoGovernanceAuditRecord[]
    }
    const chiefUpsert = chiefRes.recentAudits.find((a) => a.action === 'department.upsert')!
    expect(chiefUpsert.beforeJson).not.toBeNull()
    expect(chiefUpsert.afterJson).not.toBeNull()
    expect(chiefUpsert.afterJson!).not.toContain(syntheticSecret)
    expect(JSON.parse(chiefUpsert.afterJson!).department.name).toBe('Engineering')

    const chiefDel = chiefRes.recentAudits.find((a) => a.action === 'department.delete')!
    const chiefDelBefore = JSON.parse(chiefDel.beforeJson!) as Record<string, unknown>
    expect(chiefDelBefore.department).toMatchObject({ deptId: 'dept-2', name: 'SecretDept' })
    expect(chiefDelBefore.departmentMemory).toBeUndefined()
    expect(chiefDelBefore.vaultAclSnapshots).toBeUndefined()

    expect(chiefRes.recentAudits.find((a) => a.action === 'bot.configure')?.beforeJson).toBeNull()
    expect(chiefRes.recentAudits.find((a) => a.action === 'bot.configure')?.afterJson).toBeNull()
    expect(
      chiefRes.recentAudits.find((a) => a.action === 'department.memory.set')?.beforeJson
    ).toBeNull()

    // Plugin caller receives null snapshots on EVERY audit entry
    const pluginRes = (await orgState.handler({} as never, makePluginCtx())) as {
      recentAudits: PelagoGovernanceAuditRecord[]
    }
    expect(pluginRes.recentAudits.every((a) => a.beforeJson === null && a.afterJson === null)).toBe(
      true
    )

    // Desktop owner receives full snapshots across all entries
    const ownerRes = (await orgState.handler({} as never, makeOwnerCtx())) as {
      recentAudits: PelagoGovernanceAuditRecord[]
    }
    expect(ownerRes.recentAudits.every((a) => a.beforeJson !== null && a.afterJson !== null)).toBe(
      true
    )
    expect(
      JSON.parse(ownerRes.recentAudits.find((a) => a.action === 'department.delete')!.beforeJson!)
        .departmentMemory
    ).toBe('Confidential dept memory line')

    store.dispose()
  })

  it('applyApprovedBotOrgAssignProposal scrubs secrets in beforeJson/afterJson and records demoted prevChief in afterJson', async () => {
    const { store, botsMap, runtime } = createHarness()
    const syntheticKey = ['sk', 'proj', 'proposalOrgAssignSecret12345678'].join('-')
    botsMap.set(
      'lead',
      makeBot('lead', 'EngLead', {
        role: 'lead',
        managerBotId: 'chief',
        title: `Old title ${syntheticKey}`
      })
    )
    const proposal = store.createProposal({
      actorBotId: 'chief',
      actorBotName: 'Chief',
      action: 'bot.org.assign',
      targetId: 'lead',
      summary: 'Promote EngLead to chief',
      reason: 'Succession',
      payloadJson: JSON.stringify({
        botId: 'lead',
        org: { role: 'chief', managerBotId: null, title: `Chief ${syntheticKey}` },
        demoteExistingChief: true
      })
    })
    const approved = await decideAndApplyPelagoProposal(runtime as never, {
      proposalId: proposal.proposalId,
      decision: 'approved'
    })
    expect(approved.ok).toBe(true)
    if (approved.ok) {
      const beforeRaw = approved.audit!.beforeJson!
      const afterRaw = approved.audit!.afterJson!
      expect(beforeRaw).not.toContain(syntheticKey)
      expect(afterRaw).not.toContain(syntheticKey)
      const beforeParsed = JSON.parse(beforeRaw) as {
        org: { role: string }
        prevChief?: { botId: string; org: { role: string } }
      }
      const afterParsed = JSON.parse(afterRaw) as {
        org: { role: string }
        prevChief?: { botId: string; org: { role: string; managerBotId: string | null } }
      }
      expect(beforeParsed.org.role).toBe('lead')
      expect(beforeParsed.prevChief).toMatchObject({ botId: 'chief', org: { role: 'chief' } })
      expect(afterParsed.org.role).toBe('chief')
      expect(afterParsed.prevChief).toMatchObject({
        botId: 'chief',
        org: { role: 'lead', managerBotId: 'lead' }
      })
    }
    store.dispose()
  })
})
