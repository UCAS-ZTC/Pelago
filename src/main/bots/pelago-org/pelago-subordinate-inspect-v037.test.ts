// Regression tests for Pelago v0.1.37 Findings #5 (effective description), #6 (effective manager), #10b (CRLF diff), #10c (self-inspect).
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type * as BotHomeModule from '../bot-home'
import type * as ZtcSharedDefaultsAndSkillsModule from '../ztc-shared/ztc-shared-defaults-and-skills'
import type * as ZtcSharedDefaultsSchemaModule from '../../../shared/ztc-bots/ztc-shared-defaults-schema'

const testState = vi.hoisted(() => ({
  botsRootOverride: null as string | null,
  governancePolicy: 'balanced' as 'balanced' | 'autonomous' | 'approval',
  turnFor: 'owner' as 'owner' | 'other' | 'none'
}))

vi.mock('../bot-home', async () => {
  const actual = await vi.importActual<typeof BotHomeModule>('../bot-home')
  return {
    ...actual,
    botsRootFolder: () => testState.botsRootOverride ?? actual.botsRootFolder(),
    botHomeFolder: (bot: Pick<Bot, 'folder'>, botsRoot?: string) =>
      actual.botHomeFolder(bot, botsRoot ?? testState.botsRootOverride ?? actual.botsRootFolder())
  }
})
vi.mock('../pelago-vault/pelago-credential-vault-store', () => ({
  collectAllPelagoCredentialVaultSecrets: async () => []
}))
vi.mock('../ztc-shared/ztc-shared-defaults-and-skills', async () => {
  const actual = await vi.importActual<typeof ZtcSharedDefaultsAndSkillsModule>(
    '../ztc-shared/ztc-shared-defaults-and-skills'
  )
  const { DEFAULT_ZTC_SHARED_BOT_DEFAULTS } = await vi.importActual<
    typeof ZtcSharedDefaultsSchemaModule
  >('../../../shared/ztc-bots/ztc-shared-defaults-schema')
  return {
    ...actual,
    readZtcSharedDefaults: async () => ({
      ...DEFAULT_ZTC_SHARED_BOT_DEFAULTS,
      governancePolicy: testState.governancePolicy
    })
  }
})
vi.mock('../bot-turn-for', () => ({
  botTurnFor: vi.fn(async () => testState.turnFor)
}))

import { PELAGO_CONFIGURE_BOT_METHOD } from '../../runtime/rpc/methods/pelago-org-configure-method'
import { PELAGO_ORG_SUBORDINATE_METHODS } from '../../runtime/rpc/methods/pelago-org-subordinate-methods'
import { attachBotCliAuthToContext } from '../../runtime/rpc/server/bot-cli-auth-tokens'
import {
  inspectCollabSubordinate,
  writeCollabSubordinate
} from '../../pelago-direct/pelago-direct-collab-subordinate-ops'
import { rollbackPelagoAuditRecord } from './pelago-governance-executor'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'
import { decideAndApplyPelagoProposal } from './pelago-proposal-decision'
import {
  assertCanReadSubordinate,
  inspectSubordinateBot,
  resolveEffectiveBotDescription,
  sha256Utf8
} from './pelago-subordinate-read'
import { buildStagedWriteArtifactDiff } from './pelago-subordinate-staged-write'

const tempDirs: string[] = []

function makeBot(id: string, name: string, org: Bot['org'], extra?: Partial<Bot>): Bot {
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
    updatedAt: 1,
    ...extra
  }
}

function makeDept(
  partial: Partial<PelagoDepartmentRecord> & { deptId: string; name: string }
): PelagoDepartmentRecord {
  return {
    kind: 'department',
    kindLabel: null,
    parentDeptId: null,
    headBotId: null,
    linkedGroupId: null,
    autoSyncChannel: true,
    charter: null,
    accentToken: 'primary',
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
    ...partial
  }
}

