import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { executeDirectSandboxedTool } from '../../pelago-direct/pelago-direct-tool-runner'
import { isSafeSingleGovernedBotCommand } from '../../pelago-direct/pelago-direct-bot-report-command'
import { PathSandboxError, resolveSandboxedReadPath } from '../../pelago-direct/pelago-direct-path-sandbox'
import { classifyDirectToolPolicy } from '../../pelago-direct/pelago-direct-tool-policy'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { canBotReadArtifact } from '../pelago-artifacts/pelago-artifact-access'
import {
  resolveSharedDeliverableZonesForBot,
  splitSharedDeliverableDirs
} from '../pelago-shared-deliverables'
import { persistFullDelegationReport } from './pelago-delegation-deliverables'
import { PelagoDelegationSupervisor } from './pelago-delegation-supervisor'
import { registerPelagoGroupContextResolver } from './pelago-group-context-registry'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'

const tempDirs: string[] = []

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeBot(overrides: Partial<Bot> & { id: string; name: string }): Bot {
  return {
    agent: 'pelago-direct',
    folder: overrides.id,
    folderWorkspaceId: `fw-${overrides.id}`,
    hostId: 'local',
    createdAt: 1,
    ...overrides
  } as unknown as Bot
}

function makeDept(
  overrides: Partial<PelagoDepartmentRecord> & { deptId: string; name: string }
): PelagoDepartmentRecord {
  return {
    parentDeptId: null,
    headBotId: null,
    groupId: null,
    charter: null,
    accent: 'indigo',
    kind: 'functional',
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  } as PelagoDepartmentRecord
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
})

