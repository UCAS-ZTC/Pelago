// Full 3-engine (Pelago Direct, Antigravity, Codex) command-tier, strict-parser, attack-fence,
// and combined shell-gate + RPC-governance table tests for company-settings commands.
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type * as ZtcSharedDefaultsModule from '../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { lookAroundShellDecision } from '../bots/bot-look-around-policy'
import { authorizePelagoGovernance } from '../bots/pelago-org/pelago-governance-runtime-auth'
import { textFileRefusal } from '../pelago-direct/pelago-direct-bot-text-file'
import { matterScopeForRequest } from '../pelago-direct/pelago-direct-matter-scope.test-fixture'
import { classifyDirectToolPolicy } from '../pelago-direct/pelago-direct-tool-policy'
import {
  clearTurnExternalReadsForTests,
  markTurnReadExternalContent,
  noteSessionTurn
} from '../pelago-direct/pelago-direct-turn-external-reads'
import { attachBotCliAuthToContext } from '../runtime/rpc/server/bot-cli-auth-tokens'
import { createEngineBench, type EngineBench, type Outcome } from './employee-engines.test-fixture'

const authMocks = vi.hoisted(() => ({
  policy: 'balanced' as PelagoGovernancePolicy,
  turnFor: 'owner' as 'owner' | 'someone_else' | 'none'
}))

vi.mock('../bots/bot-turn-for', () => ({
  sameSession: (a: string, b: string) => a === b,
  botTurnFor: vi.fn(async () => authMocks.turnFor)
}))
vi.mock('../bots/ztc-shared/ztc-shared-defaults-and-skills', async (importOriginal) => {
  const actual = await importOriginal<typeof ZtcSharedDefaultsModule>()
  return {
    ...actual,
    readZtcSharedDefaults: async () => ({
      ...(await actual.readZtcSharedDefaults().catch(() => ({}))),
      governancePolicy: authMocks.policy
    })
  }
})

let bench: EngineBench
let escapeLink: string

