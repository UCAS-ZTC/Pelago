// Instructions, rosters and memories used to be cut at a fixed count without a word: a thirteenth colleague did not
// exist, and in a workflow step an employee followed the first 2,500 characters of its own instructions.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { buildCompactIrTool } from '../../pelago-direct/pelago-direct-compact-tool-catalog'
import { APPROVAL_REQUEST_CARD } from '../../pelago-tools/cards/approval_request'
import { buildPelagoEmployeeIdePersona } from '../pelago-employee-ide-persona'
import { buildPelagoPipelineDirectSystemPrompt } from '../pelago-pipelines/pelago-pipeline-direct-persona'
import { buildPelagoOrgRosterSection } from './pelago-org-preamble'
import { makeSnapshotBot, SAMPLE_DEPT } from './pelago-tool-calls-prompts.test-fixture'
import { formatRegisteredWorkspacesSection } from '../pelago-registered-workspaces'
import { collectAuthorizedDepartmentsForDeliverables } from '../pelago-shared-deliverables'
import { formatZtcSharedTopicsPreamble } from './ztc-shared-topics-preamble'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

const DEPARTMENTS = Array.from({ length: 25 }, (_, i) => ({
  ...SAMPLE_DEPT,
  deptId: `dept-${i}`,
  name: `Department ${i}`,
  headBotId: `lead-${i}`,
  charter: null
}))
const LARGE_COMPANY: Bot[] = [
  makeSnapshotBot('chief', 'Chief', 'pelago-direct', { role: 'chief', managerBotId: null }),
  ...DEPARTMENTS.flatMap(({ deptId }, i) => [
    makeSnapshotBot(`lead-${i}`, `Lead${i}x`, 'pelago-direct', { role: 'lead', managerBotId: 'chief', departmentId: deptId }),
    ...[0, 1].map((n) =>
      makeSnapshotBot(`m-${i}-${n}`, `Member${i}-${n}x`, 'pelago-direct', {
        role: 'member',
        managerBotId: `lead-${i}`,
        departmentId: deptId
      })
    )
  ])
]

const roster = async (selfBotId: string, allBots = LARGE_COMPANY, departments = DEPARTMENTS): Promise<string> =>
  (await buildPelagoOrgRosterSection({
    selfBotId,
    allBots,
    departments,
    policy: 'balanced',
    fs: { readText: async () => null },
    botsRoot: '/virtual-bots'
  })) ?? ''

describe('a large company', () => {
  it.each(['chief', 'lead-24', 'm-24-1'])('has nobody missing from the roster of %s', async (self) => {
    const text = await roster(self)
    const missing = LARGE_COMPANY.filter(({ id, name }) => id !== self && !text.includes(name)).map(({ name }) => name)
    expect(missing).toEqual([])
  })

  it('describes the own department and the heads first, and names the others by department', async () => {
    const text = await roster('m-24-1')
    expect(text).toContain('- **Member24-0x** (')
    expect(text).toContain('- **Lead0x** (')
    expect(text).toContain('  - Department 3: Member3-0x, Member3-1x')
    expect(text).toContain('bot list` says what each is for')
  })

  it('shows the chief every department', async () => {
    const text = await roster('chief')
    expect(DEPARTMENTS.filter(({ name }) => !text.includes(`- **${name}** (id=`))).toEqual([])
  })

  it('lets the chief open the files and notes of every department', () => {
    expect(collectAuthorizedDepartmentsForDeliverables(LARGE_COMPANY[0]!, DEPARTMENTS)).toHaveLength(DEPARTMENTS.length)
  })

  it('shows every folder the owner registered', () => {
    const workspaces = Array.from({ length: 30 }, (_, i) => ({
      name: `Project${i}x`,
      kind: 'folder',
      worktreeId: `w${i}`,
      rootPath: `/work/p${i}x`
    }))
    const text = formatRegisteredWorkspacesSection(workspaces as never)!
    expect(workspaces.filter(({ name, rootPath }) => !text.includes(name) || !text.includes(rootPath))).toEqual([])
  })

  it('without departments names whoever comes after those it describes', async () => {
    const flat = Array.from({ length: 30 }, (_, i) => makeSnapshotBot(`b${i}`, `Flat${i}x`, 'pelago-direct'))
    const text = await roster('b0', flat, [])
    expect(flat.slice(1).filter(({ name }) => !text.includes(name))).toEqual([])
  })
})

describe('an employee outside its own chat', () => {
  const soul = `# Role\n\n${'Check every price twice. '.repeat(200)}\n\nLAST RULE: never promise a date.`
  const notes = Array.from({ length: 40 }, (_, i) => `- 2027-01-01 Note ${i}: ${'detail '.repeat(20)}end${i}.`)

  function realHome(): { root: string; bot: Bot } {
    const root = mkdtempSync(join(tmpdir(), 'pelago-persona-'))
    roots.push(root)
    mkdirSync(join(root, 'writer'))
    writeFileSync(join(root, 'writer', 'SOUL.md'), soul)
    writeFileSync(join(root, 'writer', 'MEMORY.md'), notes.join('\n'))
    return { root, bot: makeSnapshotBot('writer', 'Writer', 'pelago-direct') }
  }
  const step = (root: string, bot: Bot, contextWindowTokens?: number): Promise<string[]> =>
    buildPelagoPipelineDirectSystemPrompt({
      run: { provenance: 'owner', actsForOwner: true, triggerKind: 'manual', cursor: {}, initiatedByBotId: null } as never,
      node: { personaMode: 'inherit', outputMode: 'text', title: 'Step' } as never,
      bot,
      botsRoot: root,
      ...(contextWindowTokens ? { contextWindowTokens } : {})
    })

  it('follows its whole instructions in a workflow step and in a code workspace', async () => {
    const { root, bot } = realHome()
    for (const text of [(await step(root, bot)).join('\n'), await buildPelagoEmployeeIdePersona({ bot, botsRoot: root })]) {
      expect(text).toContain('LAST RULE: never promise a date.')
      expect(text).toContain('end39.')
      expect(text).not.toContain('truncated')
    }
  })

  it('is told what a small model has no room for', async () => {
    const { root, bot } = realHome()
    const [text] = await step(root, bot, 8_192)
    expect(text!.length).toBeLessThan(3_000)
    expect(text).toContain('had no room for Employee Persona & Instructions (SOUL.md) after its first')
    expect(text).toContain('Employee Working Memory (MEMORY.md)')
  })
})

describe('what is shown in part', () => {
  it('says so for a long topic file, and where the rest is', () => {
    const text = formatZtcSharedTopicsPreamble([
      { name: 'prices.md', content: `# Prices\n${'row '.repeat(1_000)}` },
      ...Array.from({ length: 5 }, (_, i) => ({ name: `t${i}.md`, content: `# Topic ${i}\n${'word '.repeat(480)}` }))
    ] as never)!
    expect(text).toContain('read `~/.orca/bots/_shared/memory/prices.md` for the rest')
    expect(text).toContain('- `memory/t4.md`: Topic 4')
  })

  it('never ends a tool description in the middle of a word', () => {
    const { description } = buildCompactIrTool({ name: 'approval_request', ...APPROVAL_REQUEST_CARD.model } as never)
    expect(description).toMatch(/\(`use-tool`\)\.$/)
  })
})