describe('P1-1 Shared Deliverable Zones, Cross-Bot Artifact Access & Lossless Handoffs', () => {
  it('allows department/company/channel shared deliverables read-write while keeping private homes & other departments isolated', async () => {
    const root = await makeTempDir('pelago-p1-1-zones-')
    const botAHome = await makeTempDir('pelago-p1-1-bota-')
    const botBHome = await makeTempDir('pelago-p1-1-botb-')
    const botDHome = await makeTempDir('pelago-p1-1-botd-')
    const chiefHome = await makeTempDir('pelago-p1-1-chief-')
    const channelFolder = await makeTempDir('pelago-p1-1-channel-')
    await writeFile(join(botAHome, 'private-notes.md'), 'TOP SECRET BOT A', 'utf8')

    const departments: PelagoDepartmentRecord[] = [
      makeDept({ deptId: 'dept-research', name: 'Research', headBotId: 'bot-head' }),
      makeDept({ deptId: 'dept-sales', name: 'Sales' })
    ]
    const botA = makeBot({
      id: 'bot-a',
      name: 'Researcher A',
      org: { role: 'member', departmentId: 'dept-research', managerBotId: 'bot-head' }
    })
    const botB = makeBot({
      id: 'bot-b',
      name: 'Analyst B',
      org: { role: 'member', departmentId: 'dept-research', managerBotId: 'bot-head' }
    })
    const botD = makeBot({
      id: 'bot-d',
      name: 'Sales D',
      org: { role: 'member', departmentId: 'dept-sales', managerBotId: 'bot-chief' }
    })
    const chief = makeBot({
      id: 'bot-chief',
      name: 'Chief of Staff',
      org: { role: 'chief' }
    })

    const unregister = registerPelagoGroupContextResolver(async (sid) =>
      sid === 'bot-group-member-1' || sid === 'bot-group-member-2'
        ? {
            groupId: 'grp-research',
            groupName: 'Research War Room',
            purpose: 'Ship research',
            kind: 'department',
            customKindLabel: null,
            folderPath: channelFolder
          }
        : null
    )
    try {
      const zonesA = await resolveSharedDeliverableZonesForBot({
        bot: botA,
        actsForOwner: true,
        sessionId: 'bot-group-member-1',
        departments,
        botsRoot: root
      })
      const zonesB = await resolveSharedDeliverableZonesForBot({
        bot: botB,
        actsForOwner: true,
        sessionId: 'bot-group-member-2',
        departments,
        botsRoot: root
      })
      const zonesD = await resolveSharedDeliverableZonesForBot({
        bot: botD,
        actsForOwner: true,
        departments,
        botsRoot: root
      })
      const zonesChief = await resolveSharedDeliverableZonesForBot({
        bot: chief,
        actsForOwner: true,
        departments,
        botsRoot: root
      })
      const zonesUntrusted = await resolveSharedDeliverableZonesForBot({
        bot: botA,
        actsForOwner: false,
        sessionId: 'bot-group-member-1',
        departments,
        botsRoot: root
      })
      expect(zonesUntrusted).toEqual([])

      const deptDir = zonesA.find((z) => z.kind === 'department')!.rootPath
      const chanDir = zonesA.find((z) => z.kind === 'channel')!.rootPath
      const reportPath = join(deptDir, 'q4-market.md')
      const channelNotePath = join(chanDir, 'warroom-brief.md')

      // Bot A writes to both department deliverables and War Room workspace.
      const writeDept = await executeDirectSandboxedTool(
        'write_file',
        { path: reportPath, content: 'Market grew 42% YoY in Q4.' },
        {
          launchDirectory: botAHome,
          sessionId: 'bot-group-member-1',
          botId: botA.id,
          writableAllowedDirs: splitSharedDeliverableDirs(zonesA).writableDirs
        }
      )
      expect(writeDept.isError).toBe(false)

      const writeChan = await executeDirectSandboxedTool(
        'write_file',
        { path: channelNotePath, content: 'War room draft v1' },
        {
          launchDirectory: botAHome,
          sessionId: 'bot-group-member-1',
          botId: botA.id,
          writableAllowedDirs: splitSharedDeliverableDirs(zonesA).writableDirs
        }
      )
      expect(writeChan.isError).toBe(false)

      // Bot B (same dept + same War Room) and Chief can read Bot A's deliverables.
      const readByB = await executeDirectSandboxedTool(
        'read_file',
        { path: reportPath },
        {
          launchDirectory: botBHome,
          sessionId: 'bot-group-member-2',
          botId: botB.id,
          writableAllowedDirs: splitSharedDeliverableDirs(zonesB).writableDirs
        }
      )
      expect(readByB.isError).toBe(false)
      expect(readByB.text).toContain('Market grew 42% YoY in Q4.')

      const readChanByB = await executeDirectSandboxedTool(
        'read_file',
        { path: channelNotePath },
        {
          launchDirectory: botBHome,
          sessionId: 'bot-group-member-2',
          botId: botB.id,
          writableAllowedDirs: splitSharedDeliverableDirs(zonesB).writableDirs
        }
      )
      expect(readChanByB.isError).toBe(false)
      expect(readChanByB.text).toContain('War room draft v1')

      const readByChief = await executeDirectSandboxedTool(
        'read_file',
        { path: reportPath },
        {
          launchDirectory: chiefHome,
          sessionId: 'sess-chief',
          botId: chief.id,
          writableAllowedDirs: splitSharedDeliverableDirs(zonesChief).writableDirs
        }
      )
      expect(readByChief.isError).toBe(false)
      expect(readByChief.text).toContain('Market grew 42% YoY in Q4.')

      // Unrelated department Bot D CANNOT read or write Research's deliverables.
      const readByD = await executeDirectSandboxedTool(
        'read_file',
        { path: reportPath },
        {
          launchDirectory: botDHome,
          sessionId: 'sess-d',
          botId: botD.id,
          writableAllowedDirs: splitSharedDeliverableDirs(zonesD).writableDirs
        }
      )
      expect(readByD.isError).toBe(true)

      // Same-department Bot B STILL cannot read Bot A's private home folder.
      const privateSnoop = await executeDirectSandboxedTool(
        'read_file',
        { path: join(botAHome, 'private-notes.md') },
        {
          launchDirectory: botBHome,
          sessionId: 'bot-group-member-2',
          botId: botB.id,
          writableAllowedDirs: splitSharedDeliverableDirs(zonesB).writableDirs
        }
      )
      expect(privateSnoop.isError).toBe(true)

      // Sensitive filenames (e.g. .env, .sqlite) are blocked inside shared deliverable zones.
      const sensitiveWrite = await executeDirectSandboxedTool(
        'write_file',
        { path: join(deptDir, '.env'), content: 'SECRET=1' },
        {
          launchDirectory: botAHome,
          sessionId: 'bot-group-member-1',
          botId: botA.id,
          writableAllowedDirs: splitSharedDeliverableDirs(zonesA).writableDirs
        }
      )
      expect(sensitiveWrite.isError).toBe(true)

      // Symlink escape inside shared deliverable zone is blocked (skip if OS lacks symlink privilege).
      const linkPath = join(deptDir, 'escape-link.md')
      let linkCreated = false
      try {
        await symlink(join(botAHome, 'private-notes.md'), linkPath)
        linkCreated = true
      } catch {
        // Windows without Developer Mode may refuse symlink creation.
      }
      if (linkCreated) {
        const readEscape = await executeDirectSandboxedTool(
          'read_file',
          { path: linkPath },
          {
            launchDirectory: botBHome,
            sessionId: 'bot-group-member-2',
            botId: botB.id,
            writableAllowedDirs: splitSharedDeliverableDirs(zonesB).writableDirs
          }
        )
        expect(readEscape.isError).toBe(true)
      }
    } finally {
      unregister()
    }
  })

  it('authorizes cross-bot Verified Artifact reads strictly along delegation supervision chains', async () => {
    const store = PelagoOrgStore.open(':memory:')
    try {
      const departments = [
        makeDept({ deptId: 'dept-research', name: 'Research', headBotId: 'bot-head' }),
        makeDept({ deptId: 'dept-sales', name: 'Sales' })
      ]
      const chief = makeBot({ id: 'bot-chief', name: 'Chief', org: { role: 'chief' } })
      const head = makeBot({
        id: 'bot-head',
        name: 'Research Lead',
        org: { role: 'lead', departmentId: 'dept-research', managerBotId: 'bot-chief' }
      })
      const spec = makeBot({
        id: 'bot-spec',
        name: 'Research Spec',
        org: { role: 'member', departmentId: 'dept-research', managerBotId: 'bot-head' }
      })
      const sales = makeBot({
        id: 'bot-sales',
        name: 'Sales Peer',
        org: { role: 'member', departmentId: 'dept-sales', managerBotId: 'bot-chief' }
      })
      const bots = [chief, head, spec, sales]

      const del = store.createDelegation({
        issuerBotId: head.id,
        assigneeBotId: spec.id,
        assigneeSessionId: 'sess-del-1',
        title: 'Audit numbers',
        body: 'Extract metrics'
      })
      store.updateDelegation(del.delegationId, {
        status: 'submitted',
        summary: 'Done',
        resultJson: JSON.stringify({ artifactIds: ['art_11111111'] })
      })

      const runtime = {
        bots: { list: () => bots },
        pelagoOrg: {
          findDelegationsForArtifact: async (id: string, sid?: string | null) =>
            store.findDelegationsForArtifact(id, sid),
          listDepartments: async () => departments
        },
        pelagoPipelines: {
          isSessionActiveInPipelineRun: async () => false
        }
      } as unknown as OrcaRuntimeService

      const delegationArtifact = {
        artifactId: 'art_11111111',
        producerBotId: spec.id,
        sessionId: 'sess-del-1',
        contextId: null,
        worktreeId: null
      }
      const privateArtifact = {
        artifactId: 'art_99999999',
        producerBotId: spec.id,
        sessionId: 'sess-private-other',
        contextId: null,
        worktreeId: null
      }

      // Direct issuer (head) and org ancestor (chief) can read the delegation artifact under owner authority.
      expect(
        await canBotReadArtifact({ runtime, callerBot: head, actsForOwner: true, artifact: delegationArtifact })
      ).toBe(true)
      expect(
        await canBotReadArtifact({ runtime, callerBot: chief, actsForOwner: true, artifact: delegationArtifact })
      ).toBe(true)
      // Fail closed when external/untrusted (actsForOwner omitted / false).
      expect(await canBotReadArtifact({ runtime, callerBot: head, artifact: delegationArtifact })).toBe(false)
      // Unrelated peer (sales) CANNOT read it.
      expect(
        await canBotReadArtifact({ runtime, callerBot: sales, actsForOwner: true, artifact: delegationArtifact })
      ).toBe(false)
      // Head CANNOT read an unshared private artifact from another session.
      expect(
        await canBotReadArtifact({ runtime, callerBot: head, actsForOwner: true, artifact: privateArtifact })
      ).toBe(false)
    } finally {
      store.dispose()
    }
  })

  it('persists full scrubbed delegation reports and raises batch wake previews to 2,400 chars with artifact & file refs', async () => {
    const botsRoot = await makeTempDir('pelago-p1-1-reports-')
    const store = PelagoOrgStore.open(':memory:')
    const remote = inProcessPelagoOrg(() => store)
    const sentPrompts: string[] = []
    const departments = [makeDept({ deptId: 'dept-research', name: 'Research' })]
    const chief = makeBot({ id: 'bot-chief', name: 'Chief', org: { role: 'chief' } })
    const specA = makeBot({
      id: 'bot-a',
      name: 'Analyst A',
      org: { role: 'member', departmentId: 'dept-research', managerBotId: 'bot-chief' }
    })
    const specB = makeBot({
      id: 'bot-b',
      name: 'Analyst B',
      org: { role: 'member', departmentId: 'dept-research', managerBotId: 'bot-chief' }
    })
    let sessionSeq = 0
    const supervisor = new PelagoDelegationSupervisor({
      store: () => remote,
      listBots: () => [chief, specA, specB],
      listDepartments: async () => departments,
      readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 15 }),
      startSubordinateSession: async () => `sess-sub-${++sessionSeq}`,
      sendToBotSession: async (_bot, _sid, prompt) => {
        sentPrompts.push(prompt)
      },
      hasActiveWorkersForSession: () => false,
      emitEvent: async () => undefined,
      notifyChanged: () => undefined,
      botsRoot,
      collectVaultSecrets: async () => ['sk-ultra-secret-token-777']
    })

    try {
      const delA = await supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'sess-chief',
        toBot: specA.id,
        title: 'Deep market report',
        body: 'Analyze Q4',
        batchId: 'B-q4',
        expectedCount: 2,
        notifyPolicy: 'batch_all'
      })
      const delB = await supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'sess-chief',
        toBot: specB.id,
        title: 'Competitor benchmark',
        body: 'Compare rivals',
        batchId: 'B-q4',
        expectedCount: 2,
        notifyPolicy: 'batch_all'
      })

      const longSummaryA = `${'A'.repeat(1_800)} MID_MARKER sk-ultra-secret-token-777 ${'Z'.repeat(1_600)}`
      await supervisor.report({
        callerBot: specA,
        callerSessionId: delA.assigneeSessionId!,
        delegationId: delA.delegationId,
        summary: longSummaryA,
        result: {
          artifactIds: ['art_aaaa1111'],
          deliverablePaths: ['/shared/q4-slides.md']
        }
      })

      const longAutoB = `${'B'.repeat(2_000)} AUTO_MID ${'Y'.repeat(2_600)}`
      await supervisor.onSubordinateTurnFinished({
        botId: specB.id,
        sessionId: delB.assigneeSessionId!,
        outcome: 'success',
        assistantText: longAutoB
      })

      expect(sentPrompts).toHaveLength(2)
      expect(sentPrompts[0]).toContain('Batch Interim Review')
      expect(sentPrompts[0]).toContain('MID_MARKER')
      expect(sentPrompts[0]).not.toContain('sk-ultra-secret-token-777')
      const batchPrompt = sentPrompts[1]!
      expect(batchPrompt).toContain('Batch Complete')
      // Well past the old 600-char cliff!
      expect(batchPrompt).toContain('MID_MARKER')
      expect(batchPrompt).not.toContain('sk-ultra-secret-token-777')
      expect(batchPrompt).toContain('AUTO_MID')
      expect(batchPrompt).toContain('art_aaaa1111')
      expect(batchPrompt).toContain('/shared/q4-slides.md')
      expect(batchPrompt).toContain('full report saved at')

      const updatedA = store.getDelegation(delA.delegationId)!
      const parsedA = JSON.parse(updatedA.resultJson!) as { fullReportPath?: string }
      expect(parsedA.fullReportPath).toBeTruthy()
      const diskReportA = await readFile(parsedA.fullReportPath!, 'utf8')
      expect(diskReportA).toContain('MID_MARKER')
      expect(diskReportA).not.toContain('sk-ultra-secret-token-777')
    } finally {
      store.dispose()
    }
  })

  it('auto-allows governed report --deliverables and read-only bot artifact show while blocking shell metacharacters', () => {
    expect(
      isSafeSingleGovernedBotCommand(
        'pelago bot report --delegation D-1 --summary "done" --deliverables "/tmp/a.md" --artifacts art_1234'
      )
    ).toBe(true)
    expect(isSafeSingleGovernedBotCommand('pelago bot artifact show art_1234 --json')).toBe(true)
    expect(isSafeSingleGovernedBotCommand('pelago bot artifact list --json')).toBe(true)
    expect(
      isSafeSingleGovernedBotCommand('pelago bot artifact show art_1234; rm -rf /')
    ).toBe(false)
  })

  it('auto-allows write_file/edit_file into owner-authorized shared deliverable workspaces in default ask mode while keeping deletes, non-owner turns, and non-shared writes gated', () => {
    const baseCtx = {
      permissionMode: 'ask' as const,
      interactionMode: 'default' as const,
      readOnlyMode: null,
      alwaysAllowed: new Set<string>(),
      isBotSession: true,
      actsForOwner: true
    }
    expect(
      classifyDirectToolPolicy(
        'write_file',
        { path: '/shared/report.md', content: 'ok' },
        { ...baseCtx, isAuthorizedSharedDeliverableWrite: true }
      ).decision
    ).toBe('allow')
    expect(
      classifyDirectToolPolicy(
        'edit_file',
        { path: '/shared/report.md', old_string: 'a', new_string: 'b' },
        { ...baseCtx, isAuthorizedSharedDeliverableWrite: true }
      ).decision
    ).toBe('allow')
    // Delete always still asks.
    expect(
      classifyDirectToolPolicy(
        'delete_file',
        { path: '/shared/report.md' },
        { ...baseCtx, isAuthorizedSharedDeliverableWrite: true }
      ).decision
    ).toBe('ask')
    // Untrusted non-owner session still asks.
    expect(
      classifyDirectToolPolicy(
        'write_file',
        { path: '/shared/report.md', content: 'ok' },
        { ...baseCtx, actsForOwner: false, isAuthorizedSharedDeliverableWrite: true }
      ).decision
    ).toBe('ask')
    // Non-shared writes (e.g., private workspace / code repo) still ask in default ask mode.
    expect(
      classifyDirectToolPolicy(
        'write_file',
        { path: 'SOUL.md', content: 'ok' },
        { ...baseCtx, isAuthorizedSharedDeliverableWrite: false }
      ).decision
    ).toBe('ask')
    // Plan mode still denies even shared deliverable writes.
    expect(
      classifyDirectToolPolicy(
        'write_file',
        { path: '/shared/report.md', content: 'ok' },
        { ...baseCtx, interactionMode: 'plan', isAuthorizedSharedDeliverableWrite: true }
      ).decision
    ).toBe('deny')
  })

  it('audit regressions: PowerShell quote/splat guards, UNC SSRF block, and protected shared files', async () => {
    // F-10 & P1-3: PowerShell quote-adjacency splitting, `--%`, and `@splat` are rejected; `--artifact-id` allowed.
    expect(isSafeSingleGovernedBotCommand('pelago bot artifact show --artifact-id art_1234 --json')).toBe(true)
    expect(isSafeSingleGovernedBotCommand('pelago bot artifact show @PSVersionTable')).toBe(false)
    expect(isSafeSingleGovernedBotCommand('pelago bot report --summary "ok"--pairing-code=evil')).toBe(false)
    expect(isSafeSingleGovernedBotCommand('pelago bot report --summary "ok"--%')).toBe(false)
    expect(isSafeSingleGovernedBotCommand('pelago bot report --summary "ok"@PSVersionTable')).toBe(false)

    // P1-2: UNC / SMB paths rejected upfront before any fs I/O.
    const root = await makeTempDir('p11-audit-')
    const botHome = join(root, 'bot-a')
    await expect(
      resolveSandboxedReadPath(botHome, '\\\\attacker.example\\share\\leak.md', {
        readonlyAllowedDirs: [root]
      })
    ).rejects.toThrow(PathSandboxError)
    await expect(
      resolveSandboxedReadPath(botHome, '//attacker.example/share/leak.md', {
        readonlyAllowedDirs: [root]
      })
    ).rejects.toThrow(PathSandboxError)

    // P2-1 & P2-3: Protected config files and `delegations/` report archives cannot be modified in shared zones.
    const dept = makeDept({ deptId: 'dept-r', name: 'Research' })
    const botA = makeBot({ id: 'bot-a', name: 'A', org: { role: 'member', departmentId: 'dept-r' } })
    const zones = await resolveSharedDeliverableZonesForBot({
      bot: botA,
      actsForOwner: true,
      departments: [dept],
      botsRoot: root
    })
    const { writableDirs, readonlyDirs } = splitSharedDeliverableDirs(zones)
    const deptDir = zones.find((z) => z.kind === 'department')!.rootPath
    const toolCtx = {
      sessionId: 'sess-audit',
      launchDirectory: botHome,
      writableAllowedDirs: writableDirs,
      readonlyAllowedDirs: readonlyDirs
    }
    for (const forbidden of [
      join(deptDir, '.orca', 'bot-tools.json'),
      join(deptDir, '.claude', 'skills', 'evil', 'SKILL.md'),
      join(deptDir, 'CLAUDE.md'),
      join(deptDir, 'delegations', 'D-tamper-report.md')
    ]) {
      const res = await executeDirectSandboxedTool(
        'write_file',
        { path: forbidden, content: 'pwn' },
        toolCtx
      )
      expect(res.isError).toBe(true)
    }

    // Host-persisted full reports in `delegations/` remain readable by authorized bots.
    const persisted = await persistFullDelegationReport({
      delegation: { delegationId: 'D-ro1', title: 'Audit', batchId: null },
      assigneeBot: botA,
      departments: [dept],
      fullText: 'Verified archive content',
      botsRoot: root
    })
    expect(persisted).toBeTruthy()
    const readArchive = await executeDirectSandboxedTool(
      'read_file',
      { path: persisted! },
      toolCtx
    )
    expect(readArchive.isError).toBe(false)
    expect(readArchive.text).toContain('Verified archive content')
  })

  it('audit regressions: blocks Home Chat rework leakage, owner-artifact delegation spoofing, cross-dept report loss, and scrubs event emissions', async () => {
    const dbDir = await makeTempDir('p11-auth-audit-')
    const botsRoot = await makeTempDir('p11-auth-bots-')
    const store = PelagoOrgStore.open(join(dbDir, 'org.sqlite'))
    try {
      const deptA = makeDept({ deptId: 'dept-a', name: 'Dept A' })
      const deptB = makeDept({ deptId: 'dept-b', name: 'Dept B' })
      const headA = makeBot({ id: 'head-a', name: 'Head A', org: { role: 'lead', departmentId: 'dept-a' } })
      const specA = makeBot({
        id: 'spec-a',
        name: 'Spec A',
        chatSessionId: 'home-spec-a',
        org: { role: 'member', departmentId: 'dept-a', managerBotId: 'head-a' }
      })
      const specB = makeBot({
        id: 'spec-b',
        name: 'Spec B',
        org: { role: 'member', departmentId: 'dept-b' }
      })

      // Delegation with Home Chat as assigneeSessionId (simulating rework fallback).
      store.createDelegation(
        {
          issuerBotId: headA.id,
          assigneeBotId: specA.id,
          assigneeSessionId: 'home-spec-a',
          title: 'Task',
          body: 'Do work',
          notifyPolicy: 'each',
          grantScopes: [],
          depth: 1,
          maxRevisions: 2,
          timeoutMs: 60_000
        },
        100
      )

      // Spoofed delegation referencing an owner manual artifact (producerBotId: null).
      const spoofed = store.createDelegation(
        {
          issuerBotId: headA.id,
          assigneeBotId: specA.id,
          assigneeSessionId: 'sess-spoof',
          title: 'Spoof',
          body: 'Body',
          notifyPolicy: 'each',
          grantScopes: [],
          depth: 1,
          maxRevisions: 2,
          timeoutMs: 60_000
        },
        101
      )
      store.updateDelegation(
        spoofed.delegationId,
        { status: 'submitted', resultJson: JSON.stringify({ artifactIds: ['art_owner999'] }) },
        102
      )

      const fakeRuntime = {
        bots: { list: () => [headA, specA, specB] },
        pelagoOrg: {
          findDelegationsForArtifact: async (id: string, sid?: string | null) =>
            store.findDelegationsForArtifact(id, sid),
          listDepartments: async () => [deptA, deptB]
        }
      } as unknown as OrcaRuntimeService

      // F-04: Home Chat rework fallback must NOT grant permanent access to private Home Chat artifacts.
      expect(
        await canBotReadArtifact({
          runtime: fakeRuntime,
          callerBot: headA,
          artifact: {
            artifactId: 'art_private_home',
            producerBotId: specA.id,
            sessionId: 'home-spec-a',
            contextId: null,
            worktreeId: null
          }
        })
      ).toBe(false)

      // P0-1: Owner manual artifact (`producerBotId: null`) cannot be disclosed via bot delegation.
      expect(
        await canBotReadArtifact({
          runtime: fakeRuntime,
          callerBot: headA,
          artifact: {
            artifactId: 'art_owner999',
            producerBotId: null,
            sessionId: null,
            contextId: null,
            worktreeId: null
          }
        })
      ).toBe(false)

      // F-05 & P1-6: Emitted `delegation.reported` event scrubs vault secrets and carries `fullReportPath`.
      const emittedEvents: { type: string; result?: Record<string, unknown> }[] = []
      const supervisor = new PelagoDelegationSupervisor({
        store: () => inProcessPelagoOrg(() => store),
        listBots: () => [headA, specA, specB],
        listDepartments: async () => [deptA, deptB],
        readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 15 }),
        startSubordinateSession: async () => 'sess-scrub-1',
        sendToBotSession: async () => {},
        hasActiveWorkersForSession: () => false,
        emitEvent: async (ev) => {
          emittedEvents.push(ev)
        },
        notifyChanged: () => {},
        botsRoot,
        collectVaultSecrets: async () => ['sk-secret-vault-9999']
      })
      const del = await supervisor.dispatch({
        issuerBot: headA,
        toBot: specA.id,
        title: 'Secret check',
        body: 'Check'
      })
      await supervisor.report({
        callerBot: specA,
        delegationId: del.delegationId,
        summary: `Lead key sk-secret-vault-9999 ${'Z'.repeat(2_600)}`,
        result: { note: 'raw sk-secret-vault-9999' }
      })
      const reportedEvent = emittedEvents.find((e) => e.type === 'delegation.reported')
      expect(reportedEvent).toBeTruthy()
      const eventJson = JSON.stringify(reportedEvent?.result ?? {})
      expect(eventJson).not.toContain('sk-secret-vault-9999')
      expect(typeof reportedEvent?.result?.fullReportPath).toBe('string')

      // F-08: Cross-department explicit manager fallback writes to company deliverables so manager can read it.
      const crossManager = makeBot({
        id: 'mgr-b',
        name: 'Mgr B',
        org: { role: 'lead', departmentId: 'dept-b' }
      })
      const crossReport = await persistFullDelegationReport({
        delegation: { delegationId: 'D-cross', title: 'Cross', batchId: null },
        assigneeBot: specA,
        issuerBot: crossManager,
        departments: [deptA, deptB],
        fullText: 'Cross department full report',
        botsRoot
      })
      expect(crossReport).toBeTruthy()
      expect(crossReport!.replace(/\\/g, '/')).toContain('/_shared/deliverables/delegations/')
    } finally {
      store.dispose()
    }
  })
})
