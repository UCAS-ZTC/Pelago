import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { localBotHomeFilesystem } from '../bot-home'
import { createBotMemoryRecord } from '../bot-memory-record'
import { DELEGATION_DISPATCH_CARD } from '../../pelago-tools/cards/delegation_dispatch'
import { BOT_ORCA_CLI, botRulesSections, buildBotPreamble } from '../bot-preamble'
import { writePelagoDepartmentMemory } from '../pelago-org/pelago-department-memory'
import { registerPelagoGroupContextResolver } from '../pelago-org/pelago-group-context-registry'
import {
  addZtcSharedMemoryFact,
  ensureZtcSharedBotFolder,
  readZtcSharedRawFiles,
  readZtcSharedSnapshot,
  writeZtcSharedSoul
} from './ztc-shared-bot-store'
import {
  buildZtcTeamRosterSection,
  writeZtcSharedDefaults
} from './ztc-shared-defaults-and-skills'
import {
  buildPelagoOrgRosterSection,
  resolveActiveOrgPreambleLocale
} from './pelago-org-preamble'
import { createZtcSharedTurnTracker } from './ztc-shared-turn-sync'

const dirs: string[] = []
function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ztc-shared-bot-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  while (dirs.length > 0) {
    rmSync(dirs.pop()!, { recursive: true, force: true })
  }
})