const COMPANY_SETTINGS_COMMANDS = [
  { key: 'bot create', action: 'bot.create' as const, cmd: 'pelago bot create --name XiaoWang --purpose "负责日常运营" --dept ops --role member --json' },
  { key: 'bot org assign', action: 'bot.org.assign' as const, targetBotId: 'ops-1', cmd: 'pelago bot org assign --bot ops-1 --manager lead-1 --title "运营专员" --json' },
  { key: 'bot dept create', action: 'department.upsert' as const, cmd: 'pelago bot dept create --name "运营部" --head lead-1 --charter "负责门店运营" --json' },
  { key: 'bot dept update', action: 'department.upsert' as const, cmd: 'pelago bot dept update --dept ops --name "大运营部" --charter "更新职责" --json' },
  { key: 'bot dept delete', action: 'department.delete' as const, cmd: 'pelago bot dept delete --dept ops --reason "部门合并" --json' },
  { key: 'bot dept assign', action: 'department.assign' as const, cmd: 'pelago bot dept assign --dept ops --bots ops-1 --follow-line true --json' },
  { key: 'bot dept sync-channel', action: 'department.upsert' as const, cmd: 'pelago bot dept sync-channel --dept ops --json' },
  { key: 'bot dept memory-forget', action: 'department.memory.set' as const, targetDepartmentId: 'dept-ops', isDailyNote: true, cmd: 'pelago bot dept memory-forget --dept ops --fact "旧排班规则" --reason "已更新" --json' },
  { key: 'bot shared-soul set', action: 'shared_soul.set' as const, cmd: 'pelago bot shared-soul set --text "回复前先核对数字" --reason "统一规范" --json' },
  { key: 'bot shared-soul set (--text-file)', action: 'shared_soul.set' as const, cmd: 'pelago bot shared-soul set --text-file notes.md --reason "同步公司守则" --json' },
  { key: 'bot shared-defaults set', action: 'shared_defaults.set' as const, cmd: 'pelago bot shared-defaults set --agent codex --chief-group-triage true --reason "统一设置" --json' },
  { key: 'bot shared-soul set (--dry-run)', action: 'shared_soul.set' as const, cmd: 'pelago bot shared-soul set --append "回复前先核对数字" --dry-run' },
  { key: 'bot shared-defaults set (lists)', action: 'shared_defaults.set' as const, cmd: 'pelago bot shared-defaults set --web-allow none --web-block ads.example,bad.example --combat-memory true --combat-memory-daytime false --terms corporate --skill-projects "Shop, Blog" --dry-run --json' },
  { key: 'bot shared-skills add', action: 'shared_skill.edit' as const, cmd: 'pelago bot shared-skills add --source drafts/daily-report --name daily-report --replace --dry-run --reason "统一日报" --json' },
  { key: 'bot shared-skills remove', action: 'shared_skill.edit' as const, cmd: 'pelago bot shared-skills remove daily-report --reason "不再使用" --json' },
  { key: 'bot shared-memory topic-delete', action: 'shared_memory.edit' as const, removesSharedMemory: true, cmd: 'pelago bot shared-memory topic-delete ops-notes.md --reason "已归档" --json' },
  { key: 'bot shared-memory forget', action: 'shared_memory.edit' as const, removesSharedMemory: true, cmd: 'pelago bot shared-memory forget --fact "别人写的旧共享记忆" --json' },
  { key: 'bot shared-memory undo', action: 'shared_memory.undo' as const, cmd: 'pelago bot shared-memory undo --id hist-1 --reason "撤回变更" --json' },
  { key: 'bot configure', action: 'bot.configure' as const, targetBotId: 'ops-1', touchesSoul: true, touchesDescription: true, touchesDefaultModel: true, cmd: 'pelago bot configure ops-1 --soul "新职责" --description "运营专员" --model gpt-5 --reason "调整配置" --json' },
  { key: 'bot configure (--soul-file)', action: 'bot.configure' as const, targetBotId: 'ops-1', touchesSoul: true, cmd: 'pelago bot configure ops-1 --soul-file notes.md --reason "更新人设" --json' }
] as const

beforeAll(async () => {
  bench = await createEngineBench()
  await mkdir(join(bench.home, 'sub'), { recursive: true })
  await writeFile(join(bench.home, 'notes.md'), '# Company guidelines\nVerify every metric.\n')
  escapeLink = join(bench.home, 'escape-soul.md')
  await symlink(join(bench.root, 'outside.txt'), escapeLink)
})

beforeEach(() => {
  bench.setPolicy('balanced')
  bench.setApprove(true)
  bench.setOwner(true)
  bench.sheets.length = 0
  authMocks.policy = 'balanced'
  authMocks.turnFor = 'owner'
  clearTurnExternalReadsForTests()
})

afterAll(() => bench.dispose())

const runDirect = (command: string): Promise<Outcome> => bench.askDirect('run_shell', { command })
const runAntigravity = (command: string): Promise<Outcome> =>
  bench.askAcp({
    kind: 'execute',
    title: command,
    rawInput: { CommandLine: command, WaitMsBeforeAsync: 10_000 }
  })
const runCodex = (command: string): Promise<Outcome> =>
  bench.askCodex(
    { type: 'commandExecution', status: 'inProgress' },
    {
      method: 'item/commandExecution/requestApproval',
      params: { command: `/bin/bash -lc '${command}'`, cwd: bench.home }
    }
  )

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

