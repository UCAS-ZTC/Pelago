// Permanent regression fence for Issues 5a (no `undefined` CLI prefix), 3 (configured first-run), and 5b (role-tiered prompts).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot, BotAgent } from '../../shared/bot-types'
import { starterSoul } from '../../shared/bot-soul'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import { BOT_ORCA_CLI } from './bot-cli-command'
import {
  BOT_CONFIGURED_FIRST_RUN_RULES,
  BOT_FIRST_RUN_RULES,
  isConfiguredFirstRunBot,
  resolveBotFirstRunRules
} from './bot-first-run-rules'
import {
  botRulesSections,
  botSessionPreamble,
  buildBotPreamble,
  resolveBotPromptOrgTier,
  type BotPromptOrgTier
} from './bot-preamble'
import { createBotTurnContext } from './bot-turn-context'
import { buildPelagoOrgRosterSection } from './ztc-shared/pelago-org-preamble'

const FORBIDDEN_UNDEFINED_PATTERNS = [
  'undefined bot',
  'undefined event',
  'undefined orchestration',
  'undefined linear',
  'undefined slack',
  'undefined repo',
  'undefined worktree',
  'undefined automations',
  'undefined webhooks',
  'undefined skills',
  '`undefined '
] as const

const ALL_TEST_AGENTS: readonly BotAgent[] = [
  'pelago-direct',
  'antigravity',
  'claude',
  'codex',
  'opencode'
]

const ALL_ORG_TIERS: readonly BotPromptOrgTier[] = ['flat', 'chief', 'lead', 'member']

function assertNoUndefinedCliPrefix(text: string, label: string): void {
  for (const pattern of FORBIDDEN_UNDEFINED_PATTERNS) {
    expect(text, `${label} must not contain "${pattern}"`).not.toContain(pattern)
  }
}

function makeBot(
  id: string,
  name: string,
  agent: BotAgent,
  org?: Bot['org'],
  extra?: Partial<Bot>
): Bot {
  return {
    id,
    name,
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent,
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: `sess-${id}`,
    ...(org ? { org } : {}),
    createdAt: 1,
    updatedAt: 1,
    ...extra
  }
}

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-prompt-fence-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Issue 5a fence: zero undefined CLI command prefixes in bot system prompts', () => {
  it('initializes BOT_ORCA_CLI cleanly even when ztc-shared modules load before bot-preamble', async () => {
    expect(typeof BOT_ORCA_CLI).toBe('string')
    expect(BOT_ORCA_CLI.length).toBeGreaterThan(0)
    expect(BOT_ORCA_CLI).not.toContain('undefined')

    vi.resetModules()
    const topicsMod = await import('./ztc-shared/ztc-shared-topics-preamble')
    const turnSyncMod = await import('./ztc-shared/ztc-shared-turn-sync')
    const orgHintsMod = await import('./ztc-shared/pelago-org-command-hints')
    const preambleMod = await import('./bot-preamble')

    for (const line of [
      ...topicsMod.ZTC_SHARED_BOT_TOOL_LINES,
      ...topicsMod.ZTC_SHARED_BOT_RULE_LINES,
      ...turnSyncMod.ZTC_SHARED_BOT_TOOL_LINES,
      ...turnSyncMod.ZTC_SHARED_BOT_RULE_LINES
    ]) {
      assertNoUndefinedCliPrefix(line, 'top-level shared lines')
    }
    expect(preambleMod.BOT_ORCA_CLI).toBe(BOT_ORCA_CLI)
    assertNoUndefinedCliPrefix(orgHintsMod.buildIsolatedCodeChangesHint(false), 'isolated code hint')
  })

  it('never renders undefined prefixes across all agents, cloudCompat flags, org tiers, session preambles, and org rosters', async () => {
    const root = makeTempDir()
    const dept: PelagoDepartmentRecord = {
      deptId: 'dept-eng',
      name: 'Engineering',
      kind: 'department',
      kindLabel: null,
      parentDeptId: null,
      headBotId: 'lead-1',
      linkedGroupId: null,
      autoSyncChannel: false,
      charter: 'Ship high-quality code.',
      accentToken: 'primary',
      sortOrder: 0,
      modelPolicy: null,
      createdAt: 1,
      updatedAt: 1
    }
    const memFs = {
      readText: async (path: string) =>
        path.endsWith('SOUL.md') ? '# Role\n\nHandle assigned duties cleanly.' : null
    }

    for (const agent of ALL_TEST_AGENTS) {
      for (const cloudCompat of [false, true]) {
        for (const orgTier of ALL_ORG_TIERS) {
          const sections = botRulesSections(agent, cloudCompat, orgTier)
          assertNoUndefinedCliPrefix(
            sections.block,
            `botRulesSections(${agent}, ${cloudCompat}, ${orgTier})`
          )

          const preamble = buildBotPreamble({
            name: 'ChiefOfStaff',
            agent,
            soul: '# Chief\n\nCoordinate the company.',
            memory: '- 2026-12-27 Keep reports concise.',
            cloudCompat,
            orgTier
          })
          assertNoUndefinedCliPrefix(
            preamble,
            `buildBotPreamble(${agent}, ${cloudCompat}, ${orgTier})`
          )
        }
      }

      const chief = makeBot('chief-1', 'Chief', agent, { role: 'chief', managerBotId: null })
      const lead = makeBot('lead-1', 'Lead', agent, {
        role: 'lead',
        managerBotId: 'chief-1',
        departmentId: 'dept-eng'
      })
      const member = makeBot('mem-1', 'Member', agent, {
        role: 'member',
        managerBotId: 'lead-1',
        departmentId: 'dept-eng'
      })

      const sessionPreamble = await botSessionPreamble(
        [chief],
        {
          sessionId: 'sess-chief-1',
          workspaceId: `folder:${chief.folderWorkspaceId}`,
          launchDirectory: root,
          provider: agent
        },
        memFs
      )
      expect(sessionPreamble).not.toBeNull()
      assertNoUndefinedCliPrefix(sessionPreamble!, `botSessionPreamble(${agent})`)

      for (const selfBot of [chief, lead, member]) {
        const roster = await buildPelagoOrgRosterSection({
          selfBotId: selfBot.id,
          sessionAgent: agent,
          allBots: [chief, lead, member],
          departments: [dept],
          policy: 'balanced',
          locale: 'zh-CN',
          fs: memFs,
          botsRoot: root
        })
        expect(roster).not.toBeNull()
        assertNoUndefinedCliPrefix(roster!, `buildPelagoOrgRosterSection(${agent}, ${selfBot.id})`)
      }
    }
  })
})