describe('ZTC shared prompt and shared memory engine', () => {
  it('injects shared instructions and shared memory ahead of bot-private files and honors opt-out', () => {
    const preamble = buildBotPreamble({
      name: 'ResearchBot',
      agent: 'claude',
      soul: 'You specialize in literature review.',
      memory: '- 2026-12-01 Private note',
      shared: {
        soul: 'Always reply in concise Chinese.',
        memory: '# Shared Memory\n\n- 2026-12-04 Use pnpm 12 everywhere'
      }
    })
    expect(preamble.indexOf('## Shared Instructions (Global)')).toBeGreaterThan(-1)
    expect(preamble.indexOf('## Shared Instructions (Global)')).toBeLessThan(
      preamble.indexOf('## SOUL.md')
    )
    expect(preamble.indexOf('## Shared Memory (Global)')).toBeGreaterThan(-1)
    expect(preamble.indexOf('## Shared Memory (Global)')).toBeLessThan(
      preamble.indexOf('## MEMORY.md')
    )
    expect(preamble).toContain('You are ResearchBot, a bot that runs in Pelago.')
    expect(preamble).toContain('[Pelago: your MEMORY.md')
    expect(preamble).toContain('[Pelago: shared MEMORY.md across all bots')
    expect(preamble).not.toContain('runs in Orca')
    expect(preamble).toContain('Always reply in concise Chinese.')
    expect(preamble).toContain('Use pnpm 12 everywhere')

    const optedOut = buildBotPreamble({
      name: 'IsolatedBot',
      agent: 'claude',
      soul: 'Private only.',
      memory: null,
      shared: {
        soul: 'Always reply in concise Chinese.',
        memory: '- 2026-12-04 Use pnpm 12 everywhere'
      },
      sharedFlags: { inheritSharedSoul: false, inheritSharedMemory: false }
    })
    expect(optedOut).not.toContain('## Shared Instructions (Global)')
    expect(optedOut).not.toContain('## Shared Memory (Global)')
  })

  it('hot-reloads shared soul and cross-bot shared memory updates into active sessions on next turn', async () => {
    const root = tempRoot()
    await ensureZtcSharedBotFolder(localBotHomeFilesystem, root)
    const memoryRecord = createBotMemoryRecord(localBotHomeFilesystem)

    const initial = await readZtcSharedRawFiles(localBotHomeFilesystem, root)
    const tracker = createZtcSharedTurnTracker(localBotHomeFilesystem, () => null, root)
    tracker.launched('session-bot-b', 'bot-b', initial, true)

    // No changes yet -> nothing sent.
    expect(await tracker.plan('session-bot-b')).toBeNull()

    // Bot A adds a shared fact and owner updates shared instructions.
    const added = await addZtcSharedMemoryFact(
      memoryRecord,
      {
        text: 'Default cluster is gpu-01',
        sourceLabel: 'OpsBot',
        by: { kind: 'bot', sessionId: 'session-bot-a' }
      },
      localBotHomeFilesystem,
      root
    )
    expect(added.alreadyInMemory).toBe(false)
    expect(added.line).toContain('· from: OpsBot')

    const saved = await writeZtcSharedSoul(
      '# Shared Bot Instructions\n\nReport metrics with tables.',
      undefined,
      localBotHomeFilesystem,
      root
    )
    expect(saved.ok).toBe(true)

    const plan = await tracker.plan('session-bot-b')
    expect(plan).not.toBeNull()
    expect(plan?.text).toContain('Report metrics with tables.')
    expect(plan?.text).toContain('Default cluster is gpu-01')
    expect(plan?.text).toContain('OpsBot')

    // Once committed, subsequent turns receive nothing until another change lands.
    plan?.commit()
    expect(await tracker.plan('session-bot-b')).toBeNull()

    // Forgetting a session drops tracking so subsequent plan() returns null cleanly.
    tracker.forget('session-bot-b')
    expect(await tracker.plan('session-bot-b')).toBeNull()
  })

  it('skips seed-only shared files in preamble and turn sync until customized', async () => {
    const root = tempRoot()
    await ensureZtcSharedBotFolder(localBotHomeFilesystem, root)
    const initial = await readZtcSharedRawFiles(localBotHomeFilesystem, root)
    const preamble = buildBotPreamble({
      name: 'FreshBot',
      agent: 'claude',
      soul: 'Private role.',
      memory: null,
      shared: initial
    })
    expect(preamble).not.toContain('## Shared Instructions (Global)')
    expect(preamble).not.toContain('## Shared Memory (Global)')

    const tracker = createZtcSharedTurnTracker(localBotHomeFilesystem, () => null, root)
    tracker.launched('session-fresh', 'bot-x', initial, true)
    expect(await tracker.plan('session-fresh')).toBeNull()
  })

  it('hot-reloads updated department charter and department MEMORY.md into active sessions even when global shared inheritance is disabled', async () => {
    const root = tempRoot()
    await ensureZtcSharedBotFolder(localBotHomeFilesystem, root)
    const initial = await readZtcSharedRawFiles(localBotHomeFilesystem, root)
    let currentCharter: string | null = 'Initial charter: keep CI green.'
    await writePelagoDepartmentMemory(
      'dept-eng',
      '- Deploy window is Tue/Thu 10:00 UTC',
      localBotHomeFilesystem,
      root
    )

    const listDepartments = async (): Promise<readonly PelagoDepartmentRecord[]> => [
      {
        deptId: 'dept-eng',
        name: 'Engineering',
        kind: 'department',
        kindLabel: null,
        parentDeptId: null,
        headBotId: null,
        linkedGroupId: null,
        autoSyncChannel: false,
        charter: currentCharter,
        accentToken: 'primary',
        sortOrder: 0,
        modelPolicy: null,
        createdAt: 1,
        updatedAt: 1
      }
    ]

    const tracker = createZtcSharedTurnTracker(
      localBotHomeFilesystem,
      () => ({
        inheritSharedSoul: false,
        inheritSharedMemory: false,
        org: { departmentId: 'dept-eng' }
      }),
      root,
      { listDepartments }
    )
    tracker.launched('session-dept', 'bot-eng-1', initial, true)

    // Initial baseline matches launch snapshot -> no diff sent.
    expect(await tracker.plan('session-dept')).toBeNull()

    // Update both department charter and department shared memory mid-session.
    currentCharter = 'Updated charter: require security sign-off on all PRs.'
    await writePelagoDepartmentMemory(
      'dept-eng',
      '- Deploy window is Tue/Thu 10:00 UTC\n- Staging URL: https://staging.internal',
      localBotHomeFilesystem,
      root
    )

    const plan = await tracker.plan('session-dept')
    expect(plan).not.toBeNull()
    expect(plan?.text).toContain('Department charter for Engineering was updated')
    expect(plan?.text).toContain('require security sign-off on all PRs')
    expect(plan?.text).toContain('Department shared memory for Engineering changed')
    expect(plan?.text).toContain('https://staging.internal')

    // After commit, no duplicate injection until next change.
    plan?.commit()
    expect(await tracker.plan('session-dept')).toBeNull()

    // Clearing charter emits a clean cleared notice.
    currentCharter = null
    const clearedPlan = await tracker.plan('session-dept')
    expect(clearedPlan?.text).toContain('previous department charter was cleared')
    clearedPlan?.commit()
    expect(await tracker.plan('session-dept')).toBeNull()
  })

  it('preserves department baseline across transient read/list errors and truncates long department memory without splitting UTF-16 surrogate pairs (BUG-M6)', async () => {
    let shouldFailList = false
    let shouldFailRead = false
    let memContent: string | null = `${'x'.repeat(3_999)}🚀tail-note`
    const deptRecord: PelagoDepartmentRecord = {
      deptId: 'dept-eng',
      name: 'Engineering',
      kind: 'department',
      kindLabel: null,
      parentDeptId: null,
      headBotId: 'bot-head-1',
      linkedGroupId: null,
      autoSyncChannel: false,
      charter: 'Keep uptime 99.9%',
      accentToken: 'primary',
      sortOrder: 0,
      modelPolicy: null,
      createdAt: 1,
      updatedAt: 1
    }
    const fakeFs = {
      readText: async (filePath: string) => {
        if (filePath.includes('_departments')) {
          if (shouldFailRead) {
            const err = new Error('EACCES: busy') as NodeJS.ErrnoException
            err.code = 'EACCES'
            throw err
          }
          if (memContent === null) {
            const err = new Error('ENOENT') as NodeJS.ErrnoException
            err.code = 'ENOENT'
            throw err
          }
          return memContent
        }
        return null
      }
    }
    const listDepartments = async (): Promise<readonly PelagoDepartmentRecord[]> => {
      if (shouldFailList) {
        throw new Error('SQLite busy')
      }
      return [deptRecord]
    }
    const tracker = createZtcSharedTurnTracker(
      fakeFs,
      () => ({ inheritSharedSoul: false, inheritSharedMemory: false, org: { departmentId: null } }),
      '/virtual-bots',
      { listDepartments }
    )
    tracker.launched('s-head', 'bot-head-1', null, true)
    expect(await tracker.plan('s-head')).toBeNull()

    // Transient listDepartments error must NOT emit cleared notices or wipe baseline.
    shouldFailList = true
    expect(await tracker.plan('s-head')).toBeNull()
    shouldFailList = false

    // Transient EACCES read error must NOT emit "department shared memory was cleared".
    shouldFailRead = true
    expect(await tracker.plan('s-head')).toBeNull()
    shouldFailRead = false

    // Now change memory with emoji straddling the boundary of one huge note -> must be cut surrogate-safely, and say so.
    memContent = `${'y'.repeat(11_999)}🚀after`
    const updatedPlan = await tracker.plan('s-head')
    expect(updatedPlan).not.toBeNull()
    expect(updatedPlan?.text).toContain('(the first 12000 of 12006 characters of this note; the rest with')
    // Ensure no lone high surrogate (0xD800-0xDBFF) exists in the injected text.
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(updatedPlan!.text)).toBe(false)
    updatedPlan?.commit()

    // Genuine ENOENT deletion DOES emit the cleared notice.
    memContent = null
    const deletedPlan = await tracker.plan('s-head')
    expect(deletedPlan?.text).toContain('previous department shared memory was cleared')
    deletedPlan?.commit()
    expect(await tracker.plan('s-head')).toBeNull()
  })

  it('injects existing _shared/memory/*.md topic knowledge at session start with budget/index and seeds turn tracker baseline', async () => {
    const root = tempRoot()
    await ensureZtcSharedBotFolder(localBotHomeFilesystem, root)
    const topicsDir = join(root, '_shared', 'memory')
    mkdirSync(topicsDir, { recursive: true })
    writeFileSync(
      join(topicsDir, 'architecture.md'),
      '# Architecture\n\nAll services talk via SQLite WAL + JSON-RPC.\n',
      'utf8'
    )
    writeFileSync(join(topicsDir, 'overflow.md'), 'z'.repeat(9_000), 'utf8')

    const shared = await readZtcSharedRawFiles(localBotHomeFilesystem, root)
    expect((shared.topics ?? []).map((t) => t.name)).toEqual(['architecture.md', 'overflow.md'])

    // Even when MEMORY.md is still factory seed, existing topic files ARE injected at session start!
    const preamble = buildBotPreamble({
      name: 'NewHire',
      agent: 'pelago-direct',
      soul: 'Backend engineer.',
      memory: null,
      shared
    })
    expect(preamble).toContain('### Shared Topic Knowledge')
    expect(preamble).toContain('memory/architecture.md')
    expect(preamble).toContain('All services talk via SQLite WAL + JSON-RPC.')
    expect(preamble).toContain('for the rest when it matters)')

    // Opting out of shared memory suppresses topic knowledge too.
    const optedOut = buildBotPreamble({
      name: 'Isolated',
      agent: 'pelago-direct',
      soul: 'Isolated',
      memory: null,
      shared,
      sharedFlags: { inheritSharedMemory: false }
    })
    expect(optedOut).not.toContain('memory/architecture.md')

    // Turn tracker seeded from delivered topics emits nothing until a topic actually changes.
    const tracker = createZtcSharedTurnTracker(localBotHomeFilesystem, () => null, root)
    tracker.launched('sess-topics', 'bot-1', shared, true)
    expect(await tracker.plan('sess-topics')).toBeNull()

    writeFileSync(
      join(topicsDir, 'architecture.md'),
      '# Architecture\n\nAll services talk via SQLite WAL + JSON-RPC + Model Fabric.\n',
      'utf8'
    )
    const update = await tracker.plan('sess-topics')
    expect(update?.text).toContain('architecture.md')
    expect(update?.text).toContain('Model Fabric')
  })

  it('injects groupMeta.purpose at session start, hot-reloads purpose/terminology updates, resolves locale, and guards cloud connectors', async () => {
    const root = tempRoot()
    await ensureZtcSharedBotFolder(localBotHomeFilesystem, root)
    await writeZtcSharedDefaults(
      { orgTerminology: { preset: 'pragmatic', companyName: 'Pelago Alpha' } },
      localBotHomeFilesystem,
      root
    )

    // 1. Session-start groupMeta.purpose injection
    const preambleStandalone = buildBotPreamble({
      name: 'Ops',
      agent: 'claude',
      soul: 'Ops lead.',
      memory: null,
      groupContext: {
        groupName: 'Release War Room',
        purpose: 'Coordinate v0.1.19 release blockers and cutoffs.',
        kind: 'war_room',
        customKindLabel: null
      },
      cloudCompat: false
    })
    expect(preambleStandalone).toContain('## Channel Purpose (Release War Room · war_room)')
    expect(preambleStandalone).toContain('Coordinate v0.1.19 release blockers and cutoffs.')
    // Standalone mode never instructs bots to run cloud connectors (`pelago/orca slack`/`linear`/`--offer`)
    expect(preambleStandalone).not.toContain(`${BOT_ORCA_CLI} slack`)
    expect(preambleStandalone).not.toContain(`${BOT_ORCA_CLI} linear`)
    expect(preambleStandalone).not.toContain('bot connectors --offer')
    expect(botRulesSections('claude', true).tools).toContain(`${BOT_ORCA_CLI} slack`)
    expect(botRulesSections('claude', false).tools).not.toContain(`${BOT_ORCA_CLI} slack`)

    // 2. Mid-session groupMeta.purpose + orgTerminology hot-reload (including purpose clearing & UI locale switch)
    let livePurpose: string | null = 'Initial channel purpose'
    let activeLocale = 'en'
    const unregister = registerPelagoGroupContextResolver(async () => ({
      groupId: 'grp-1',
      groupName: 'Release War Room',
      purpose: livePurpose,
      kind: 'war_room',
      customKindLabel: null
    }))
    try {
      const initial = await readZtcSharedRawFiles(localBotHomeFilesystem, root)
      const tracker = createZtcSharedTurnTracker(localBotHomeFilesystem, () => null, root, {
        getLocale: () => activeLocale
      })
      const groupMemberSession = 'bot-group-member-grp-1-bot-ops'
      tracker.launched(groupMemberSession, 'bot-ops', initial, true)
      expect(await tracker.plan(groupMemberSession)).toBeNull()

      livePurpose = 'Updated war-room purpose: freeze merges at 18:00 UTC.'
      await writeZtcSharedDefaults(
        { orgTerminology: { preset: 'corporate', companyName: 'Pelago Beta' } },
        localBotHomeFilesystem,
        root
      )
      const plan = await tracker.plan(groupMemberSession)
      expect(plan?.text).toContain('Channel purpose updated')
      expect(plan?.text).toContain('freeze merges at 18:00 UTC')
      expect(plan?.text).toContain('Organization terminology updated (Pelago Beta)')
      expect(plan?.text).toContain('owner=CEO')
      plan?.commit()
      expect(await tracker.plan(groupMemberSession)).toBeNull()

      // Clearing channel purpose (non-null -> null) and switching UI language both emit hot updates!
      livePurpose = null
      activeLocale = 'zh'
      const clearedAndZh = await tracker.plan(groupMemberSession)
      expect(clearedAndZh?.text).toContain('Channel purpose cleared for Release War Room')
      expect(clearedAndZh?.text).toContain('owner=董事长 / CEO')
      clearedAndZh?.commit()
      expect(await tracker.plan(groupMemberSession)).toBeNull()
    } finally {
      unregister()
    }

    // 3. Org roster preamble respects active locale (zh-CN) instead of hardcoded 'en'
    const zhRoster = await buildPelagoOrgRosterSection({
      selfBotId: 'chief-1',
      allBots: [
        {
          id: 'chief-1',
          name: 'Ada',
          hostId: 'local',
          folder: 'ada',
          folderWorkspaceId: 'fw-ada',
          agent: 'pelago-direct',
          avatar: null,
          chatSessionId: null,
          paused: false,
          members: [],
          notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
          slack: null,
          linear: null,
          github: null,
          org: { role: 'chief', managerBotId: null },
          createdAt: 1,
          updatedAt: 1
        }
      ],
      orgTerminology: { preset: 'pragmatic' },
      policy: 'balanced',
      locale: 'zh-CN',
      fs: { readText: async () => null },
      botsRoot: root
    })
    expect(zhRoster).toContain('总裁助理')
    expect(zhRoster).toContain('创始人')
  })

  it('resolves Pelago UI language codes (including system/plugin), decouples injectTeamRoster from dept charter/memory, documents batch dispatch flags, and hot-reloads resumed sessions (P2-47a/b)', async () => {
    const root = tempRoot()
    await ensureZtcSharedBotFolder(localBotHomeFilesystem, root)

    // 1. UI language resolution handles built-in, plugin:<pkg>/<locale>, and 'system' fallback.
    expect(resolveActiveOrgPreambleLocale('zh')).toBe('zh')
    expect(resolveActiveOrgPreambleLocale('zh-Hant')).toBe('zh-Hant')
    expect(resolveActiveOrgPreambleLocale('plugin:pelago.i18n/zh-CN')).toBe('zh-CN')
    expect(resolveActiveOrgPreambleLocale('system')).not.toBe('system')

    // 2. Disabling injectTeamRoster hides full roster/directory/peers while preserving dept charter, dept memory, reporting line, and batch dispatch hints.
    await writeZtcSharedDefaults(
      { injectTeamRoster: false, orgTerminology: { preset: 'pragmatic' } },
      localBotHomeFilesystem,
      root
    )
    await writePelagoDepartmentMemory(
      'dept-eng',
      '- Release freeze is Friday 17:00 UTC',
      localBotHomeFilesystem,
      root
    )
    const makeBot = (
      id: string,
      name: string,
      org: { role: 'chief' | 'lead' | 'member'; managerBotId: string | null; departmentId?: string }
    ) => ({
      id,
      name,
      hostId: 'local' as const,
      folder: id,
      folderWorkspaceId: `fw-${id}`,
      agent: 'pelago-direct' as const,
      avatar: null,
      chatSessionId: null,
      paused: false,
      members: [],
      notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
      slack: null,
      linear: null,
      github: null,
      org,
      createdAt: 1,
      updatedAt: 1
    })
    const chief = makeBot('chief-1', 'Ada', { role: 'chief', managerBotId: null })
    const lead = makeBot('lead-1', 'Lin', {
      role: 'lead',
      managerBotId: 'chief-1',
      departmentId: 'dept-eng'
    })
    const engMember = makeBot('mem-1', 'Kai', {
      role: 'member',
      managerBotId: 'lead-1',
      departmentId: 'dept-eng'
    })
    const peer = makeBot('peer-1', 'Mira', { role: 'member', managerBotId: 'chief-1' })
    const engDept: PelagoDepartmentRecord = {
      deptId: 'dept-eng',
      name: 'Engineering',
      kind: 'department',
      kindLabel: null,
      parentDeptId: null,
      headBotId: 'lead-1',
      linkedGroupId: null,
      autoSyncChannel: false,
      charter: 'Ship reliable releases with full test coverage.',
      accentToken: 'primary',
      sortOrder: 0,
      modelPolicy: null,
      createdAt: 1,
      updatedAt: 1
    }

    const leadSection = await buildZtcTeamRosterSection(
      lead.id,
      [chief, lead, engMember, peer],
      localBotHomeFilesystem,
      root,
      [engDept],
      'en'
    )
    expect(leadSection).not.toBeNull()
    expect(leadSection).toContain('Reports To**: **Ada**')
    expect(leadSection).toContain('Ship reliable releases with full test coverage.')
    expect(leadSection).toContain('Release freeze is Friday 17:00 UTC')
    expect(leadSection).toContain('Your Direct Reports')
    expect(leadSection).toContain('delegation_dispatch')
    // How a batch is handed out stands with the tool, which every manager has in its list.
    expect(DELEGATION_DISPATCH_CARD.model.compactDescription).toContain('`expected_count`')
    expect(leadSection).not.toContain('Peers & Other Teammates')
    expect(leadSection).not.toContain('Mira')
    expect(leadSection).not.toContain('Company Department Directory')

    // External (non-pelago-direct) leads still receive the CLI `--expected-count <N>` batch dispatch hints.
    const externalLead = { ...lead, agent: 'claude' as const }
    const externalLeadSection = await buildZtcTeamRosterSection(
      externalLead.id,
      [chief, externalLead, engMember, peer],
      localBotHomeFilesystem,
      root,
      [engDept],
      'en'
    )
    expect(externalLeadSection).toContain('--expected-count <N>')
    expect(externalLeadSection).toContain('fail_fast_cancel')

    // Flat (non-hierarchy) roster IS suppressed when injectTeamRoster=false.
    const flatMemberA = makeBot('flat-a', 'FlatA', { role: 'member', managerBotId: null })
    const flatMemberB = makeBot('flat-b', 'FlatB', { role: 'member', managerBotId: null })
    expect(
      await buildZtcTeamRosterSection(
        flatMemberA.id,
        [flatMemberA, flatMemberB],
        localBotHomeFilesystem,
        root,
        [],
        'en'
      )
    ).toBeNull()

    // 3. Resumed session (delivered=false) delivers changed shared topics, group purpose, and custom terminology on cold resume.
    const topicsDir = join(root, '_shared', 'memory')
    mkdirSync(topicsDir, { recursive: true })
    writeFileSync(join(topicsDir, 'runbook.md'), '# Runbook\n\nCheck SQLite WAL before deploy.\n', 'utf8')
    await writeZtcSharedDefaults(
      { orgTerminology: { preset: 'corporate', companyName: 'Acme Resume' } },
      localBotHomeFilesystem,
      root
    )
    let resumedPurpose: string | null = 'Handle urgent production hotfixes.'
    const unregister = registerPelagoGroupContextResolver(async () => ({
      groupId: 'grp-resume',
      groupName: 'Hotfix Room',
      purpose: resumedPurpose,
      kind: 'war_room',
      customKindLabel: null
    }))
    try {
      const tracker = createZtcSharedTurnTracker(localBotHomeFilesystem, () => null, root, {
        getLocale: () => 'en'
      })
      const sessionId = 'bot-group-member-grp-resume-bot-1'
      tracker.launched(sessionId, 'bot-1', null, false)
      const firstResumedPlan = await tracker.plan(sessionId)
      expect(firstResumedPlan).not.toBeNull()
      expect(firstResumedPlan?.text).toContain('runbook.md')
      expect(firstResumedPlan?.text).toContain('Handle urgent production hotfixes.')
      expect(firstResumedPlan?.text).toContain('Organization terminology updated (Acme Resume)')
      firstResumedPlan?.commit()

      // In-process reconnect with delivered=false preserves prior baseline and still detects subsequent clearing.
      resumedPurpose = null
      tracker.launched(sessionId, 'bot-1', null, false)
      const secondResumedPlan = await tracker.plan(sessionId)
      expect(secondResumedPlan?.text).toContain('Channel purpose cleared for Hotfix Room')
      secondResumedPlan?.commit()
      expect(await tracker.plan(sessionId)).toBeNull()
    } finally {
      unregister()
    }
  })

  it('[C-17] upgrades untouched default English SOUL.md seed to Chinese on locale=zh read without overwriting user edits', async () => {
    const root = tempRoot()
    // Simulate earlier initialization without locale (seeds English defaults on disk).
    await ensureZtcSharedBotFolder(localBotHomeFilesystem, root)

    const zhSnap = await readZtcSharedSnapshot(localBotHomeFilesystem, root, 'zh-CN')
    expect(zhSnap.soul).toContain('团队共享指令')
    expect(zhSnap.memory).toContain('团队共享记忆')

    // Subsequent save using returned soulSignature succeeds cleanly (no conflict with disk).
    const saved = await writeZtcSharedSoul(
      '# Custom Company Policy\n\nNever overwrite me.',
      zhSnap.soulSignature,
      localBotHomeFilesystem,
      root
    )
    expect(saved.ok).toBe(true)

    // User-edited SOUL.md is preserved even if locale changes later.
    const enSnap = await readZtcSharedSnapshot(localBotHomeFilesystem, root, 'en')
    expect(enSnap.soul).toContain('Never overwrite me.')
  })

  it('[R1-08] removes orchestration send shell CLI guidance for pelago-direct preambles and rosters while preserving CLI guidance for external agents', async () => {
    const root = tempRoot()
    const directPreamble = buildBotPreamble({
      name: 'DirectMember',
      agent: 'pelago-direct',
      soul: 'You write clean technical specs.',
      memory: null
    })
    expect(directPreamble).toContain('teammate_send')
    expect(directPreamble).toContain('NEVER invoke `run_shell` with')
    expect(directPreamble).not.toContain('orchestration send --to bot:')

    const cliPreamble = buildBotPreamble({
      name: 'ClaudeMember',
      agent: 'claude',
      soul: 'You write clean technical specs.',
      memory: null
    })
    expect(cliPreamble).toContain(`${BOT_ORCA_CLI} orchestration send --to bot:`)

    const makeTeamBot = (
      id: string,
      name: string,
      agent: 'pelago-direct' | 'claude',
      role: 'chief' | 'lead' | 'member',
      managerBotId: string | null = null
    ) => ({
      id,
      name,
      folder: id,
      slug: id,
      description: `${name} role`,
      agent,
      paused: false,
      home: `/tmp/${id}`,
      members: [],
      slack: null,
      linear: null,
      github: null,
      chatSessionId: `sess-${id}`,
      org: { role, managerBotId },
      createdAt: 1,
      updatedAt: 1
    })

    const directChief = makeTeamBot('chief-d', 'DirectChief', 'pelago-direct', 'chief', null)
    const directMember = makeTeamBot('mem-d', 'DirectMember', 'pelago-direct', 'member', 'chief-d')
    const directPeer = makeTeamBot('peer-d', 'DirectPeer', 'pelago-direct', 'member', 'chief-d')
    const flatA = makeTeamBot('flat-a', 'FlatA', 'pelago-direct', 'member', null)
    const flatB = makeTeamBot('flat-b', 'FlatB', 'pelago-direct', 'member', null)
    const cliPeer = makeTeamBot('cli-a', 'CliA', 'claude', 'member', null)

    for (const locale of ['en', 'zh-CN'] as const) {
      const hierarchySection = await buildPelagoOrgRosterSection({
        selfBotId: directMember.id,
        allBots: [directChief, directMember, directPeer] as never,
        departments: [],
        locale,
        policy: 'balanced',
        fs: localBotHomeFilesystem,
        botsRoot: root
      })
      expect(hierarchySection).not.toBeNull()
      expect(hierarchySection).not.toContain('orchestration send --to bot:')

      const flatSection = await buildPelagoOrgRosterSection({
        selfBotId: flatA.id,
        allBots: [flatA, flatB] as never,
        departments: [],
        locale,
        policy: 'balanced',
        fs: localBotHomeFilesystem,
        botsRoot: root
      })
      expect(flatSection).not.toBeNull()
      expect(flatSection).toContain('teammate_send')
      expect(flatSection).not.toContain('orchestration send --to bot:')
    }

    const cliFlatSection = await buildPelagoOrgRosterSection({
      selfBotId: cliPeer.id,
      allBots: [cliPeer, flatB] as never,
      departments: [],
      locale: 'en',
      policy: 'balanced',
      fs: localBotHomeFilesystem,
      botsRoot: root
    })
    expect(cliFlatSection).toContain('orchestration send --to bot:')
  })

  it('delivers T0 -> T1 shared brain and department charter/memory diffs when resuming a Tier 1 pooled claude handle after opencode', async () => {
    const root = tempRoot()
    await ensureZtcSharedBotFolder(localBotHomeFilesystem, root)
    const memoryRecord = createBotMemoryRecord(localBotHomeFilesystem)
    await writeZtcSharedSoul('# Shared Instructions\n\nT0 shared rule.', undefined, localBotHomeFilesystem, root)
    await addZtcSharedMemoryFact(
      memoryRecord,
      { text: 'T0 shared fact', sourceLabel: 'Owner', by: { kind: 'bot', sessionId: 's-seed' } },
      localBotHomeFilesystem,
      root
    )
    let currentCharter = 'T0 charter: review every migration.'
    await writePelagoDepartmentMemory('dept-eng', '- T0 dept rule', localBotHomeFilesystem, root)
    const listDepartments = async (): Promise<readonly PelagoDepartmentRecord[]> => [
      {
        deptId: 'dept-eng',
        name: 'Engineering',
        kind: 'department',
        kindLabel: null,
        parentDeptId: null,
        headBotId: null,
        linkedGroupId: null,
        autoSyncChannel: false,
        charter: currentCharter,
        accentToken: 'primary',
        sortOrder: 0,
        modelPolicy: null,
        createdAt: 1,
        updatedAt: 1
      }
    ]

    const tracker = createZtcSharedTurnTracker(
      localBotHomeFilesystem,
      () => ({ inheritSharedSoul: true, inheritSharedMemory: true, org: { departmentId: 'dept-eng' } }),
      root,
      { listDepartments }
    )
    const sharedT0 = await readZtcSharedRawFiles(localBotHomeFilesystem, root)

    // 1. Claude launches fresh at T0 (delivered = true) and resolves baseline.
    tracker.launched('sess-tier1', 'bot-eng', sharedT0, true, 'claude')
    expect(await tracker.plan('sess-tier1')).toBeNull()

    // 2. Shared brain + department charter/memory mutate to T1 before switching to opencode.
    await writeZtcSharedSoul('# Shared Instructions\n\nT1 shared rule.', undefined, localBotHomeFilesystem, root)
    await addZtcSharedMemoryFact(
      memoryRecord,
      { text: 'T1 shared fact', sourceLabel: 'OpsBot', by: { kind: 'bot', sessionId: 's-ops' } },
      localBotHomeFilesystem,
      root
    )
    currentCharter = 'T1 charter: require dual approval for production.'
    await writePelagoDepartmentMemory(
      'dept-eng',
      '- T0 dept rule\n- T1 dept incident channel: #eng-p0',
      localBotHomeFilesystem,
      root
    )
    const sharedT1 = await readZtcSharedRawFiles(localBotHomeFilesystem, root)

    // 3. Opencode launches with instructionsEachStart=true (delivered = true) at T1 -> sees no diff.
    tracker.launched('sess-tier1', 'bot-eng', sharedT1, true, 'opencode')
    expect(await tracker.plan('sess-tier1')).toBeNull()

    // 4. Switch back to Tier 1 pooled claude handle (delivered = false): claude still only had T0!
    tracker.launched('sess-tier1', 'bot-eng', sharedT1, false, 'claude')
    const resumedPlan = await tracker.plan('sess-tier1')
    expect(resumedPlan).not.toBeNull()
    expect(resumedPlan?.text).toContain('T1 shared rule.')
    expect(resumedPlan?.text).toContain('T1 shared fact')
    expect(resumedPlan?.text).toContain('T1 charter: require dual approval for production.')
    expect(resumedPlan?.text).toContain('T1 dept incident channel: #eng-p0')

    // 5. After commit, normal keep-alive turns and same-provider warm resumes emit zero duplicate spam.
    resumedPlan?.commit()
    expect(await tracker.plan('sess-tier1')).toBeNull()
    tracker.launched('sess-tier1', 'bot-eng', sharedT1, false, 'claude')
    expect(await tracker.plan('sess-tier1')).toBeNull()

    // 6. Without handleKey (legacy 4-arg caller), an intervening delivered=true also invalidates stale resume baseline.
    tracker.launched('sess-legacy', 'bot-eng', sharedT1, true)
    expect(await tracker.plan('sess-legacy')).toBeNull()
    await writeZtcSharedSoul('# Shared Instructions\n\nT2 shared rule.', undefined, localBotHomeFilesystem, root)
    currentCharter = 'T2 charter: freeze deploys before release.'
    const sharedT2 = await readZtcSharedRawFiles(localBotHomeFilesystem, root)
    tracker.launched('sess-legacy', 'bot-eng', sharedT2, true)
    tracker.launched('sess-legacy', 'bot-eng', sharedT2, false)
    const legacyResumed = await tracker.plan('sess-legacy')
    expect(legacyResumed?.text).toContain('T2 shared rule.')
    expect(legacyResumed?.text).toContain('T2 charter: freeze deploys before release.')
  })
})
