import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { codexFolderSkillReport, requestCodexSkillReport } from '../catalog/codex-skill-list'
import { withoutPersonalCodexSkills } from './codex-personal-skills'

let root: string
let cwd: string
let linked: string
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'codex-personal-skills-')))
  cwd = join(root, 'bots', 'ben')
  linked = join(root, 'linked')
  await mkdir(join(cwd, '.agents', 'skills'), { recursive: true })
  await mkdir(linked)
})
afterEach(() => rm(root, { recursive: true, force: true }))

async function skill(...at: string[]): Promise<string> {
  const folder = join(root, ...at)
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'SKILL.md'), '---\nname: x\ndescription: x\n---\n')
  return folder
}
const link = (to: string, at: string): Promise<void> => symlink(to, at, process.platform === 'win32' ? 'junction' : 'dir')
const found = (folder: string, scope: string, enabled = true) => ({
  name: folder.split(/[\\/]/).at(-1)!,
  description: 'x',
  path: join(folder, 'SKILL.md'),
  scope,
  enabled
})

/** What Codex 0.136 and 0.180 answer for such folders: the real file of each skill, whatever link led to it. */
async function company() {
  const personal = await skill('home', '.agents', 'skills', 'diary')
  const plugin = await skill('home', '.codex', 'plugins', 'cache', 'market', 'mail', '1.0.0', 'skills', 'letters')
  const project = await skill('repo', '.agents', 'skills', 'deploy')
  const shared = await skill('bots', '_shared', 'skills', 'invoice')
  const given = await skill('home', '.agents', 'skills', 'given')
  await link(project, join(linked, 'deploy'))
  await link(shared, join(cwd, '.agents', 'skills', 'ztc-shared-invoice'))
  // The owner gave the company one of their own by a link.
  await link(given, join(cwd, '.agents', 'skills', 'ztc-shared-given'))
  const skills = [
    found(shared, 'repo'),
    found(personal, 'user'),
    found(plugin, 'user'),
    found(project, 'user'),
    found(given, 'user'),
    found(join(root, 'home', '.codex', 'skills', '.system', 'imagegen'), 'system', false)
  ]
  return { personal, plugin, skills, answer: { data: [{ cwd, skills, errors: [] }] } }
}
const connection = (answer: unknown) => ({ request: vi.fn(async () => answer) })
const log = { sessionId: 's1' }

it("turns the owner's personal skills off in an employee's thread, and nothing else", async () => {
  const { answer, personal, plugin } = await company()
  const codex = connection(answer)
  const launch = { cwd, linkedSkillsRoot: linked, isEmployee: true as const, threadConfig: { web_search: 'disabled' } }
  const { threadConfig } = await withoutPersonalCodexSkills(codex, launch, log)
  expect(threadConfig).toEqual({
    web_search: 'disabled',
    'skills.config': [
      // Off before; the list replaces the one that said so.
      { path: join(root, 'home', '.codex', 'skills', '.system', 'imagegen', 'SKILL.md'), enabled: false },
      { path: join(personal, 'SKILL.md'), enabled: false },
      { path: join(plugin, 'SKILL.md'), enabled: false }
    ]
  })
  expect(codex.request).toHaveBeenCalledWith('skills/list', { cwds: [cwd], forceReload: true }, { timeoutMs: 10_000 })
})

it("leaves the owner's own chats as they are and does not even ask", async () => {
  const codex = connection((await company()).answer)
  const launch = { cwd, linkedSkillsRoot: linked }
  expect(await withoutPersonalCodexSkills(codex, launch, log)).toBe(launch)
  expect(codex.request).not.toHaveBeenCalled()
})

it('opens the chat and says so in the log when Codex does not list its skills', async () => {
  const warn = vi.fn()
  const launch = { cwd, isEmployee: true as const }
  const codex = {
    request: async () => {
      throw new Error('timed out')
    }
  }
  const opened = await withoutPersonalCodexSkills(codex, launch, { ...log, logger: { warn } as never })
  expect(opened).toBe(launch)
  expect(warn).toHaveBeenCalledOnce()
})

it("shows the same skills in the employee's menu as in its thread", async () => {
  const { answer } = await company()
  const names = (rows: readonly { kind?: string; name: string }[]): string[] =>
    rows.flatMap(({ kind, name }) => (kind === 'skill' ? [name] : []))
  const report = (employeeSkillRoots?: string[]) =>
    requestCodexSkillReport(connection(answer), cwd, employeeSkillRoots ? { employeeSkillRoots } : {})
  expect(names(await report([linked]))).toEqual(['invoice', 'deploy', 'given'])
  expect(names(await report())).toEqual(['invoice', 'diary', 'letters', 'deploy', 'given'])
  expect(names(codexFolderSkillReport(answer, cwd)!)).toContain('diary')
})
