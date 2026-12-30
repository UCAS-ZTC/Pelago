// Comprehensive tests for hierarchical subordinate inspect, staged write -> approve -> CAS -> rollback, roster description sync, governance matrix & dry-run.
import { existsSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { botMentionToken } from '../../../shared/bots/bot-mention-context'
import { soulSpecialty } from '../../../shared/bot-roster'
import { buildPelagoGovernanceMatrix } from '../../../shared/ztc-bots/pelago-governance-matrix'
import type * as BotHomeModule from '../bot-home'
import type * as ZtcSharedDefaultsAndSkillsModule from '../ztc-shared/ztc-shared-defaults-and-skills'
import type * as ZtcSharedDefaultsSchemaModule from '../../../shared/ztc-bots/ztc-shared-defaults-schema'

const testState = vi.hoisted(() => ({
  botsRootOverride: null as string | null,
  vaultSecrets: [] as string[],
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
  collectAllPelagoCredentialVaultSecrets: async () => testState.vaultSecrets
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
import { executeDirectSubordinateCollabTool } from '../../pelago-direct/pelago-direct-collab-executor-dev'
import {
  getCollabGovernanceMatrix,
  inspectCollabSubordinate,
  writeCollabSubordinate
} from '../../pelago-direct/pelago-direct-collab-subordinate-ops'
import { createBotSessionMentions } from '../bot-session-mentions'
import { localBotHomeFilesystem } from '../bot-home'
import { botToolRelay } from '../tool-relay/bot-tool-relay'
import { buildPelagoOrgRosterSection } from '../ztc-shared/pelago-org-preamble'
import { rollbackPelagoAuditRecord } from './pelago-governance-executor'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'
import { decideAndApplyPelagoProposal } from './pelago-proposal-decision'
import { assertCanReadSubordinate, inspectSubordinateBot } from './pelago-subordinate-read'

const tempDirs: string[] = []

function makeBot(
  id: string,
  name: string,
  org: Bot['org'],
  extra?: Partial<Bot>
): Bot {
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

function createHarness() {
  const root = mkdtempSync(join(tmpdir(), 'pelago-sub-rw-'))
  tempDirs.push(root)
  testState.botsRootOverride = root
  const store = PelagoOrgStore.open(':memory:')
  const remote = inProcessPelagoOrg(() => store)

  const botsMap = new Map<string, Bot>([
    ['chief', makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })],
    ['lead-eng', makeBot('lead-eng', 'EngLead', { role: 'lead', managerBotId: 'chief' })],
    ['lead-ops', makeBot('lead-ops', 'OpsLead', { role: 'lead', managerBotId: 'chief' })],
    ['fe', makeBot('fe', 'Frontend', { role: 'member', managerBotId: 'lead-eng' }, { description: 'Builds UI surfaces' })],
    ['fe-intern', makeBot('fe-intern', 'Intern', { role: 'member', managerBotId: 'fe' })],
    ['sre', makeBot('sre', 'SRE', { role: 'member', managerBotId: 'lead-ops' })]
  ])

  for (const bot of botsMap.values()) {
    mkdirSync(join(root, bot.folder, 'memory'), { recursive: true })
    mkdirSync(join(root, bot.folder, 'skills', 'code-review'), { recursive: true })
    writeFileSync(join(root, bot.folder, 'SOUL.md'), `# ${bot.name}\n\nOriginal soul for ${bot.name}.\n`)
    writeFileSync(join(root, bot.folder, 'MEMORY.md'), `# Memory\n\n- Original fact for ${bot.name}\n`)
    writeFileSync(
      join(root, bot.folder, 'memory', 'release-notes.md'),
      `# Release Notes\n\n- v1 shipped cleanly\n`
    )
    writeFileSync(
      join(root, bot.folder, 'skills', 'code-review', 'SKILL.md'),
      `---\nname: Code Review\ndescription: Checks diffs carefully\n---\n\nAlways verify tests.\n`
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
      listDepartments: async () => [],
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

  return { root, store, botsMap, runtime }
}

beforeEach(() => {
  testState.vaultSecrets = []
  testState.governancePolicy = 'balanced'
  testState.turnFor = 'owner'
})

afterEach(() => {
  vi.restoreAllMocks()
  testState.botsRootOverride = null
  testState.vaultSecrets = []
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Hierarchical Subordinate Read + Staged Write + Governance Matrix', () => {
  it('(a) enforces org-hierarchy read auth, DLP scrubbing, and rejects path traversal & symlinks', async () => {
    const { root, botsMap, runtime } = createHarness()
    const bots = runtime.bots.list()
    const chief = botsMap.get('chief')!
    const leadEng = botsMap.get('lead-eng')!
    const leadOps = botsMap.get('lead-ops')!
    const fe = botsMap.get('fe')!
    const feIntern = botsMap.get('fe-intern')!
    const sre = botsMap.get('sre')!

    // Owner -> any bot; Chief -> any subordinate; Lead -> direct & deeper subtree subordinate
    expect(() =>
      assertCanReadSubordinate({ isOwnerCaller: true, callerBot: null, targetBot: sre, bots, departments: [], policy: 'balanced' })
    ).not.toThrow()
    expect(() =>
      assertCanReadSubordinate({ isOwnerCaller: false, callerBot: chief, targetBot: sre, bots, departments: [], policy: 'balanced' })
    ).not.toThrow()
    expect(() =>
      assertCanReadSubordinate({ isOwnerCaller: false, callerBot: leadEng, targetBot: fe, bots, departments: [], policy: 'balanced' })
    ).not.toThrow()
    expect(() =>
      assertCanReadSubordinate({ isOwnerCaller: false, callerBot: leadEng, targetBot: feIntern, bots, departments: [], policy: 'balanced' })
    ).not.toThrow()

    // Peers, subordinates reading superiors, and unrelated-dept leads strictly DENIED
    expect(() =>
      assertCanReadSubordinate({ isOwnerCaller: false, callerBot: leadOps, targetBot: fe, bots, departments: [], policy: 'balanced' })
    ).toThrow(/Access denied/i)
    expect(() =>
      assertCanReadSubordinate({ isOwnerCaller: false, callerBot: fe, targetBot: leadEng, bots, departments: [], policy: 'balanced' })
    ).toThrow(/Access denied/i)
    expect(() =>
      assertCanReadSubordinate({ isOwnerCaller: false, callerBot: leadEng, targetBot: leadOps, bots, departments: [], policy: 'balanced' })
    ).toThrow(/Access denied/i)

    // Inject synthetic secret dynamically (never raw secret literal) to verify DLP scrubbing
    const syntheticApiKey = ['sk', 'proj', 'syntheticTestSecret9876543210'].join('-')
    const vaultToken = ['vault', 'secret', 'token', 'abc999'].join('_')
    testState.vaultSecrets = [vaultToken]
    writeFileSync(
      join(root, 'fe', 'MEMORY.md'),
      `# Memory\n\n- Leak test ${syntheticApiKey} and ${vaultToken}\n`
    )

    const inspected = await inspectCollabSubordinate(runtime as never, leadEng, {
      bot: 'Frontend',
      includeMemory: true,
      includeSkills: true,
      skillName: 'code-review',
      topicName: 'release-notes'
    })
    const typed = inspected as Awaited<ReturnType<typeof inspectSubordinateBot>>
    expect(typed.profile.id).toBe('fe')
    expect(typed.profile.description).toBe('Builds UI surfaces')
    expect(typed.soul).toContain('Original soul for Frontend')
    expect(typed.soulSha256).toMatch(/^[a-f0-9]{64}$/)
    expect(typed.memory).not.toContain(syntheticApiKey)
    expect(typed.memory).not.toContain(vaultToken)
    expect(typed.memoryTopics).toEqual(['release-notes'])
    expect(typed.topic?.content).toContain('v1 shipped cleanly')
    expect(typed.skills).toEqual([
      { slug: 'code-review', name: 'Code Review', description: 'Checks diffs carefully' }
    ])
    expect(typed.skill?.content).toContain('Always verify tests.')

    // Path traversal strictly rejected
    await expect(
      inspectSubordinateBot({ targetBot: fe, skillName: '../escape', botsRoot: root })
    ).rejects.toThrow(/Invalid skill slug/i)
    await expect(
      inspectSubordinateBot({ targetBot: fe, topicName: '../SOUL', botsRoot: root })
    ).rejects.toThrow(/Invalid topic slug/i)

    // Symlinked file inside subordinate home strictly rejected (best-effort on Windows if symlink perms exist)
    const outsideFile = join(root, 'outside-secret.txt')
    writeFileSync(outsideFile, 'TOP_SECRET_OUTSIDE')
    let symlinkCreated = false
    try {
      mkdirSync(join(root, 'fe', 'skills', 'sym-skill'), { recursive: true })
      symlinkSync(outsideFile, join(root, 'fe', 'skills', 'sym-skill', 'SKILL.md'))
      symlinkCreated = true
    } catch {
      // Unprivileged Windows without Developer Mode may disallow file symlinks.
    }
    if (symlinkCreated) {
      await expect(
        inspectSubordinateBot({ targetBot: fe, skillName: 'sym-skill', botsRoot: root })
      ).rejects.toThrow(/symlink/i)
    }
  })

  it('keeps a secret of the old text out of the proposal and the audit, and does not restore what is left of it', async () => {
    const { root, botsMap, runtime } = createHarness()
    const leaked = ['sk', 'proj', 'syntheticTestSecret9876543210'].join('-')
    const memoryPath = join(root, 'fe', 'MEMORY.md')
    writeFileSync(memoryPath, `# Memory\n\n- Key ${leaked}\n- Old rule\n`)

    const staged = (await writeCollabSubordinate(
      runtime as never,
      botsMap.get('lead-eng')!,
      'sess-lead-eng',
      { bot: 'Frontend', target: 'private_memory', mode: 'replace', content: '- New rule\n', reason: 'Tidy' }
    )) as { proposal: { proposalId: string; payloadJson: string } }
    expect(staged.proposal.payloadJson).toContain('Old rule')
    expect(staged.proposal.payloadJson).not.toContain(leaked)

    const approved = await decideAndApplyPelagoProposal(runtime as never, {
      proposalId: staged.proposal.proposalId,
      decision: 'approved'
    })
    expect(readFileSync(memoryPath, 'utf8')).toBe('- New rule\n')
    if (!approved.ok) {
      throw new Error('expected the staged write to apply')
    }
    expect(approved.audit!.beforeJson).toContain('Old rule')
    expect(approved.audit!.beforeJson).not.toContain(leaked)
    await expect(rollbackPelagoAuditRecord(runtime as never, approved.audit!)).rejects.toThrow()
    expect(readFileSync(memoryPath, 'utf8')).toBe('- New rule\n')
  })

  it('(b) stages subordinate SOUL/description/memory/skill writes without mutating live files, activates atomically on approval, detects CAS conflict, rolls back, and discards on rejection', async () => {
    const { root, botsMap, runtime } = createHarness()
    const leadEng = botsMap.get('lead-eng')!
    const fe = botsMap.get('fe')!
    const feSoulPath = join(root, 'fe', 'SOUL.md')
    const feMemPath = join(root, 'fe', 'MEMORY.md')
    const feSkillPath = join(root, 'fe', 'skills', 'perf-audit', 'SKILL.md')

    // 1. Staged SOUL write via Direct subordinate_write -> live SOUL.md stays 100% unchanged while pending
    const stagedSoul = (await writeCollabSubordinate(runtime as never, leadEng, 'sess-lead-eng', {
      bot: 'Frontend',
      target: 'soul',
      mode: 'replace',
      content: '# Frontend\n\nOwns Nebula Aura design tokens and accessibility audits.\n',
      reason: 'Clarify frontend charter'
    })) as { pendingApproval: boolean; staged: boolean; message: string; proposal: { proposalId: string } }

    expect(stagedSoul.pendingApproval).toBe(true)
    expect(stagedSoul.staged).toBe(true)
    expect(stagedSoul.message).toContain('Staged version written and queued for founder approval')
    expect(readFileSync(feSoulPath, 'utf8')).toContain('Original soul for Frontend.')

    // Approve staged SOUL -> activates exact staged content + 1-click rollback restores original
    const soulApproved = await decideAndApplyPelagoProposal(runtime as never, {
      proposalId: stagedSoul.proposal.proposalId,
      decision: 'approved'
    })
    expect(soulApproved.ok).toBe(true)
    expect(readFileSync(feSoulPath, 'utf8')).toContain('Owns Nebula Aura design tokens')
    if (soulApproved.ok) {
      await rollbackPelagoAuditRecord(runtime as never, soulApproved.audit!)
      expect(readFileSync(feSoulPath, 'utf8')).toContain('Original soul for Frontend.')
    }

    // 2. Staged private MEMORY.md write + CAS conflict detection
    const stagedMem = (await writeCollabSubordinate(runtime as never, leadEng, 'sess-lead-eng', {
      bot: 'Frontend',
      target: 'private_memory',
      mode: 'append',
      content: '- Never hardcode raw hex colors.',
      reason: 'Record design token rule'
    })) as { pendingApproval: boolean; proposal: { proposalId: string } }
    expect(stagedMem.pendingApproval).toBe(true)
    expect(readFileSync(feMemPath, 'utf8')).not.toContain('Never hardcode raw hex colors.')

    // Mutate live MEMORY.md externally before founder approves -> CAS conflict must block clobber!
    writeFileSync(feMemPath, '# Memory\n\n- Concurrent founder edit\n')
    await expect(
      decideAndApplyPelagoProposal(runtime as never, {
        proposalId: stagedMem.proposal.proposalId,
        decision: 'approved'
      })
    ).rejects.toThrow(/CAS conflict/i)
    expect(readFileSync(feMemPath, 'utf8')).toContain('Concurrent founder edit')
    expect((await runtime.pelagoOrg.getProposal(stagedMem.proposal.proposalId))?.status).toBe('pending')

    // Reject stale proposal -> discards cleanly with zero mutation
    const memRejected = await decideAndApplyPelagoProposal(runtime as never, {
      proposalId: stagedMem.proposal.proposalId,
      decision: 'rejected',
      note: 'Superseded'
    })
    expect(memRejected.ok).toBe(true)
    expect(readFileSync(feMemPath, 'utf8')).toContain('Concurrent founder edit')

    // 3. Staged private SKILL.md write -> approve creates file -> rollback removes newly created file
    const stagedSkill = (await writeCollabSubordinate(runtime as never, leadEng, 'sess-lead-eng', {
      bot: 'Frontend',
      target: 'private_skill',
      skill: 'perf-audit',
      content: '---\nname: Perf Audit\ndescription: Profiles React renders\n---\n\nMeasure first.\n',
      reason: 'Add perf skill'
    })) as { pendingApproval: boolean; proposal: { proposalId: string } }
    expect(stagedSkill.pendingApproval).toBe(true)
    expect(() => readFileSync(feSkillPath, 'utf8')).toThrow()

    const skillApproved = await decideAndApplyPelagoProposal(runtime as never, {
      proposalId: stagedSkill.proposal.proposalId,
      decision: 'approved'
    })
    expect(skillApproved.ok).toBe(true)
    expect(readFileSync(feSkillPath, 'utf8')).toContain('Measure first.')
    if (skillApproved.ok) {
      await rollbackPelagoAuditRecord(runtime as never, skillApproved.audit!)
      expect(() => readFileSync(feSkillPath, 'utf8')).toThrow()
    }

    // 4. DLP rejects secret material before staging
    const badSecret = ['sk', 'live', 'dlpRejectedToken1234567890'].join('-')
    await expect(
      writeCollabSubordinate(runtime as never, leadEng, 'sess-lead-eng', {
        bot: 'Frontend',
        target: 'private_memory',
        content: `Store token=${badSecret}`
      })
    ).rejects.toThrow(/password or key|Shared Brain/i)

    // 5. Owner direct desktop configureBot applies immediately without self-approval
    const ownerRes = (await PELAGO_CONFIGURE_BOT_METHOD.handler(
      {
        botId: fe.id,
        description: 'Owner-set direct description'
      },
      {
        runtime: runtime as never,
        caller: { kind: 'desktop' }
      } as never
    )) as { bot: Bot; descriptionUpdated: boolean }
    expect(ownerRes.descriptionUpdated).toBe(true)
    expect(botsMap.get('fe')?.description).toBe('Owner-set direct description')
  })

  it('(c) staged description update syncs roster specialty upon approval and restores on rollback', async () => {
    const { root, botsMap, runtime } = createHarness()
    const leadEng = botsMap.get('lead-eng')!
    const feSoul = readFileSync(join(root, 'fe', 'SOUL.md'), 'utf8')
    expect(soulSpecialty(feSoul, botsMap.get('fe')?.description)).toBe('Builds UI surfaces')

    const stagedDesc = (await writeCollabSubordinate(runtime as never, leadEng, 'sess-lead-eng', {
      bot: 'Frontend',
      target: 'description',
      content: 'Owns Nebula Aura UI & A11y',
      reason: 'Align roster summary'
    })) as { pendingApproval: boolean; proposal: { proposalId: string } }
    expect(stagedDesc.pendingApproval).toBe(true)
    // Live description unchanged while pending
    expect(botsMap.get('fe')?.description).toBe('Builds UI surfaces')

    const approved = await decideAndApplyPelagoProposal(runtime as never, {
      proposalId: stagedDesc.proposal.proposalId,
      decision: 'approved'
    })
    expect(approved.ok).toBe(true)
    expect(botsMap.get('fe')?.description).toBe('Owns Nebula Aura UI & A11y')
    expect(soulSpecialty(feSoul, botsMap.get('fe')?.description)).toBe('Owns Nebula Aura UI & A11y')

    if (approved.ok) {
      await rollbackPelagoAuditRecord(runtime as never, approved.audit!)
      expect(botsMap.get('fe')?.description).toBe('Builds UI surfaces')
    }
  })

  it('(d) governance matrix & --dry-run preview return exact decisions and diffs with zero side effects', async () => {
    const { root, botsMap, runtime } = createHarness()
    const chief = botsMap.get('chief')!
    const leadEng = botsMap.get('lead-eng')!
    const fe = botsMap.get('fe')!

    const ownerMatrix = buildPelagoGovernanceMatrix(null, 'balanced')
    expect(ownerMatrix.entries.every((e) => e.effect === 'direct')).toBe(true)

    const chiefMatrix = buildPelagoGovernanceMatrix(chief, 'balanced')
    expect(chiefMatrix.entries.find((e) => e.action === 'subordinate.inspect')?.effect).toBe('direct')
    expect(chiefMatrix.entries.find((e) => e.action === 'subordinate.soul.write')?.effect).toBe('direct')
    expect(chiefMatrix.entries.find((e) => e.action === 'subordinate.description.write')?.effect).toBe('direct')
    expect(chiefMatrix.entries.find((e) => e.action === 'subordinate.private_memory.write')?.effect).toBe('staged_approval')
    expect(chiefMatrix.entries.find((e) => e.action === 'subordinate.private_skill.write')?.effect).toBe('staged_approval')

    const chiefStrictMatrix = buildPelagoGovernanceMatrix(chief, 'approval')
    expect(chiefStrictMatrix.entries.find((e) => e.action === 'subordinate.soul.write')?.effect).toBe('staged_approval')

    const leadMatrix = await getCollabGovernanceMatrix(runtime as never, leadEng, {})
    expect((leadMatrix as ReturnType<typeof buildPelagoGovernanceMatrix>).entries.find(
      (e) => e.action === 'subordinate.description.write'
    )).toMatchObject({ effect: 'staged_approval', scope: 'subtree' })

    const memberMatrix = buildPelagoGovernanceMatrix(fe, 'balanced')
    expect(memberMatrix.entries.find((e) => e.action === 'subordinate.inspect')?.effect).toBe('denied')
    expect(memberMatrix.entries.find((e) => e.action === 'subordinate.soul.write')?.effect).toBe('denied')

    // Dry-run via Direct subordinate_write returns diff & predictedEffect with zero proposals and zero file writes
    const dryRes = (await writeCollabSubordinate(runtime as never, leadEng, 'sess-lead-eng', {
      bot: 'Frontend',
      target: 'soul',
      content: '# Frontend\n\nDry-run candidate soul.\n',
      dryRun: true
    })) as { dryRun: boolean; predictedEffect: string; diffSummary: string; beforeContent: string; afterContent: string }
    expect(dryRes.dryRun).toBe(true)
    expect(dryRes.predictedEffect).toBe('staged_approval')
    expect(dryRes.diffSummary).toContain('SOUL.md')
    expect(dryRes.beforeContent).toContain('Original soul for Frontend.')
    expect(dryRes.afterContent).toContain('Dry-run candidate soul.')
    expect(await runtime.pelagoOrg.listProposals('pending')).toHaveLength(0)
    expect(readFileSync(join(root, 'fe', 'SOUL.md'), 'utf8')).toContain('Original soul for Frontend.')

    // Dry-run via RPC bots.org.subordinate.memoryWrite as owner predicts direct with zero writes
    const memWriteMethod = PELAGO_ORG_SUBORDINATE_METHODS.find(
      (m) => m.name === 'bots.org.subordinate.memoryWrite'
    )!
    const ownerDry = (await memWriteMethod.handler(
      { botId: fe.id, append: '- Dry-run fact', dryRun: true },
      { runtime: runtime as never, caller: { kind: 'desktop' } } as never
    )) as { dryRun: boolean; predictedEffect: string; diffSummary: string }
    expect(ownerDry.dryRun).toBe(true)
    expect(ownerDry.predictedEffect).toBe('direct')
    expect(readFileSync(join(root, 'fe', 'MEMORY.md'), 'utf8')).not.toContain('Dry-run fact')
  })

  it('(e) [P1-1] bots.org.subordinate.inspect enforces Gate 1 owner provenance and verifiedSessionId', async () => {
    const { botsMap, runtime } = createHarness()
    const fe = botsMap.get('fe')!
    const inspectMethod = PELAGO_ORG_SUBORDINATE_METHODS.find(
      (m) => m.name === 'bots.org.subordinate.inspect'
    )!

    // 1. External trigger turn (botTurnFor !== 'owner') is rejected even with transport-bound session auth
    testState.turnFor = 'other'
    const externalCtx = { runtime: runtime as never, caller: { kind: 'local-cli' } } as never
    attachBotCliAuthToContext(externalCtx, { kind: 'session', sessionId: 'sess-lead-eng' })
    await expect(
      inspectMethod.handler({ botId: fe.id, includeMemory: true, includeSkills: true }, externalCtx)
    ).rejects.toThrow(/verified owner turn provenance/i)

    // 2. Token-only call without verifiedSessionId is rejected fail-closed even when turnFor === 'owner'
    testState.turnFor = 'owner'
    vi.spyOn(botToolRelay, 'botOf').mockReturnValue('lead-eng')
    const tokenOnlyCtx = { runtime: runtime as never, caller: { kind: 'local-cli' } } as never
    await expect(
      inspectMethod.handler({ botId: fe.id, botToken: 'tok-lead-only' }, tokenOnlyCtx)
    ).rejects.toThrow(/active authenticated manager session/i)

    // 3. Verified owner-initiated session turn succeeds
    const ownerTurnCtx = { runtime: runtime as never, caller: { kind: 'local-cli' } } as never
    attachBotCliAuthToContext(ownerTurnCtx, { kind: 'session', sessionId: 'sess-lead-eng' })
    const res = await inspectMethod.handler({ botId: fe.id }, ownerTurnCtx)
    expect(res.profile.id).toBe('fe')
    expect(res.soul).toContain('Original soul for Frontend')
  })

  it('(f) [P1-2] approved staged description immediately reflects in Org Preamble and @mention roster', async () => {
    const { root, botsMap, runtime } = createHarness()
    const leadEng = botsMap.get('lead-eng')!
    const staged = (await writeCollabSubordinate(runtime as never, leadEng, 'sess-lead-eng', {
      bot: 'Frontend',
      target: 'description',
      content: 'Design system & accessibility specialist'
    })) as { proposal: { proposalId: string } }
    await decideAndApplyPelagoProposal(runtime as never, {
      proposalId: staged.proposal.proposalId,
      decision: 'approved'
    })

    const preamble = await buildPelagoOrgRosterSection({
      selfBotId: 'lead-eng',
      allBots: runtime.bots.list(),
      departments: [],
      policy: 'balanced',
      fs: localBotHomeFilesystem,
      botsRoot: root
    })
    expect(preamble).toContain('Design system & accessibility specialist')

    const resolveMentions = createBotSessionMentions({
      botById: (id) => botsMap.get(id)
    })
    const mentionCtx = await resolveMentions('sess-lead-eng', {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text: `Ask ${botMentionToken(botsMap.get('fe')!)} to review tokens.` }]
    } as never)
    expect(mentionCtx).toContain('Design system &amp; accessibility specialist')
  })

  it('(g) [P2-4] rolling back newly created SOUL.md and private_skill removes files, empty skill dir, and dangling agent skill links', async () => {
    const { root, botsMap, runtime } = createHarness()
    const leadEng = botsMap.get('lead-eng')!
    const feSoulPath = join(root, 'fe', 'SOUL.md')

    // 1. Newly created SOUL.md (beforeJson.soulText === null) is unlinked on rollback
    rmSync(feSoulPath, { force: true })
    expect(existsSync(feSoulPath)).toBe(false)
    const stagedSoul = (await writeCollabSubordinate(runtime as never, leadEng, 'sess-lead-eng', {
      bot: 'Frontend',
      target: 'soul',
      content: '# Frontend\n\nCreated fresh.\n'
    })) as { proposal: { proposalId: string } }
    const soulApproved = await decideAndApplyPelagoProposal(runtime as never, {
      proposalId: stagedSoul.proposal.proposalId,
      decision: 'approved'
    })
    expect(soulApproved.ok).toBe(true)
    expect(existsSync(feSoulPath)).toBe(true)
    if (soulApproved.ok) {
      await rollbackPelagoAuditRecord(runtime as never, soulApproved.audit!)
      expect(existsSync(feSoulPath)).toBe(false)
    }

    // 2. Newly created private_skill removes SKILL.md, empty skills/<slug> dir, and agent-folder symlinks
    const skillDir = join(root, 'fe', 'skills', 'fresh-audit')
    const claudeLink = join(root, 'fe', '.claude', 'skills', 'fresh-audit')
    const agentsLink = join(root, 'fe', '.agents', 'skills', 'fresh-audit')
    const stagedSkill = (await writeCollabSubordinate(runtime as never, leadEng, 'sess-lead-eng', {
      bot: 'Frontend',
      target: 'private_skill',
      skill: 'fresh-audit',
      content: '---\nname: Fresh Audit\ndescription: Checks regressions\n---\n\nRun checks.\n'
    })) as { proposal: { proposalId: string } }
    const skillApproved = await decideAndApplyPelagoProposal(runtime as never, {
      proposalId: stagedSkill.proposal.proposalId,
      decision: 'approved'
    })
    expect(skillApproved.ok).toBe(true)
    expect(existsSync(join(skillDir, 'SKILL.md'))).toBe(true)
    if (skillApproved.ok) {
      await rollbackPelagoAuditRecord(runtime as never, skillApproved.audit!)
      expect(existsSync(skillDir)).toBe(false)
      expect(() => lstatSync(claudeLink)).toThrow()
      expect(() => lstatSync(agentsLink)).toThrow()
    }
  })

  it('(h) [P2-5] preserves file whitespace, allows empty description clear, aligns manage_own_soul dryRun/exec, and keys department.memory.set on headBotId', async () => {
    const { root, botsMap, runtime } = createHarness()
    const fe = botsMap.get('fe')!
    const leadEng = botsMap.get('lead-eng')!
    const chief = botsMap.get('chief')!

    // 1. executeDirectSubordinateCollabTool allows "" for description and keeps raw whitespace on soul
    const captured: { target: string; content: string }[] = []
    await executeDirectSubordinateCollabTool(
      'subordinate_write',
      { bot: 'Frontend', target: 'description', content: '' },
      { sessionId: 'sess-lead-eng', initialBotId: 'lead-eng' },
      {
        writeSubordinate: async (_c, input) => {
          captured.push({ target: input.target, content: input.content })
          return { ok: true }
        }
      } as never
    )
    await executeDirectSubordinateCollabTool(
      'subordinate_write',
      { bot: 'Frontend', target: 'soul', content: '  # Frontend\nLine 2\n\n' },
      { sessionId: 'sess-lead-eng', initialBotId: 'lead-eng' },
      {
        writeSubordinate: async (_c, input) => {
          captured.push({ target: input.target, content: input.content })
          return { ok: true }
        }
      } as never
    )
    expect(captured).toEqual([
      { target: 'description', content: '' },
      { target: 'soul', content: '  # Frontend\nLine 2\n\n' }
    ])

    // 2. manage_own_soul self-edit in Mode A (balanced): dryRun predicts 'direct' AND non-dryRun applies directly
    runtime.pelagoOrg.findActiveDelegationForSession = async () =>
      ({
        delegationId: 'D-own-soul',
        issuerBotId: 'lead-eng',
        assigneeBotId: 'fe',
        grantScopes: ['manage_own_soul']
      }) as never
    const drySelf = (await writeCollabSubordinate(runtime as never, fe, 'sess-fe', {
      bot: 'Frontend',
      target: 'soul',
      content: '# Frontend\n\nSelf-updated in Mode A.\n',
      dryRun: true
    })) as { predictedEffect: string }
    expect(drySelf.predictedEffect).toBe('direct')
    const execSelf = (await writeCollabSubordinate(runtime as never, fe, 'sess-fe', {
      bot: 'Frontend',
      target: 'soul',
      content: '# Frontend\n\nSelf-updated in Mode A.\n'
    })) as { applied?: boolean; pendingApproval?: boolean }
    expect(execSelf.applied).toBe(true)
    expect(execSelf.pendingApproval).toBeUndefined()
    expect(readFileSync(join(root, 'fe', 'SOUL.md'), 'utf8')).toContain('Self-updated in Mode A.')

    // In Mode C (approval): dryRun predicts 'staged_approval' AND non-dryRun stages a proposal
    testState.governancePolicy = 'approval'
    const drySelfC = (await writeCollabSubordinate(runtime as never, fe, 'sess-fe', {
      bot: 'Frontend',
      target: 'soul',
      content: '# Frontend\n\nSelf-updated in Mode C.\n',
      dryRun: true
    })) as { predictedEffect: string }
    expect(drySelfC.predictedEffect).toBe('staged_approval')
    const execSelfC = (await writeCollabSubordinate(runtime as never, fe, 'sess-fe', {
      bot: 'Frontend',
      target: 'soul',
      content: '# Frontend\n\nSelf-updated in Mode C.\n'
    })) as { pendingApproval?: boolean }
    expect(execSelfC.pendingApproval).toBe(true)

    // 3. governance matrix maps department.memory.set from actual headBotId (not solely org.role === 'lead')
    const leadNotHead = buildPelagoGovernanceMatrix(leadEng, 'balanced', [
      { headBotId: 'other-bot' }
    ])
    expect(leadNotHead.entries.find((e) => e.action === 'department.memory.set')?.effect).toBe(
      'denied'
    )
    const leadIsHead = buildPelagoGovernanceMatrix(leadEng, 'balanced', [{ headBotId: leadEng.id }])
    expect(leadIsHead.entries.find((e) => e.action === 'department.memory.set')).toMatchObject({
      effect: 'direct',
      scope: 'department_head'
    })
    const memberIsHead = buildPelagoGovernanceMatrix(fe, 'balanced', [{ headBotId: fe.id }])
    expect(memberIsHead.entries.find((e) => e.action === 'department.memory.set')).toMatchObject({
      effect: 'direct',
      scope: 'department_head'
    })
    const chiefAlways = buildPelagoGovernanceMatrix(chief, 'balanced', [])
    expect(chiefAlways.entries.find((e) => e.action === 'department.memory.set')).toMatchObject({
      effect: 'direct',
      scope: 'global'
    })
  })
})
