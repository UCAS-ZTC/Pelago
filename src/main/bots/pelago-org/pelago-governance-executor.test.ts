import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  PelagoGovernanceAuditRecord,
  PelagoGovernanceProposalRecord
} from '../../../shared/ztc-bots/pelago-governance-contract'
import type * as BotHomeModule from '../bot-home'

const cleanupMocks = vi.hoisted(() => ({
  composioWillDelete: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  composioForget: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  forgetDeletedBotTools: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  pruneDeletedBotAcl: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  releaseDeletedBotLinks: vi.fn<(...args: unknown[]) => void>(),
  dropUnreadBotRequests: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  googleSetupForget: vi.fn<(...args: unknown[]) => void>(),
  applyDepartmentMemberAssign: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({})),
  botsRootOverride: null as string | null
}))

vi.mock('../../runtime/rpc/methods/bots-composio', () => ({
  composioBotsOf: () => ({
    willDelete: cleanupMocks.composioWillDelete,
    forget: cleanupMocks.composioForget
  })
}))
vi.mock('../../runtime/rpc/methods/bots-tools', () => ({
  forgetDeletedBotTools: (...args: unknown[]) => cleanupMocks.forgetDeletedBotTools(...args)
}))
vi.mock('../pelago-vault/pelago-credential-vault-store', () => ({
  collectAllPelagoCredentialVaultSecrets: async () => [],
  getHostPelagoCredentialVaultStore: () => ({
    pruneDeletedBotAcl: cleanupMocks.pruneDeletedBotAcl
  })
}))
vi.mock('../../runtime/rpc/methods/bots-home-release', () => ({
  releaseDeletedBotLinks: (...args: unknown[]) => cleanupMocks.releaseDeletedBotLinks(...args)
}))
vi.mock('../../runtime/rpc/methods/orchestration/messaging/bot-request-outcome', () => ({
  dropUnreadBotRequests: (...args: unknown[]) => cleanupMocks.dropUnreadBotRequests(...args)
}))
vi.mock('../../google/google-setup-runs', () => ({
  googleSetupRuns: () => ({ forget: cleanupMocks.googleSetupForget })
}))
vi.mock('./pelago-department-mutations', () => ({
  applyDepartmentDelete: vi.fn(),
  applyDepartmentMemberAssign: (...args: unknown[]) =>
    cleanupMocks.applyDepartmentMemberAssign(...args),
  applyDepartmentUpsert: vi.fn()
}))
vi.mock('../bot-home', async () => {
  const actual = await vi.importActual<typeof BotHomeModule>('../bot-home')
  return {
    ...actual,
    botsRootFolder: () => cleanupMocks.botsRootOverride ?? actual.botsRootFolder()
  }
})

import {
  applyApprovedPelagoProposal,
  rollbackPelagoAuditRecord
} from './pelago-governance-executor'
import {
  readZtcSharedDefaults,
  writeZtcSharedDefaults
} from '../ztc-shared/ztc-shared-defaults-and-skills'
import { localBotHomeFilesystem } from '../bot-home'
import { PelagoOrgStore } from './pelago-org-store'

const tempDirs: string[] = []

