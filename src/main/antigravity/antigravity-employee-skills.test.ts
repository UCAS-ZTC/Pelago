// The made-up homes here are read the way agy 1.5.5 to 1.6.7 read such homes in a trial against a stand-in for the
// model's server: `exclude` goes by the name of the folder, in every place but the two that only agy itself reads.
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { linkBotOwnSkills } from '../bots/bot-own-skills'
import { syncZtcSharedSkillsForBot } from '../bots/ztc-shared/ztc-shared-defaults-and-skills'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { StructuredAgentLaunchSources } from '../runtime/agent-session/launch/structured-agent-launch-composition'
import {
  isEmployeeSession,
  withAntigravityEmployeeSkills
} from '../runtime/agent-session/launch/structured-employee-skills'
import { companySkillsForEmployee, hidePersonalSkillsFromEmployee } from './antigravity-employee-skills'

let root: string
let user: string
let botsRoot: string
let ben: string
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'agy-employee-skills-')))
  user = join(root, 'home')
  botsRoot = join(user, '.orca', 'bots')
  ben = join(botsRoot, 'ben')
  await mkdir(ben, { recursive: true })
})
afterEach(() => rm(root, { recursive: true, force: true }))

async function skill(folder: string, name: string): Promise<void> {
  await mkdir(join(folder, name), { recursive: true })
  await writeFile(join(folder, name, 'SKILL.md'), `---\nname: ${name}\ndescription: about ${name}\n---\n`)
}
const gemini = (...at: string[]): string => join(user, '.gemini', ...at)
const manifest = async (name = 'skills'): Promise<unknown> =>
  JSON.parse(await readFile(join(ben, '.agents', `${name}.json`), 'utf8'))

/** Personal skills in every place agy looks in. */
async function personalSkills(): Promise<void> {
  await skill(join(user, '.agents', 'skills'), 'diary')
  await skill(gemini('config', 'skills'), 'taxes')
  await skill(gemini('skills'), 'letters')
  await skill(gemini('antigravity-cli', 'skills'), 'games')
  await skill(join(root, 'elsewhere'), 'listed')
  await skill(root, 'single')
  await writeFile(
    gemini('config', 'skills.json'),
    JSON.stringify({ entries: [{ path: join(root, 'elsewhere') }, { path: '~/../single' }] })
  )
}

describe("the owner's personal skills", () => {
  it("are named in the employee's folder, and its own and the company's are not", async () => {
    await personalSkills()
    // The employee has one of the same name, and the company a copy of another.
    await skill(join(ben, 'skills'), 'Diary')
    await skill(join(botsRoot, '_shared', 'skills'), 'taxes')
    await linkBotOwnSkills(ben)
    await syncZtcSharedSkillsForBot(ben, true, botsRoot)
    await hidePersonalSkillsFromEmployee(ben, user)
    expect(await manifest()).toEqual({ exclude: ['games', 'letters', 'listed', 'single', 'taxes'] })
  })

  it('keeps what the file says already, and what was hidden before comes back once it is the employee\'s own', async () => {
    await personalSkills()
    await mkdir(join(ben, '.agents'))
    await writeFile(
      join(ben, '.agents', 'skills.json'),
      JSON.stringify({ entries: [{ path: 'more' }], exclude: ['mine', 'diary'] })
    )
    await skill(join(ben, '.agents', 'skills'), 'diary')
    await hidePersonalSkillsFromEmployee(ben, user)
    expect(await manifest()).toEqual({
      entries: [{ path: 'more' }],
      exclude: ['mine', 'games', 'letters', 'listed', 'single', 'taxes']
    })
  })

  it('does not overwrite a file it cannot read, and follows no link out of the folder', async () => {
    await personalSkills()
    await mkdir(join(ben, '.agents'))
    await writeFile(join(ben, '.agents', 'skills.json'), '{ not json')
    await expect(hidePersonalSkillsFromEmployee(ben, user)).rejects.toThrow()
    expect(await readFile(join(ben, '.agents', 'skills.json'), 'utf8')).toBe('{ not json')
    await rm(join(ben, '.agents'), { recursive: true })
    await mkdir(join(root, 'outside'))
    await symlink(join(root, 'outside'), join(ben, '.agents'), process.platform === 'win32' ? 'junction' : 'dir')
    await hidePersonalSkillsFromEmployee(ben, user)
    await expect(readFile(join(root, 'outside', 'skills.json'))).rejects.toThrow()
  })

  it('leaves out a plugin that is nothing but skills, and keeps one that brings tools', async () => {
    for (const name of ['texts', 'tools']) {
      await skill(gemini('config', 'plugins', name, 'skills'), `${name}-skill`)
      await writeFile(gemini('config', 'plugins', name, 'plugin.json'), '{}')
    }
    await writeFile(gemini('config', 'plugins', 'tools', 'mcp_config.json'), '{}')
    await hidePersonalSkillsFromEmployee(ben, user)
    expect(await manifest('plugins')).toEqual({ exclude: ['texts'] })
  })

  it('writes nothing for an owner without any', async () => {
    await hidePersonalSkillsFromEmployee(ben, user)
    await expect(manifest()).rejects.toThrow()
  })
})