describe('Issue 3 fence: Chief of Staff & configured employee Turn 1 initialization', () => {
  it('applies configured-role Turn 1 rules to chief, lead, department-assigned, and custom-SOUL bots while keeping minimalist greeting for blank starters', () => {
    const blankStarter = makeBot('blank-1', 'New bot', 'antigravity', {
      role: 'member',
      managerBotId: 'chief-1'
    })
    const blankSoul = starterSoul('New bot')
    expect(isConfiguredFirstRunBot(blankStarter, blankSoul)).toBe(false)
    expect(resolveBotFirstRunRules(blankStarter, blankSoul, 'en')).toBe(BOT_FIRST_RUN_RULES)
    expect(resolveBotFirstRunRules(blankStarter, blankSoul, 'zh')).toContain('in simplified Chinese, in one short sentence')
    expect(resolveBotFirstRunRules(blankStarter, blankSoul, 'zh-Hant')).toContain('想讓我先做點什麼')
    expect(resolveBotFirstRunRules(blankStarter, blankSoul, 'ja')).toContain('in Japanese, in one short sentence')
    expect(BOT_FIRST_RUN_RULES).toContain('run no commands and read nothing')

    const chief = makeBot('chief-1', 'Chief of Staff', 'antigravity', {
      role: 'chief',
      managerBotId: null
    })
    const lead = makeBot('lead-1', 'Eng Lead', 'antigravity', {
      role: 'lead',
      managerBotId: 'chief-1'
    })
    const deptMember = makeBot('mem-dept', 'Analyst', 'antigravity', {
      role: 'member',
      departmentId: 'dept-research'
    })
    const customSoulMember = makeBot('mem-custom', 'Helper', 'antigravity')
    const customSoul = '# Helper\n\nYou triage customer bug reports and draft root-cause briefs.'

    for (const [bot, soul] of [
      [chief, blankSoul],
      [lead, blankSoul],
      [deptMember, blankSoul],
      [customSoulMember, customSoul]
    ] as const) {
      expect(isConfiguredFirstRunBot(bot, soul)).toBe(true)
      const rules = resolveBotFirstRunRules(bot, soul, 'en')
      expect(rules).toBe(BOT_CONFIGURED_FIRST_RUN_RULES)
      expect(rules).not.toContain('run no commands and read nothing')
      expect(rules).toContain('2-3 concrete, immediately actionable next steps')
      assertNoUndefinedCliPrefix(rules, 'configured first-run rules')
    }
  })

  it('passes SOUL.md to firstRun.rules on both launchUpdate (Turn 1) and plan', async () => {
    const seenSouls: (string | null | undefined)[] = []
    const soulText = '# Chief of Staff\n\nYou coordinate all company departments.'
    const fakeFs = {
      readText: async (path: string) => (path.endsWith('SOUL.md') ? soulText : null),
      replaceText: async () => true,
      writeText: async () => true
    }
    const ctx = createBotTurnContext(fakeFs, {
      rules: (_botId, _sessionId, soul) => {
        seenSouls.push(soul)
        return resolveBotFirstRunRules({ org: { role: 'member' } }, soul)
      },
      ownerTurnEnded: () => {}
    })
    ctx.launched(
      'sess-1',
      'bot-1',
      '/tmp/bot-1',
      { soul: soulText, memory: null },
      true,
      { block: 'b', name: 'Chief', delivered: true, recorded: null, rebuilt: false }
    )
    const launchPlan = await ctx.launchUpdate!(
      'sess-1',
      { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Hello' }] },
      null
    )
    expect(launchPlan?.text).toContain('## First run (Configured Role)')
    expect(seenSouls).toEqual([soulText])

    const nextPlan = await ctx.plan(
      'sess-1',
      { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Status?' }] },
      null
    )
    expect(nextPlan?.text).toContain('## First run (Configured Role)')
    expect(seenSouls).toEqual([soulText, soulText])
  })
})

describe('Issue 5b fence: role-tiered prompt assembly strips conflicting legacy rules', () => {
  it('resolves flat vs role-tiered org modes accurately', () => {
    const solo = makeBot('solo', 'Solo', 'claude')
    expect(resolveBotPromptOrgTier(solo, [solo], [])).toBe('flat')

    const chief = makeBot('chief', 'Chief', 'antigravity', { role: 'chief' })
    const lead = makeBot('lead', 'Lead', 'antigravity', { role: 'lead', managerBotId: 'chief' })
    const member = makeBot('mem', 'Member', 'antigravity', {
      role: 'member',
      managerBotId: 'lead'
    })
    const all = [chief, lead, member]
    expect(resolveBotPromptOrgTier(chief, all, [])).toBe('chief')
    expect(resolveBotPromptOrgTier(lead, all, [])).toBe('lead')
    expect(resolveBotPromptOrgTier(member, all, [])).toBe('member')
  })

  it('strips legacy single-bot item/offer clutter in hierarchy mode and scopes governance by role tier', async () => {
    const chiefExt = botRulesSections('antigravity', false, 'chief')
    const leadExt = botRulesSections('antigravity', false, 'lead')
    const memberExt = botRulesSections('antigravity', false, 'member')
    const memberDirect = botRulesSections('pelago-direct', false, 'member')
    // What a post may change stands with its place in the company, once.
    const company = [
      makeBot('c', 'Chief', 'antigravity', { role: 'chief' }),
      makeBot('l', 'Lead', 'antigravity', { role: 'lead', managerBotId: 'c', departmentId: 'ops' }),
      makeBot('m', 'Member', 'antigravity', { role: 'member', managerBotId: 'l', departmentId: 'ops' })
    ]
    const placeOf = (selfBotId: string): Promise<string | null> =>
      buildPelagoOrgRosterSection({
        selfBotId,
        allBots: company,
        departments: [{ deptId: 'ops', name: 'Ops', headBotId: 'l', parentDeptId: null, charter: null } as never],
        policy: 'balanced',
        fs: { readText: async () => null },
        botsRoot: '/virtual-bots'
      })

    for (const sec of [chiefExt, leadExt, memberExt, memberDirect]) {
      expect(sec.tools).not.toContain('bot item list')
      expect(sec.rules).not.toContain('bot item comment <n>')
      expect(sec.rules).not.toContain('bot item set <n> --status needs-you')
    }

    // Chief gets full org, shared hub, departments, and governed subordinate creation.
    const [chiefPlace, leadPlace] = await Promise.all(['c', 'l'].map(placeOf))
    expect(chiefPlace).toContain('bot shared-soul get|set')
    expect(chiefPlace).toContain('bot shared-defaults get|set')
    expect(chiefPlace).toContain('bot create --name')
    expect(chiefExt.rules).toContain('bot dispatch')

    // Lead gets department/subtree governance without global shared-hub admin commands.
    expect(leadPlace).toContain('bot dept memory-get|memory-set')
    expect(leadPlace).toContain('bot configure')
    expect(`${leadExt.tools}${leadPlace}`).not.toContain('bot shared-soul')
    expect(`${leadExt.tools}${leadPlace}`).not.toContain('bot shared-defaults')

    // Member gets concise execution & upward reporting without Chief/Lead administration clutter.
    expect(memberExt.tools).toContain('bot report')
    expect(memberExt.tools).toContain('bot escalate')
    expect(memberExt.tools).not.toContain('bot shared-soul set')
    expect(memberExt.tools).not.toContain('bot configure')
    expect(memberExt.tools).not.toContain('bot create --offer')
    expect(memberExt.tools).not.toContain('bot create --name')

    // Pelago Direct member uses native upward reporting & peer tools without delegation_dispatch.
    expect(memberDirect.rules).toContain('delegation_report')
    expect(memberDirect.tools).not.toContain('delegation_dispatch')
    expect(memberDirect.rules).not.toContain('delegation_dispatch')
  })

  it('surfaces Chief/Lead subordinate R/W commands and live permission matrix summary without undefined prefixes', async () => {
    const root = makeTempDir()
    const memFs = { readText: async () => '# Role\n\nHandle assigned duties.' }
    const chiefDirect = makeBot('chief-d', 'ChiefDirect', 'pelago-direct', { role: 'chief' })
    const leadCli = makeBot('lead-c', 'LeadCli', 'antigravity', {
      role: 'lead',
      managerBotId: 'chief-d'
    })
    const memberDirect = makeBot('mem-d', 'MemberDirect', 'pelago-direct', {
      role: 'member',
      managerBotId: 'lead-c'
    })
    const allBots = [chiefDirect, leadCli, memberDirect]

    const chiefRoster = await buildPelagoOrgRosterSection({
      selfBotId: chiefDirect.id,
      sessionAgent: 'pelago-direct',
      allBots,
      policy: 'balanced',
      fs: memFs,
      botsRoot: root
    })
    expect(chiefRoster).not.toBeNull()
    assertNoUndefinedCliPrefix(chiefRoster!, 'chief pelago-direct roster')
    expect(chiefRoster).toContain('subordinate_inspect')
    expect(chiefRoster).toContain('subordinate_write')
    expect(chiefRoster).toContain('governance_matrix')
    expect(chiefRoster).toContain('Live Permission Matrix')
    expect(chiefRoster).toContain('staged_approval')
    expect(chiefRoster).toContain('subordinate.soul.write')
    expect(chiefRoster).toContain('direct (subordinate.inspect')

    const leadRoster = await buildPelagoOrgRosterSection({
      selfBotId: leadCli.id,
      sessionAgent: 'antigravity',
      allBots,
      policy: 'balanced',
      fs: memFs,
      botsRoot: root
    })
    expect(leadRoster).not.toBeNull()
    assertNoUndefinedCliPrefix(leadRoster!, 'lead antigravity roster')
    expect(leadRoster).toContain('bot inspect --bot <subordinate>')
    expect(leadRoster).toContain('bot configure --bot <subordinate>')
    expect(leadRoster).toContain('bot memory-write')
    expect(leadRoster).toContain('bot skill-write')
    expect(leadRoster).toContain('bot governance matrix')
    expect(leadRoster).toContain('staged_approval')

    const memberRoster = await buildPelagoOrgRosterSection({
      selfBotId: memberDirect.id,
      sessionAgent: 'pelago-direct',
      allBots,
      policy: 'balanced',
      fs: memFs,
      botsRoot: root
    })
    expect(memberRoster).not.toBeNull()
    assertNoUndefinedCliPrefix(memberRoster!, 'member pelago-direct roster')
    expect(memberRoster).not.toContain('subordinate_write')
    expect(memberRoster).not.toContain('bot memory-write')
    expect(memberRoster).not.toContain('bot skill-write')
    expect(memberRoster).not.toContain('Live Permission Matrix')
  })
})