describe('Company-settings CLI commands across all 3 engines (Direct, Antigravity, Codex)', () => {
  it('passes cleanly in balanced & autonomous, asks in approval, blocks in non-owner & look-around across all 3 engines', async () => {
    for (const entry of COMPANY_SETTINGS_COMMANDS) {
      for (const policy of ['balanced', 'autonomous'] as const) {
        bench.setPolicy(policy)
        expect(await runDirect(entry.cmd), `direct ${policy}: ${entry.key}`).toBe('runs')
        expect(await runAntigravity(entry.cmd), `agy ${policy}: ${entry.key}`).toBe('runs')
        expect(await runCodex(entry.cmd), `codex ${policy}: ${entry.key}`).toBe('runs')
      }
      expect(bench.sheets).toHaveLength(0)

      // Strict (approval) mode stays unchanged: every engine still asks.
      bench.setPolicy('approval')
      expect(await runDirect(entry.cmd), `direct approval: ${entry.key}`).toBe('sheet')
      expect(await runAntigravity(entry.cmd), `agy approval: ${entry.key}`).toBe('sheet')
      expect(await runCodex(entry.cmd), `codex approval: ${entry.key}`).toBe('sheet')
      bench.sheets.length = 0

      // Non-owner turns never auto-allow.
      bench.setPolicy('balanced')
      bench.setOwner(false)
      expect(await runDirect(entry.cmd), `direct non-owner: ${entry.key}`).toBe('refused')
      expect(await runAntigravity(entry.cmd), `agy non-owner: ${entry.key}`).toBe('chat')
      expect(await runCodex(entry.cmd), `codex non-owner: ${entry.key}`).toBe('chat')
      bench.setOwner(true)

      // Look-around mode stays read-only across Direct and external engines.
      expect(
        classifyDirectToolPolicy(
          'run_shell',
          { command: entry.cmd },
          {
            permissionMode: 'ask',
            interactionMode: 'default',
            readOnlyMode: 'look-around',
            alwaysAllowed: new Set(),
            launchDirectory: bench.home,
            isBotSession: true,
            actsForOwner: true
          }
        ).decision,
        `direct look-around: ${entry.key}`
      ).toBe('deny')
      expect(
        lookAroundShellDecision(entry.cmd, ['bash', 'powershell']).decision,
        `other-engine look-around: ${entry.key}`
      ).toBe('deny')
    }
  })

  it('combined end-to-end table: command x 3 engines x {chief, lead, member, no-identity} x {balanced, autonomous, approval} x 4 contexts never asks twice', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const lead = makeBot('lead-1', 'EngLead', { role: 'lead', managerBotId: 'chief', departmentId: 'dept-eng' })
    const member = makeBot('member-1', 'RegularMember', { role: 'member', managerBotId: 'lead-1', departmentId: 'dept-eng' })
    const opsTarget = makeBot('ops-1', 'OpsMember', { role: 'member', managerBotId: 'chief', departmentId: 'dept-ops' })
    const bots = [chief, lead, member, opsTarget]
    const departments = [
      { deptId: 'dept-eng', name: 'Engineering', headBotId: 'lead-1' },
      { deptId: 'dept-ops', name: 'Ops', headBotId: null }
    ]

    const engines = [
      ['direct', runDirect],
      ['antigravity', runAntigravity],
      ['codex', runCodex]
    ] as const
    const actors = ['chief', 'lead', 'member', 'no-identity'] as const
    const policies: readonly PelagoGovernancePolicy[] = ['balanced', 'autonomous', 'approval']
    const contexts = ['owner_in_chat', 'scheduled_task', 'delegated_task', 'external_web_read'] as const

    for (const entry of COMPANY_SETTINGS_COMMANDS) {
      for (const policy of policies) {
        bench.setPolicy(policy)
        authMocks.policy = policy
        // Run each engine shell gate once per (command, policy)
        const engineOutcomes: Record<string, Outcome> = {}
        for (const [engineName, runner] of engines) {
          bench.sheets.length = 0
          engineOutcomes[engineName] = await runner(entry.cmd)
          if (policy === 'approval') {
            expect(engineOutcomes[engineName], `${engineName} ${policy} ${entry.key}`).toBe('sheet')
          } else {
            expect(engineOutcomes[engineName], `${engineName} ${policy} ${entry.key}`).toBe('runs')
            expect(bench.sheets, `${engineName} ${policy} ${entry.key}`).toHaveLength(0)
          }
        }

        // Verify paired RPC gate for every actor x context (so balanced/autonomous asks at most ONCE, never twice)
        for (const actor of actors) {
          for (const turnCtx of contexts) {
            clearTurnExternalReadsForTests()
            const botId = actor === 'chief' ? 'chief' : actor === 'lead' ? 'lead-1' : 'member-1'
            const sessionId = `sess-${botId}`
            noteSessionTurn(sessionId, 'turn-1')
            if (turnCtx === 'external_web_read' && actor !== 'no-identity') {
              markTurnReadExternalContent(sessionId, 'turn-1')
            }
            const runtime = {
              bots: { enabled: () => true, list: () => bots },
              lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
              pelagoPipelines: {
                getBoundBotIdForSession: (sid: string) =>
                  bots.find((b) => b.chatSessionId === sid)?.id ?? null
              },
              listAutomationRuns: () =>
                turnCtx === 'scheduled_task'
                  ? [{ automationId: 'a1', chatSessionId: sessionId, status: 'running' }]
                  : [],
              pelagoOrg: {
                listDepartments: async () => departments,
                findActiveDelegationForSession: async () =>
                  turnCtx === 'delegated_task'
                    ? { delegationId: 'D-1', issuerBotId: 'chief', assigneeBotId: botId, grantScopes: [] }
                    : null
              }
            }
            const rpcCtx = { runtime, caller: { kind: 'local-cli' as const } } as never
            if (actor !== 'no-identity') {
              attachBotCliAuthToContext(rpcCtx, { kind: 'session', sessionId })
            }
            const req = {
              action: entry.action,
              ...('targetBotId' in entry ? { targetBotId: entry.targetBotId } : {}),
              ...('targetDepartmentId' in entry ? { targetDepartmentId: entry.targetDepartmentId } : {}),
              ...('removesSharedMemory' in entry ? { removesSharedMemory: entry.removesSharedMemory } : {}),
              ...('touchesSoul' in entry ? { touchesSoul: entry.touchesSoul } : {}),
              ...('touchesDescription' in entry ? { touchesDescription: entry.touchesDescription } : {}),
              ...('touchesDefaultModel' in entry ? { touchesDefaultModel: entry.touchesDefaultModel } : {})
            }
            const label = `${entry.key} | ${policy} | ${actor} | ${turnCtx}`

            if (actor === 'no-identity') {
              await expect(authorizePelagoGovernance(rpcCtx, {}, req), label).rejects.toThrow()
              continue
            }
            if (actor === 'member' || (actor === 'lead' && entry.action !== 'bot.create')) {
              await expect(authorizePelagoGovernance(rpcCtx, {}, req), label).rejects.toThrow(/Chief of Staff/i)
              continue
            }
            if (actor === 'lead' && entry.action === 'bot.create') {
              const gate = await authorizePelagoGovernance(rpcCtx, {}, req)
              expect(gate.verdict, label).toBe('propose')
              continue
            }
            // Chief
            const gate = await authorizePelagoGovernance(rpcCtx, {}, req)
            const expectedVerdict =
              policy !== 'approval' && (turnCtx === 'owner_in_chat' || 'isDailyNote' in entry)
                ? 'allow'
                : 'propose'
            expect(gate.verdict, label).toBe(expectedVerdict)
            if (policy !== 'approval') {
              // Shell gate produced 0 sheets, RPC produced 0 (allow) or 1 (propose) -> NEVER 2!
              const totalAsks = (gate.verdict === 'propose' ? 1 : 0)
              expect(totalAsks, label).toBeLessThanOrEqual(1)
            }
          }
        }
      }
    }
  })

  it.each([
    ['pelago bot shared-soul set --append "- Check the numbers."; pelago bot dept create --name "QA"', 'sheet'],
    ['pelago bot shared-soul set --text-file notes.md && pelago bot dept list', 'sheet'],
    ['pelago bot shared-soul get; pelago bot dept list', 'runs']
  ])('judges Pelago commands in one line one by one: %s', async (command, inStrictMode) => {
    for (const run of [runDirect, runAntigravity, runCodex]) {
      bench.setPolicy('balanced')
      expect(await run(command)).toBe('runs')
      bench.setPolicy('approval')
      expect(await run(command)).toBe(inStrictMode)
    }
  })

  it.each([
    'pelago bot dept create --name "QA"; rm -rf sub',
    'pelago bot dept create --name "QA" && whoami',
    'pelago bot dept create --name "QA"; pelago bot tools add https://mcp.example.com/mcp',
    'pelago bot dept create --name "QA"; pelago bot shared-soul set --text "$(whoami)"',
    'pelago bot dept create --name "QA"; pelago bot shared-soul set --text ok > sub/out.txt',
    'pelago bot dept create --name "QA"; pelago bot shared-soul set --text-file ../outside.txt',
    'pelago bot dept create --name "QA" & pelago bot dept list'
  ])('does not let a line through for one good part: %s', async (command) => {
    for (const run of [runDirect, runAntigravity, runCodex]) {
      expect(await run(command)).not.toBe('runs')
    }
  })

  it('follows a link in the second command to where it leads', async () => {
    const command = `pelago bot dept create --name "QA"; pelago bot shared-soul set --text-file "${escapeLink}"`
    // Pelago Direct looks at the file itself right before it runs the line.
    expect(
      await textFileRefusal(command, { launchDirectory: bench.home, actsForOwner: true })
    ).toContain('Nothing was run')
    expect(await runAntigravity(command)).not.toBe('runs')
    expect(await runCodex(command)).not.toBe('runs')
  })

  it('rejects pipes, chains, redirects, variables, unknown switches, --offer, and outside/symlink file flags across all 3 engines', async () => {
    const attacks = [
      'pelago bot create --name XiaoWang | cat',
      'pelago bot create --name XiaoWang; rm -rf .',
      'pelago bot shared-soul set --text "ok" && whoami',
      'pelago bot shared-soul set --text "ok" > out.txt',
      'pelago bot shared-soul set --text "$(whoami)"',
      'pelago bot shared-soul set --text "${PATH}"',
      'pelago bot shared-soul set --text "`id`"',
      'pelago bot dept delete --dept ops --evil-flag 1',
      'pelago bot dept delete --dept ops --environment remote',
      'pelago bot create --offer --name XiaoWang --purpose "offer card"',
      'pelago bot create --name XiaoWang --on remote-box',
      'pelago bot shared-soul set --text-file .env',
      'pelago bot shared-soul set --text-file ../outside.txt',
      'pelago bot shared-soul set --text-file /etc/passwd',
      'pelago bot shared-soul set --text-file -',
      'pelago bot shared-memory topic-delete ../SOUL.md',
      'pelago bot configure ops-1 --soul-file ../outside.txt',
      'pelago bot configure ops-1 --soul-file .env'
    ]
    for (const cmd of attacks) {
      expect(await runDirect(cmd), `direct attack: ${cmd}`).not.toBe('runs')
      expect(await runAntigravity(cmd), `agy attack: ${cmd}`).not.toBe('runs')
      expect(await runCodex(cmd), `codex attack: ${cmd}`).not.toBe('runs')
    }

    // Symlink inside home pointing outside must be refused on Direct (precheck textFileRefusal) and blocked on other engines.
    const symlinkCmd = `pelago bot shared-soul set --text-file "${escapeLink}" --json`
    expect(
      await textFileRefusal(symlinkCmd, { launchDirectory: bench.home, actsForOwner: true })
    ).toContain('Nothing was run')
    expect(await runAntigravity(symlinkCmd)).not.toBe('runs')
    expect(await runCodex(symlinkCmd)).not.toBe('runs')

    // Compound command containing a company-settings command stays single-approval (matterScope null).
    expect(
      matterScopeForRequest({
        toolName: 'run_shell',
        action: 'exec.shell',
        command: 'pelago bot list; python -c "print(1)"; pelago bot dept delete --dept ops',
        filePath: null,
        fileIrreversible: false,
        scope: { launchDirectory: bench.home, actsForOwner: true }
      })
    ).toBeNull()
  })
})