it("names the company's skills, which agy does not load through a link, and not the employee's own", async () => {
  await skill(join(botsRoot, '_shared', 'skills'), 'invoice')
  await skill(join(ben, 'skills'), 'own')
  await linkBotOwnSkills(ben)
  expect(await companySkillsForEmployee(ben)).toBeNull()
  await syncZtcSharedSkillsForBot(ben, true, botsRoot)
  const text = await companySkillsForEmployee(ben)
  expect(text).toContain(
    `- invoice: about invoice (${join(botsRoot, '_shared', 'skills', 'invoice', 'SKILL.md')})`
  )
  expect(text).not.toContain('about own')
})

describe('at the start of a chat', () => {
  const record = (over: object = {}) =>
    ({ sessionId: 's1', location: { workspaceId: 'ben-home' }, ...over }) as AgentSessionRecord
  const deps = { isBotHome: (id: string) => id === 'ben-home' }
  const sources = () =>
    withAntigravityEmployeeSkills(deps, {
      resolveAgentEnvironment: async () => ({ HOME: user, USERPROFILE: user }),
      prepareLaunch: async () => syncZtcSharedSkillsForBot(ben, true, botsRoot),
      resolveInstructions: async () => 'You are Ben.'
    } as unknown as StructuredAgentLaunchSources)

  it('an employee works without the personal skills and knows those of the company', async () => {
    await personalSkills()
    await skill(join(botsRoot, '_shared', 'skills'), 'invoice')
    const { prepareLaunch, resolveInstructions } = sources()
    await prepareLaunch!(record(), ben)
    expect(await manifest()).toMatchObject({ exclude: expect.arrayContaining(['diary', 'taxes']) })
    const told = await resolveInstructions!(record(), ben, null, false)
    expect(told).toMatch(/^You are Ben\.\n\n## Skills of the company/)
  })

  it("the owner's own chat stays as it was", async () => {
    await personalSkills()
    await skill(join(botsRoot, '_shared', 'skills'), 'invoice')
    const { prepareLaunch, resolveInstructions } = sources()
    const own = record({ location: { workspaceId: 'project' } })
    await prepareLaunch!(own, ben)
    await expect(manifest()).rejects.toThrow()
    expect(await resolveInstructions!(own, ben, null, false)).toBe('You are Ben.')
  })

  it('tells an employee from the owner', () => {
    expect(isEmployeeSession(deps, record())).toBe(true)
    const project = { location: { workspaceId: 'project' } }
    expect(isEmployeeSession(deps, record(project))).toBe(false)
    expect(isEmployeeSession(deps, record({ ...project, personaBotId: 'ben' }))).toBe(true)
    expect(isEmployeeSession({ ...deps, readOnlySession: () => 'look-around' }, record(project))).toBe(true)
  })
})