function createHarness(departments: PelagoDepartmentRecord[] = []) {
  const root = mkdtempSync(join(tmpdir(), 'pelago-sub-v037-'))
  tempDirs.push(root)
  testState.botsRootOverride = root
  const store = PelagoOrgStore.open(':memory:')
  const remote = inProcessPelagoOrg(() => store)

  const botsMap = new Map<string, Bot>([
    ['chief', makeBot('chief', '幕僚长', { role: 'chief', managerBotId: null })],
    ['lead-eng', makeBot('lead-eng', 'EngLead', { role: 'lead', departmentId: 'dept-eng', managerBotId: null })],
    ['fe', makeBot('fe', 'Frontend', { role: 'member', departmentId: 'dept-eng', managerBotId: null })],
    ['x-ops', makeBot('x-ops', 'X运营专员', { role: 'member', departmentId: 'dept-infra', managerBotId: null })],
    ['free-member', makeBot('free-member', 'UnassignedIC', { role: 'member', managerBotId: null })],
    ['direct-ic', makeBot('direct-ic', 'DirectIC', { role: 'member', managerBotId: 'chief' })]
  ])

  for (const bot of botsMap.values()) {
    mkdirSync(join(root, bot.folder), { recursive: true })
    writeFileSync(
      join(root, bot.folder, 'SOUL.md'),
      `# ${bot.name}\n\nHandles core duties for ${bot.name}.\n`
    )
  }

  const runtime = {
    bots: {
      enabled: () => true,
      list: () => [...botsMap.values()],
      update: vi.fn(async (botId: string, patch: Record<string, unknown>) => {
        const cur = botsMap.get(botId)!
        const next = { ...cur, ...patch } as Bot
        if (patch.description === null || patch.description === '') {
          delete next.description
        }
        botsMap.set(botId, next)
        return next
      })
    },
    pelagoOrg: {
      listDepartments: async () => departments,
      findActiveDelegationForSession: async () => null,
      createProposal: async (input: Parameters<PelagoOrgStore['createProposal']>[0]) =>
        remote.createProposal(input),
      getProposal: async (id: string) => remote.getProposal(id),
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
      markAuditRolledBack: async (id: string) => remote.markAuditRolledBack(id),
      onBotUnavailable: vi.fn(async () => {})
    },
    lookAround: {
      botOfLook: () => null,
      botOfTidyUp: () => null
    },
    pelagoPipelines: {
      onBotUnavailable: vi.fn(),
      getBoundBotIdForSession: (sid: string) =>
        [...botsMap.values()].find((b) => b.chatSessionId === sid)?.id ?? null
    }
  }

  return { root, botsMap, runtime }
}

beforeEach(() => {
  testState.governancePolicy = 'balanced'
  testState.turnFor = 'owner'
})