afterEach(() => {
  cleanupMocks.botsRootOverride = null
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

beforeEach(() => {
  vi.clearAllMocks()
})

describe('pelago-governance-executor bot.create validation, audit & full security rollback', () => {
  it('validates bot.create payload via Zod, records beforeJson, and runs full security teardown on rollback', async () => {
    const store = PelagoOrgStore.open(':memory:')
    const bots = new Map<string, { id: string; name: string; folderWorkspaceId: string }>()
    const deleteMock = vi.fn(async ({ botId }: { botId: string }) => {
      bots.delete(botId)
    })
    const onBotDeletedMock = vi.fn(async () => {})
    const runtime = {
      bots: {
        create: vi.fn(async (input: { name: string }) => {
          const created = {
            id: 'bot-created-1',
            name: input.name,
            folderWorkspaceId: 'fw-created-1'
          }
          bots.set(created.id, created)
          return created
        }),
        list: () => [...bots.values()],
        delete: deleteMock
      },
      pelagoOrg: {
        listDepartments: async () => [],
        recordAudit: vi.fn(async (input: Parameters<PelagoOrgStore['appendAudit']>[0]) =>
          store.appendAudit(input)
        ),
        markAuditRolledBack: vi.fn(async (auditId: string) => store.markAuditRolledBack(auditId)),
        onBotDeleted: onBotDeletedMock
      }
    }

    const proposal: PelagoGovernanceProposalRecord = {
      proposalId: 'P-create-1',
      actorBotId: 'chief-1',
      actorBotName: 'Chief',
      authorizedByBotId: null,
      delegationId: null,
      action: 'bot.create',
      targetId: 'new-bot',
      summary: 'Hire QA Engineer',
      reason: 'Need release testing',
      payloadJson: JSON.stringify({ name: 'QA Engineer', agent: 'pelago-direct' }),
      status: 'approved',
      decisionNote: null,
      createdAt: 100,
      decidedAt: 101
    }

    const audit = await applyApprovedPelagoProposal(runtime as never, proposal)
    expect(audit).not.toBeNull()
    expect(audit!.action).toBe('bot.create')
    expect(audit!.targetId).toBe('bot-created-1')
    expect(audit!.beforeJson).toBe(JSON.stringify({ existed: false }))
    expect(audit!.afterJson).toContain('bot-created-1')
    expect(bots.has('bot-created-1')).toBe(true)

    const rolled = await rollbackPelagoAuditRecord(runtime as never, audit!)
    expect(cleanupMocks.composioWillDelete).toHaveBeenCalledWith('bot-created-1')
    expect(cleanupMocks.forgetDeletedBotTools).toHaveBeenCalledWith(
      runtime,
      expect.objectContaining({ id: 'bot-created-1' })
    )
    expect(deleteMock).toHaveBeenCalledWith({ botId: 'bot-created-1' })
    expect(onBotDeletedMock).toHaveBeenCalledWith('bot-created-1', 'QA Engineer')
    expect(cleanupMocks.pruneDeletedBotAcl).toHaveBeenCalledWith('bot-created-1')
    expect(cleanupMocks.releaseDeletedBotLinks).toHaveBeenCalledWith(
      runtime,
      expect.objectContaining({ id: 'bot-created-1' })
    )
    expect(cleanupMocks.composioForget).toHaveBeenCalledWith('bot-created-1')
    expect(cleanupMocks.dropUnreadBotRequests).toHaveBeenCalledWith(
      runtime,
      'bot-created-1',
      'deleted'
    )
    expect(cleanupMocks.googleSetupForget).toHaveBeenCalledWith('bot-created-1')
    expect(bots.has('bot-created-1')).toBe(false)
    expect(rolled.rolledBackAt).not.toBeNull()
    store.dispose()
  })

  it('rolls back historical bot.create entries whose beforeJson is null when afterJson has verified botId', async () => {
    const store = PelagoOrgStore.open(':memory:')
    const bots = new Map<string, { id: string; name: string; folderWorkspaceId: string }>([
      ['bot-legacy-1', { id: 'bot-legacy-1', name: 'Legacy Bot', folderWorkspaceId: 'fw-legacy' }]
    ])
    const deleteMock = vi.fn(async ({ botId }: { botId: string }) => {
      bots.delete(botId)
    })
    const runtime = {
      bots: {
        list: () => [...bots.values()],
        delete: deleteMock
      },
      pelagoOrg: {
        markAuditRolledBack: vi.fn(async (auditId: string) => store.markAuditRolledBack(auditId)),
        onBotDeleted: vi.fn(async () => {})
      }
    }
    const legacyAudit: PelagoGovernanceAuditRecord = store.appendAudit({
      actorKind: 'bot',
      actorBotId: 'chief-1',
      actorBotName: 'Chief',
      action: 'bot.create',
      targetId: 'bot-legacy-1',
      summary: 'Created Legacy Bot',
      beforeJson: null,
      afterJson: JSON.stringify({ botId: 'bot-legacy-1', name: 'Legacy Bot' })
    })

    const rolled = await rollbackPelagoAuditRecord(runtime as never, legacyAudit)
    expect(deleteMock).toHaveBeenCalledWith({ botId: 'bot-legacy-1' })
    expect(rolled.rolledBackAt).not.toBeNull()
    store.dispose()
  })

  it('refuses bot.create rollback when afterJson lacks botId, before.existed is true, or targetId points to another live bot', async () => {
    const store = PelagoOrgStore.open(':memory:')
    const deleteMock = vi.fn()
    const runtime = {
      bots: {
        list: () => [
          { id: 'bot-innocent', name: 'Innocent', folderWorkspaceId: 'fw-1' },
          { id: 'bot-created', name: 'Created', folderWorkspaceId: 'fw-2' }
        ],
        delete: deleteMock
      },
      pelagoOrg: {
        markAuditRolledBack: vi.fn(async (auditId: string) => store.markAuditRolledBack(auditId)),
        onBotDeleted: vi.fn(async () => {})
      }
    }

    const missingAfter = store.appendAudit({
      actorKind: 'bot',
      action: 'bot.create',
      targetId: 'bot-innocent',
      summary: 'Bad audit',
      beforeJson: null,
      afterJson: null
    })
    await expect(rollbackPelagoAuditRecord(runtime as never, missingAfter)).rejects.toThrow(
      /missing created botId/i
    )

    const existedBefore = store.appendAudit({
      actorKind: 'bot',
      action: 'bot.create',
      targetId: 'bot-created',
      summary: 'Existed before',
      beforeJson: JSON.stringify({ existed: true }),
      afterJson: JSON.stringify({ botId: 'bot-created' })
    })
    await expect(rollbackPelagoAuditRecord(runtime as never, existedBefore)).rejects.toThrow(
      /existed before/i
    )

    const mismatchedTarget = store.appendAudit({
      actorKind: 'bot',
      action: 'bot.create',
      targetId: 'bot-innocent',
      summary: 'Mismatched target',
      beforeJson: JSON.stringify({ existed: false }),
      afterJson: JSON.stringify({ botId: 'bot-created' })
    })
    await expect(rollbackPelagoAuditRecord(runtime as never, mismatchedTarget)).rejects.toThrow(
      /different existing bot/i
    )

    expect(deleteMock).not.toHaveBeenCalled()
    store.dispose()
  })

  it('rejects malformed or disallowed bot.create proposal payloads via Zod before calling runtime.bots.create', async () => {
    const createMock = vi.fn()
    const runtime = {
      bots: { create: createMock, list: () => [] },
      pelagoOrg: { recordAudit: vi.fn() }
    }
    const baseProposal: PelagoGovernanceProposalRecord = {
      proposalId: 'P-bad',
      actorBotId: 'chief-1',
      actorBotName: 'Chief',
      authorizedByBotId: null,
      delegationId: null,
      action: 'bot.create',
      targetId: 'new-bot',
      summary: 'Bad payload',
      reason: null,
      payloadJson: JSON.stringify({ name: '', agent: 'not-a-real-agent' }),
      status: 'approved',
      decisionNote: null,
      createdAt: 1,
      decidedAt: 2
    }
    await expect(applyApprovedPelagoProposal(runtime as never, baseProposal)).rejects.toThrow(
      /Invalid bot\.create proposal payload/i
    )

    const shareProposal: PelagoGovernanceProposalRecord = {
      ...baseProposal,
      proposalId: 'P-share',
      payloadJson: JSON.stringify({
        name: 'Smuggled',
        fromShare: { reviewId: '11111111-1111-4111-8111-111111111111', toolIds: [] }
      })
    }
    await expect(applyApprovedPelagoProposal(runtime as never, shareProposal)).rejects.toThrow(
      /do not support share/i
    )
    expect(createMock).not.toHaveBeenCalled()
  })

  it('binds departmentId when executing an approved bot.create proposal', async () => {
    const store = PelagoOrgStore.open(':memory:')
    const runtime = {
      bots: {
        create: vi.fn(async (input: { name: string }) => ({
          id: 'bot-dept-1',
          name: input.name,
          folderWorkspaceId: 'fw-dept-1'
        })),
        list: () => []
      },
      pelagoOrg: {
        listDepartments: async () => [{ deptId: 'dept-qa', name: 'QA', modelPolicy: null }],
        recordAudit: vi.fn(async (input: Parameters<PelagoOrgStore['appendAudit']>[0]) =>
          store.appendAudit(input)
        )
      }
    }
    const proposal: PelagoGovernanceProposalRecord = {
      proposalId: 'P-create-dept',
      actorBotId: 'chief-1',
      actorBotName: 'Chief',
      authorizedByBotId: null,
      delegationId: null,
      action: 'bot.create',
      targetId: 'qa-bot',
      summary: 'Create QA Engineer in dept-qa',
      reason: 'Expand QA',
      payloadJson: JSON.stringify({
        name: 'QA Engineer',
        agent: 'pelago-direct',
        departmentId: 'dept-qa'
      }),
      status: 'approved',
      decisionNote: null,
      createdAt: 100,
      decidedAt: 101
    }

    const audit = await applyApprovedPelagoProposal(runtime as never, proposal)
    expect(cleanupMocks.applyDepartmentMemberAssign).toHaveBeenCalledWith(
      runtime,
      'dept-qa',
      ['bot-dept-1'],
      true
    )
    expect(JSON.parse(audit!.afterJson ?? '{}')).toMatchObject({
      botId: 'bot-dept-1',
      departmentId: 'dept-qa'
    })
    store.dispose()
  })

  it('merges nested orgTerminology fields safely when executing shared_defaults.set proposals', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-exec-defaults-'))
    tempDirs.push(dir)
    cleanupMocks.botsRootOverride = dir
    await writeZtcSharedDefaults(
      {
        orgTerminology: {
          preset: 'corporate',
          companyName: 'Acme Labs',
          chiefLabel: 'VP Engineering',
          leadLabel: 'Director'
        }
      },
      localBotHomeFilesystem,
      dir
    )

    const store = PelagoOrgStore.open(':memory:')
    const runtime = {
      bots: { list: () => [] },
      pelagoOrg: {
        listDepartments: async () => [{ deptId: 'dept-qa', name: 'QA', modelPolicy: null }],
        recordAudit: vi.fn(async (input: Parameters<PelagoOrgStore['appendAudit']>[0]) =>
          store.appendAudit(input)
        )
      }
    }
    const proposal: PelagoGovernanceProposalRecord = {
      proposalId: 'P-defaults-1',
      actorBotId: 'chief-1',
      actorBotName: 'Chief',
      authorizedByBotId: null,
      delegationId: null,
      action: 'shared_defaults.set',
      targetId: 'shared-defaults',
      summary: 'Update company name',
      reason: 'Rebrand',
      payloadJson: JSON.stringify({
        defaults: {
          orgTerminology: { companyName: 'Acme Robotics' }
        }
      }),
      status: 'approved',
      decisionNote: null,
      createdAt: 100,
      decidedAt: 101
    }

    await applyApprovedPelagoProposal(runtime as never, proposal)
    const after = await readZtcSharedDefaults(localBotHomeFilesystem, dir)
    expect(after.orgTerminology.companyName).toBe('Acme Robotics')
    expect(after.orgTerminology.chiefLabel).toBe('VP Engineering')
    expect(after.orgTerminology.leadLabel).toBe('Director')
    store.dispose()
  })

  it('rejects bot.create when department is missing or violates department model policy and compensates on assign failure (P1-26)', async () => {
    const store = PelagoOrgStore.open(':memory:')
    const createMock = vi.fn(async (input: { name: string }) => ({
      id: 'bot-orphan-1',
      name: input.name,
      folderWorkspaceId: 'fw-orphan-1'
    }))
    const deleteMock = vi.fn(async () => {})
    const runtime = {
      bots: {
        create: createMock,
        list: () => [],
        delete: deleteMock
      },
      pelagoOrg: {
        listDepartments: async () => [
          {
            deptId: 'dept-restricted',
            name: 'Restricted',
            parentDeptId: null,
            headBotId: null,
            modelPolicy: {
              routingMode: 'auto',
              allowedAgents: ['pelago-direct'],
              maxTier: 'economy'
            }
          }
        ],
        recordAudit: vi.fn(async (input: Parameters<PelagoOrgStore['appendAudit']>[0]) =>
          store.appendAudit(input)
        )
      }
    }

    const baseProposal: PelagoGovernanceProposalRecord = {
      proposalId: 'P-guard-1',
      actorBotId: 'chief-1',
      actorBotName: 'Chief',
      authorizedByBotId: null,
      delegationId: null,
      action: 'bot.create',
      targetId: 'hire',
      summary: 'Hire subordinate',
      reason: null,
      payloadJson: JSON.stringify({
        name: 'GhostDeptBot',
        agent: 'pelago-direct',
        departmentId: 'dept-nonexistent'
      }),
      status: 'approved',
      decisionNote: null,
      createdAt: 1,
      decidedAt: 2
    }

    // 1. Nonexistent department rejected BEFORE runtime.bots.create
    await expect(applyApprovedPelagoProposal(runtime as never, baseProposal)).rejects.toThrow(
      /Department not found/i
    )
    expect(createMock).not.toHaveBeenCalled()

    // 2. Disallowed agent under department modelPolicy rejected BEFORE runtime.bots.create
    await expect(
      applyApprovedPelagoProposal(runtime as never, {
        ...baseProposal,
        proposalId: 'P-guard-2',
        payloadJson: JSON.stringify({
          name: 'WrongProviderBot',
          agent: 'claude',
          departmentId: 'dept-restricted'
        })
      })
    ).rejects.toThrow(/not allowed by/i)
    expect(createMock).not.toHaveBeenCalled()

    // 3. Department assign failure triggers compensating runtime.bots.delete to prevent orphan bot
    cleanupMocks.applyDepartmentMemberAssign.mockRejectedValueOnce(new Error('org cycle'))
    await expect(
      applyApprovedPelagoProposal(runtime as never, {
        ...baseProposal,
        proposalId: 'P-guard-3',
        payloadJson: JSON.stringify({
          name: 'CompensatedBot',
          agent: 'pelago-direct',
          departmentId: 'dept-restricted'
        })
      })
    ).rejects.toThrow(/org cycle/i)
    expect(createMock).toHaveBeenCalledTimes(1)
    expect(deleteMock).toHaveBeenCalledWith({ botId: 'bot-orphan-1', deleteFolder: true })
    store.dispose()
  })

  it('normalizes inheritShared* flags to explicit booleans on bot.configure and restores them to true on rollback (P1-25a)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-exec-inherit-'))
    tempDirs.push(dir)
    cleanupMocks.botsRootOverride = dir
    const store = PelagoOrgStore.open(':memory:')
    let liveBot: Record<string, unknown> = {
      id: 'bot-1',
      name: 'Analyst',
      agent: 'pelago-direct',
      folder: 'analyst',
      folderWorkspaceId: 'fw-analyst',
      paused: false
      // inheritSharedSoul / inheritSharedMemory / inheritSharedSkills intentionally undefined (default true)
    }
    const updateMock = vi.fn(async (_id: string, patch: Record<string, unknown>) => {
      liveBot = { ...liveBot, ...patch }
      return liveBot
    })
    const runtime = {
      bots: {
        list: () => [liveBot],
        update: updateMock
      },
      pelagoOrg: {
        recordAudit: vi.fn(async (input: Parameters<PelagoOrgStore['appendAudit']>[0]) =>
          store.appendAudit(input)
        ),
        markAuditRolledBack: vi.fn(async (auditId: string) => store.markAuditRolledBack(auditId))
      }
    }
    const proposal: PelagoGovernanceProposalRecord = {
      proposalId: 'P-cfg-inherit',
      actorBotId: 'chief-1',
      actorBotName: 'Chief',
      authorizedByBotId: null,
      delegationId: null,
      action: 'bot.configure',
      targetId: 'bot-1',
      summary: 'Disable shared inheritance',
      reason: 'Isolate',
      payloadJson: JSON.stringify({
        botId: 'bot-1',
        inheritSharedSoul: false,
        inheritSharedMemory: false,
        inheritSharedSkills: false
      }),
      status: 'approved',
      decisionNote: null,
      createdAt: 1,
      decidedAt: 2
    }

    const audit = await applyApprovedPelagoProposal(runtime as never, proposal)
    expect(JSON.parse(audit!.beforeJson!)).toMatchObject({
      inheritSharedSoul: true,
      inheritSharedMemory: true,
      inheritSharedSkills: true
    })
    expect(liveBot.inheritSharedSoul).toBe(false)
    expect(liveBot.inheritSharedSkills).toBe(false)

    await rollbackPelagoAuditRecord(runtime as never, audit!)
    expect(liveBot.inheritSharedSoul).toBe(true)
    expect(liveBot.inheritSharedMemory).toBe(true)
    expect(liveBot.inheritSharedSkills).toBe(true)
    store.dispose()
  })
})
