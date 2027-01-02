// Company skills meant for departments and employees, on real folders and the real settings file.
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { AgentJournalMessageItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { companySkillsForEmployee } from '../../antigravity/antigravity-employee-skills'
import { discoverPelagoDirectSkills } from '../../pelago-direct/pelago-direct-skills'
import { localBotHomeFilesystem } from '../bot-home'
import {
  markSkillAudiences,
  readSkillAudiencesInForce
} from './ztc-company-skill-audiences'
import { companySkillsOf, linkCompanySkills, searchCompanySkills } from './ztc-company-skills'
import { borrowSkillsSection, withCompanySkillsTurnContext } from './ztc-company-skills-turn-context'
import { buildDepartmentDirectory } from './ztc-department-directory'
import {
  mergeZtcSharedDefaultsPatch,
  readZtcSharedDefaults,
  writeZtcSharedDefaults
} from './ztc-shared-defaults-and-skills'
import type { ZtcSharedBotTurnContext } from './ztc-shared-turn-context'

let root: string
const skillsDir = (): string => join(root, '_shared', 'skills')

function addSkill(name: string, description = `How to do ${name}`): void {
  mkdirSync(join(skillsDir(), name), { recursive: true })
  writeFileSync(
    join(skillsDir(), name, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n`
  )
}

async function setFor(skill: string, departmentIds: string[], employeeIds: string[] = []): Promise<void> {
  const before = await readZtcSharedDefaults(undefined, root)
  const skillAudiences = await markSkillAudiences([{ skill, departmentIds, employeeIds }], root)
  await writeZtcSharedDefaults(mergeZtcSharedDefaultsPatch(before, { skillAudiences }), undefined, root)
}

const department = (
  deptId: string,
  parentDeptId: string | null = null,
  headBotId: string | null = null
): PelagoDepartmentRecord =>
  ({ deptId, name: deptId.toUpperCase(), parentDeptId, headBotId, sortOrder: 0 }) as PelagoDepartmentRecord

const DEPARTMENTS = [
  department('office'),
  department('design', null, 'lead'),
  department('web', 'design'),
  department('sales')
]
const listDepartments = async (): Promise<PelagoDepartmentRecord[]> => DEPARTMENTS
const employee = (id: string, departmentId: string | null) => ({
  id,
  folder: id,
  paused: false,
  org: { role: 'member' as const, departmentId }
})

const namesOf = async (bot: ReturnType<typeof employee>): Promise<string[]> => {
  const { near, company } = await companySkillsOf(bot, listDepartments, root)
  return [...near, ...company].map((skill) => skill.name).toSorted()
}

const directPrompt = async (bot: ReturnType<typeof employee> | null) => {
  const home = join(root, bot?.folder ?? 'nobody')
  mkdirSync(home, { recursive: true })
  return discoverPelagoDirectSkills({
    launchDirectory: home,
    initialBot: bot,
    linkedProjects: [],
    listDepartments,
    botsRoot: root
  })
}

const linked = (bot: { folder: string }): string[] =>
  readdirSync(join(root, bot.folder, '.agents', 'skills')).toSorted()

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pelago-company-skills-'))
  for (const name of ['handbook', 'figma', 'quotes']) {
    addSkill(name)
  }
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('whom a company skill is meant for', () => {
  it('is everybody until something is set, and the settings file stays as it was', async () => {
    expect(await namesOf(employee('anna', 'web'))).toEqual(['figma', 'handbook', 'quotes'])
    const saved = await writeZtcSharedDefaults(await readZtcSharedDefaults(undefined, root), undefined, root)
    expect(saved).not.toHaveProperty('skillAudiences')
  })

  it('reaches a department with those below it, its head, and named employees, and nobody else', async () => {
    await setFor('figma', ['design'])
    await setFor('quotes', ['sales'], ['carl'])
    expect(await namesOf(employee('anna', 'web'))).toEqual(['figma', 'handbook'])
    expect(await namesOf(employee('lead', null))).toEqual(['figma', 'handbook'])
    expect(await namesOf(employee('bea', 'sales'))).toEqual(['handbook', 'quotes'])
    expect(await namesOf(employee('carl', 'office'))).toEqual(['handbook', 'quotes'])
    expect(await namesOf(employee('chief', null))).toEqual(['handbook'])
    await setFor('figma', [])
    expect(await namesOf(employee('chief', null))).toEqual(['figma', 'handbook'])
  })

  it('goes with a removed skill and does not hold for a later one of the same name', async () => {
    await setFor('figma', ['design'])
    rmSync(join(skillsDir(), 'figma'), { recursive: true })
    addSkill('figma', 'Another skill')
    expect(await readSkillAudiencesInForce(root)).toEqual([])
    expect(await namesOf(employee('bea', 'sales'))).toContain('figma')
  })

  it('goes along with a renamed folder, and a copy beside the original is a skill of its own', async () => {
    await setFor('figma', ['design'])
    renameSync(join(skillsDir(), 'figma'), join(skillsDir(), 'figma-2'))
    expect((await readSkillAudiencesInForce(root)).map((entry) => entry.skill)).toEqual(['figma-2'])
    expect(await namesOf(employee('bea', 'sales'))).toEqual(['handbook', 'quotes'])
  })

  it('keeps one unreadable entry from taking the others along', async () => {
    await setFor('figma', ['design'])
    const { skillAudiences } = await readZtcSharedDefaults(undefined, root)
    writeFileSync(
      join(root, '_shared', 'defaults.json'),
      JSON.stringify({ skillAudiences: [{ skill: 7 }, ...(skillAudiences ?? [])] })
    )
    expect((await readSkillAudiencesInForce(root)).map((entry) => entry.skill)).toEqual(['figma'])
  })

  it('leaves everybody out when its only department is gone, and the skill can still be found', async () => {
    await setFor('figma', ['closed'])
    expect(await namesOf(employee('anna', 'web'))).not.toContain('figma')
    expect((await searchCompanySkills('figma', null, root))?.found.map(({ name }) => name)).toEqual(['figma'])
  })
})

describe('Pelago Direct', () => {
  it('lists what is meant for the employee, may read the rest, and learns how to find it', async () => {
    await setFor('figma', ['design'])
    const seller = await directPrompt(employee('bea', 'sales'))
    expect(seller.skillsPrompt).toContain('- handbook: How to do handbook')
    expect(seller.skillsPrompt).not.toContain('figma')
    expect(seller.skillsPrompt).toContain('1 more skill, meant for others')
    expect(seller.skillsPrompt).toContain('`shared_memory_read`')
    expect(seller.readonlyAllowedDirs.some((dir) => dir.endsWith('figma'))).toBe(true)

    const designer = await directPrompt(employee('bea', 'web'))
    expect(designer.skillsPrompt).toContain('### Company Skills Meant for You\n- figma')
    expect(designer.skillsPrompt).not.toContain('meant for others')
  })

  it('gives an employee without company skills none of them, borrowed ones neither', async () => {
    await setFor('figma', ['design'])
    const off = { ...employee('bea', 'sales'), inheritSharedSkills: false }
    expect((await directPrompt(off)).skillsPrompt).toBeNull()
    expect(await searchCompanySkills('figma', off, root)).toBeNull()
  })

  it('names every one of 60 skills, and describes those nearest to the employee', async () => {
    for (let n = 0; n < 60; n += 1) {
      addSkill(`common-${n}`, 'x'.repeat(900))
    }
    await setFor('figma', ['design'])
    const { skillsPrompt } = await directPrompt(employee('anna', 'web'))
    expect(skillsPrompt).toContain('- figma: How to do figma')
    for (let n = 0; n < 60; n += 1) {
      expect(skillsPrompt).toMatch(new RegExp(`common-${n}\\b`))
    }
    expect(skillsPrompt).not.toContain('xxx')
    expect(skillsPrompt).not.toContain('not listed')
    expect(skillsPrompt).toContain(join('<name>', 'SKILL.md'))
  })
})

describe('Codex and Antigravity', () => {
  const message = { blocks: [{ type: 'text', text: 'hello' }] } as unknown as AgentJournalMessageItem
  const launch = (
    context: ZtcSharedBotTurnContext,
    provider: string
  ): void => context.launched('chat', 'bea', 'home', {} as never, true, {} as never, provider)

  it('hears with the next turn what a move to another department changed, once, and its links follow', async () => {
    await setFor('figma', ['design'])
    await setFor('quotes', ['sales'])
    let bea = employee('bea', 'sales')
    mkdirSync(join(root, 'bea'))
    const context = withCompanySkillsTurnContext(
      { launched: () => {}, plan: async () => null } as unknown as ZtcSharedBotTurnContext,
      () => bea as never,
      listDepartments,
      root
    )
    launch(context, 'codex')
    expect(await context.plan('chat', message)).toBeNull()
    expect(linked(bea)).toEqual(['ztc-shared-handbook', 'ztc-shared-quotes'])

    bea = employee('bea', 'web')
    const untaken = await context.plan('chat', message)
    expect(untaken?.text).toContain('- figma: How to do figma')
    expect(untaken?.text).toContain('No longer in your list: quotes.')
    expect(linked(bea)).toEqual(['ztc-shared-figma', 'ztc-shared-handbook'])
    // A turn the agent did not take has told it nothing; neither has starting it again in the old conversation.
    launch(context, 'codex')
    const again = await context.plan('chat', message)
    expect(again?.text).toBe(untaken?.text)
    again?.given({ instructionsRecorded: true })
    expect(await context.plan('chat', message)).toBeNull()
  })

  it('changes nothing while the departments cannot be read', async () => {
    await setFor('figma', ['design'])
    const bea = employee('bea', 'web')
    mkdirSync(join(root, 'bea'))
    let readable = true
    const context = withCompanySkillsTurnContext(
      { launched: () => {}, plan: async () => null } as unknown as ZtcSharedBotTurnContext,
      () => bea as never,
      async () => (readable ? DEPARTMENTS : Promise.reject(new Error('busy'))),
      root
    )
    launch(context, 'codex')
    await context.plan('chat', message)
    readable = false
    expect(await context.plan('chat', message)).toBeNull()
    expect(linked(bea)).toContain('ztc-shared-figma')
  })

  it('leaves Pelago Direct, which builds its list for every turn, without a second note', async () => {
    let department = 'sales'
    mkdirSync(join(root, 'bea'))
    await setFor('figma', ['design'])
    const context = withCompanySkillsTurnContext(
      { launched: () => {}, plan: async () => null } as unknown as ZtcSharedBotTurnContext,
      () => employee('bea', department) as never,
      listDepartments,
      root
    )
    launch(context, 'pelago-direct')
    department = 'web'
    expect(await context.plan('chat', message)).toBeNull()
  })

  it('starts with the way to borrow only where there is something to borrow', async () => {
    const bea = employee('bea', 'sales')
    expect(borrowSkillsSection(await companySkillsOf(bea, listDepartments, root), 'codex')).toBeNull()
    await setFor('figma', ['design'])
    expect(borrowSkillsSection(await companySkillsOf(bea, listDepartments, root), 'codex')).toContain(
      'bot shared-memory search --query'
    )
  })
})

describe('borrowing', () => {
  it('finds a skill by what somebody wants to do, and names them all when the words fit none', async () => {
    addSkill('poster', 'Design a poster for a shop window')
    const fits = await searchCompanySkills('make a poster', null, root)
    expect(fits?.found[0]).toMatchObject({ name: 'poster' })
    expect(fits?.found[0]?.skillFile).toContain(join('poster', 'SKILL.md'))
    const none = await searchCompanySkills('\u6d77\u62a5\u8bbe\u8ba1', null, root)
    expect(none).toEqual({ found: [], otherNames: ['figma', 'handbook', 'poster', 'quotes'] })
  })
})

describe('what somebody who leads people sees', () => {
  const bots = [
    { ...employee('chief', null), name: 'Chief', org: { role: 'chief' } },
    { ...employee('lead', 'design'), name: 'Lead', org: { role: 'lead', departmentId: 'design' } },
    { ...employee('carl', 'sales'), name: 'Carl' }
  ] as never[]
  const section = (self: number, leadsCompany: boolean, subtree: string[]) =>
    buildDepartmentDirectory({
      self: bots[self]!,
      allBots: bots,
      departments: DEPARTMENTS,
      leadsCompany,
      subtreeIds: new Set(subtree),
      searchWay: 'search',
      labels: { department: 'Department', owner: 'Owner' },
      fs: localBotHomeFilesystem,
      botsRoot: root
    })

  it('is one line per department with names only, for a head just its own part, for others nothing', async () => {
    const plain = (await section(0, true, ['lead', 'carl'])).join('\n')
    expect(plain).toContain('- **DESIGN** (id=`design`')
    expect(plain).not.toContain('kills')
    await setFor('figma', ['design'])
    await setFor('quotes', [], ['carl'])
    const chief = await section(0, true, ['lead', 'carl'])
    expect(chief.find((line) => line.startsWith('- **DESIGN**'))).toMatch(/\): skills figma$/)
    expect(chief.at(-1)).toBe('- **Carl**: skills quotes')
    expect(chief.join('\n')).toContain('--skill-for')
    const head = await section(1, false, ['someone'])
    expect(head.slice(3)).toEqual([expect.stringMatching(/^- \*\*DESIGN\*\* .*: skills figma$/)])
    expect(head.join('\n')).not.toContain('--skill-for')
    expect(await section(2, false, [])).toEqual([])
  })
})

it('an employee on Antigravity, which ignores the links, is told of those meant for it and no others', async () => {
  addSkill('letters')
  addSkill('react')
  await setFor('react', ['design'])
  const told = async (departmentId: string): Promise<string | null> => {
    const ben = employee('ben', departmentId)
    mkdirSync(join(root, ben.folder), { recursive: true })
    await linkCompanySkills(ben, listDepartments, root)
    return companySkillsForEmployee(join(root, ben.folder))
  }
  const inOffice = await told('office')
  expect(inOffice).toContain('letters')
  expect(inOffice).not.toContain('react')
  // After a move into a department below the one the skill is meant for.
  expect(await told('web')).toContain('react')
  expect(await told('sales')).not.toContain('react')
})