afterEach(() => {
  vi.restoreAllMocks()
  testState.botsRootOverride = null
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Pelago v0.1.37 Inspect & Diff Fixes (#5, #6, #10b, #10c)', () => {
  it('(Finding #5) unifies SOUL-derived effective description across inspect, dry-run diff, CAS, approval, and rollback', async () => {
    const { root, botsMap, runtime } = createHarness()
    const chief = botsMap.get('chief')!
    const xOps = botsMap.get('x-ops')!
    const expectedDerived = 'Handles core duties for X运营专员.'

    expect(xOps.description).toBeUndefined()
    expect(resolveEffectiveBotDescription(xOps, `# X\n\n${expectedDerived}\n`)).toBe(expectedDerived)

    const inspected = await inspectSubordinateBot({
      targetBot: xOps,
      bots: runtime.bots.list(),
      departments: [],
      botsRoot: root
    })
    expect(inspected.profile.description).toBe(expectedDerived)
    expect(inspected.profile.storedDescription).toBeNull()
    expect(inspected.profile.descriptionSource).toBe('soul_derived')
    expect(inspected.profile.descriptionSha256).toBe(sha256Utf8(expectedDerived))

    // bots.org.configureBot dry-run uses SOUL-derived effective description as beforeContent & CAS base
    const chiefCtx = { runtime: runtime as never, caller: { kind: 'local-cli' } } as never
    attachBotCliAuthToContext(chiefCtx, { kind: 'session', sessionId: 'sess-chief' })
    const dryRes = (await PELAGO_CONFIGURE_BOT_METHOD.handler(
      {
        botId: xOps.id,
        description: 'Owns X content ops and growth metrics.',
        expectedBaseSha256: inspected.profile.descriptionSha256,
        dryRun: true
      },
      chiefCtx
    )) as {
      dryRun: boolean
      beforeContent: string
      afterContent: string
      existedBefore: boolean
      diffSummary: string
      diffPreview?: string
      baseSha256: string
    }

    expect(dryRes.dryRun).toBe(true)
    expect(dryRes.beforeContent).toBe(expectedDerived)
    expect(dryRes.afterContent).toBe('Owns X content ops and growth metrics.')
    expect(dryRes.existedBefore).toBe(true)
    expect(dryRes.baseSha256).toBe(inspected.profile.descriptionSha256)
    expect(dryRes.diffSummary).toBe('description: +1 / -1 lines')
    expect(dryRes.diffSummary).not.toContain('create')
    expect(dryRes.diffPreview).toContain(`-${expectedDerived}`)
    expect(dryRes.diffPreview).toContain('+Owns X content ops and growth metrics.')

    // Pelago Direct subordinate_write stages with identical effective description & CAS base
    const staged = (await writeCollabSubordinate(runtime as never, chief, 'sess-chief', {
      bot: 'x-ops',
      target: 'description',
      content: 'Owns X content ops and growth metrics.',
      expectedBaseSha256: inspected.profile.descriptionSha256
    })) as { pendingApproval: boolean; diffSummary: string; baseSha256: string; proposal: { proposalId: string } }

    expect(staged.pendingApproval).toBe(true)
    expect(staged.diffSummary).toBe('description: +1 / -1 lines')
    expect(staged.baseSha256).toBe(inspected.profile.descriptionSha256)

    // Approval passes CAS against live SOUL-derived effective description, updates stored description,
    // and 1-click rollback restores raw stored description (undefined/null).
    const approved = await decideAndApplyPelagoProposal(runtime as never, {
      proposalId: staged.proposal.proposalId,
      decision: 'approved'
    })
    expect(approved.ok).toBe(true)
    expect(botsMap.get('x-ops')?.description).toBe('Owns X content ops and growth metrics.')

    const afterInspect = await inspectSubordinateBot({
      targetBot: botsMap.get('x-ops')!,
      bots: runtime.bots.list(),
      departments: [],
      botsRoot: root
    })
    expect(afterInspect.profile.descriptionSource).toBe('stored')
    expect(afterInspect.profile.storedDescription).toBe('Owns X content ops and growth metrics.')

    if (approved.ok) {
      await rollbackPelagoAuditRecord(runtime as never, approved.audit!)
      expect(botsMap.get('x-ops')?.description).toBeUndefined()
    }

    // If SOUL.md changes after staging (altering effective description), approval-time CAS rejects!
    const staged2 = (await writeCollabSubordinate(runtime as never, chief, 'sess-chief', {
      bot: 'x-ops',
      target: 'description',
      content: 'Second description candidate.'
    })) as { proposal: { proposalId: string } }
    writeFileSync(
      join(root, 'x-ops', 'SOUL.md'),
      '# X运营专员\n\nConcurrent SOUL edit changed effective description.\n'
    )
    await expect(
      decideAndApplyPelagoProposal(runtime as never, {
        proposalId: staged2.proposal.proposalId,
        decision: 'approved'
      })
    ).rejects.toThrow(/CAS conflict/i)
  })

  it('(Finding #6) resolves effective manager (default_chief, department_head, explicit, owner) instead of null -> owner', async () => {
    const depts = [
      makeDept({ deptId: 'dept-eng', name: '工程部', headBotId: 'lead-eng' }),
      makeDept({ deptId: 'dept-infra', name: '基础效能部', headBotId: null })
    ]
    const { botsMap, runtime } = createHarness(depts)
    const inspectMethod = PELAGO_ORG_SUBORDINATE_METHODS.find(
      (m) => m.name === 'bots.org.subordinate.inspect'
    )!
    const ownerCtx = { runtime: runtime as never, caller: { kind: 'desktop' } } as never

    // 1. Unassigned member with managerBotId: null under a Chief -> default_chief (NOT owner!)
    const freeRes = await inspectMethod.handler({ botId: 'free-member' }, ownerCtx)
    expect(freeRes.profile.org.managerBotId).toBeNull()
    expect(freeRes.profile.org.effectiveManagerBotId).toBe('chief')
    expect(freeRes.profile.org.effectiveManagerName).toBe('幕僚长')
    expect(freeRes.profile.org.managerAssignment).toBe('default_chief')

    // 2. Member in vacant-head department with managerBotId: null -> default_chief + resolved department name
    const infraRes = await inspectMethod.handler({ botId: 'x-ops' }, ownerCtx)
    expect(infraRes.profile.org.department).toBe('基础效能部')
    expect(infraRes.profile.org.effectiveManagerBotId).toBe('chief')
    expect(infraRes.profile.org.effectiveManagerName).toBe('幕僚长')
    expect(infraRes.profile.org.managerAssignment).toBe('default_chief')

    // 3. Member in headed department with managerBotId: null -> department_head
    const feRes = await inspectMethod.handler({ botId: 'fe' }, ownerCtx)
    expect(feRes.profile.org.effectiveManagerBotId).toBe('lead-eng')
    expect(feRes.profile.org.effectiveManagerName).toBe('EngLead')
    expect(feRes.profile.org.managerAssignment).toBe('department_head')

    // 4. Explicit managerBotId -> explicit
    const directRes = await inspectMethod.handler({ botId: 'direct-ic' }, ownerCtx)
    expect(directRes.profile.org.effectiveManagerBotId).toBe('chief')
    expect(directRes.profile.org.effectiveManagerName).toBe('幕僚长')
    expect(directRes.profile.org.managerAssignment).toBe('explicit')

    // 5. Chief -> owner
    const chiefRes = await inspectMethod.handler({ botId: 'chief' }, ownerCtx)
    expect(chiefRes.profile.org.effectiveManagerBotId).toBeNull()
    expect(chiefRes.profile.org.effectiveManagerName).toBeNull()
    expect(chiefRes.profile.org.managerAssignment).toBe('owner')

    // 6. When NO Chief exists, unassigned member reports to owner
    botsMap.delete('chief')
    const noChiefRes = await inspectMethod.handler({ botId: 'free-member' }, ownerCtx)
    expect(noChiefRes.profile.org.effectiveManagerBotId).toBeNull()
    expect(noChiefRes.profile.org.effectiveManagerName).toBeNull()
    expect(noChiefRes.profile.org.managerAssignment).toBe('owner')
  })

  it('(Finding #10b) normalizes CRLF -> LF in diff preview without false +1/-1 while preserving exact raw CAS sha256', () => {
    const crlfBefore = '# Frontend\r\n\r\nOriginal line 1.\r\nOriginal line 2.\r\n'
    const lfAfter = '# Frontend\n\nOriginal line 1.\nOriginal line 2.\nAppended line 3.\n'
    const diff = buildStagedWriteArtifactDiff({
      artifactKind: 'soul',
      targetLabel: 'SOUL.md',
      beforeContent: crlfBefore,
      afterContent: lfAfter,
      existedBefore: true
    })
    expect(diff.baseSha256).toBe(sha256Utf8(crlfBefore))
    expect(diff.afterSha256).toBe(sha256Utf8(lfAfter))
    expect(diff.diffSummary).toBe('SOUL.md: +1 / -0 lines')
    expect(diff.diffPreview).toContain('+Appended line 3.')
    expect(diff.diffPreview).not.toContain('-Original line 2.')

    // appendSoul style mixed CRLF prefix + LF appended paragraph
    const mixedAfter = `${crlfBefore.trimEnd()}\n\nNew trailing rule.\n`
    const mixedDiff = buildStagedWriteArtifactDiff({
      artifactKind: 'soul',
      targetLabel: 'SOUL.md',
      beforeContent: crlfBefore,
      afterContent: mixedAfter,
      existedBefore: true
    })
    expect(mixedDiff.diffSummary).toBe('SOUL.md: +2 / -0 lines')
    expect(mixedDiff.diffPreview).not.toContain('-Original line 2.')

    // CRLF -> LF only change reports no textual changes
    const eolOnly = buildStagedWriteArtifactDiff({
      artifactKind: 'soul',
      targetLabel: 'SOUL.md',
      beforeContent: crlfBefore,
      afterContent: crlfBefore.replace(/\r\n/g, '\n'),
      existedBefore: true
    })
    expect(eolOnly.diffSummary).toBe('SOUL.md: no content changes (line endings only)')
  })

  it('(Finding #10c) allows read-only self-inspection for Chief/Lead/Member while blocking peers, superiors, and non-owner turns', async () => {
    const depts = [makeDept({ deptId: 'dept-eng', name: '工程部', headBotId: 'lead-eng' })]
    const { botsMap, runtime } = createHarness(depts)
    const bots = runtime.bots.list()
    const chief = botsMap.get('chief')!
    const leadEng = botsMap.get('lead-eng')!
    const fe = botsMap.get('fe')!
    const xOps = botsMap.get('x-ops')!

    // Chief, Lead, and Member can inspect themselves
    for (const bot of [chief, leadEng, fe]) {
      expect(() =>
        assertCanReadSubordinate({
          isOwnerCaller: false,
          callerBot: bot,
          targetBot: bot,
          bots,
          departments: depts,
          policy: 'balanced'
        })
      ).not.toThrow()
    }

    // Peers, superiors, and cross-branch subordinates remain strictly denied
    expect(() =>
      assertCanReadSubordinate({
        isOwnerCaller: false,
        callerBot: fe,
        targetBot: leadEng,
        bots,
        departments: depts,
        policy: 'balanced'
      })
    ).toThrow(/Access denied/i)
    expect(() =>
      assertCanReadSubordinate({
        isOwnerCaller: false,
        callerBot: fe,
        targetBot: xOps,
        bots,
        departments: depts,
        policy: 'balanced'
      })
    ).toThrow(/Access denied/i)
    expect(() =>
      assertCanReadSubordinate({
        isOwnerCaller: false,
        callerBot: leadEng,
        targetBot: xOps,
        bots,
        departments: depts,
        policy: 'balanced'
      })
    ).toThrow(/Access denied/i)

    // Direct collab self-inspection works for Member
    const directSelf = (await inspectCollabSubordinate(runtime as never, fe, {
      bot: 'Frontend'
    })) as Awaited<ReturnType<typeof inspectSubordinateBot>>
    expect(directSelf.profile.id).toBe('fe')
    expect(directSelf.profile.org.effectiveManagerBotId).toBe('lead-eng')
    expect(directSelf.profile.org.managerAssignment).toBe('department_head')

    // RPC bots.org.subordinate.inspect allows self on owner turn, still enforces Gate 1 on external turn
    const inspectMethod = PELAGO_ORG_SUBORDINATE_METHODS.find(
      (m) => m.name === 'bots.org.subordinate.inspect'
    )!
    const feOwnerCtx = { runtime: runtime as never, caller: { kind: 'local-cli' } } as never
    attachBotCliAuthToContext(feOwnerCtx, { kind: 'session', sessionId: 'sess-fe' })
    const rpcSelf = await inspectMethod.handler({ botId: 'fe' }, feOwnerCtx)
    expect(rpcSelf.profile.id).toBe('fe')

    testState.turnFor = 'other'
    const feExternalCtx = { runtime: runtime as never, caller: { kind: 'local-cli' } } as never
    attachBotCliAuthToContext(feExternalCtx, { kind: 'session', sessionId: 'sess-fe' })
    await expect(inspectMethod.handler({ botId: 'fe' }, feExternalCtx)).rejects.toThrow(
      /verified owner turn provenance/i
    )
  })
})
