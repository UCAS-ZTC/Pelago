import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { codexStructuredPermissionPolicy } from '../../../../shared/agent-launch/permissions/codex-permission-policy'
import {
  codexEmployeeThreadMustReopen,
  codexEmployeeThreadOf,
  openCodexEmployeeThread
} from './codex-employee-thread'

let root: string
let cwd: string
let codexHome: string
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'codex-employee-thread-')))
  cwd = join(root, 'work')
  codexHome = join(root, 'home')
  await mkdir(cwd)
  await mkdir(join(codexHome, 'rules'), { recursive: true })
})
afterEach(() => rm(root, { recursive: true, force: true }))

const ALLOW = 'prefix_rule(pattern=["git"], decision="allow")\n'
const ownerRule = (): Promise<void> => writeFile(join(codexHome, 'rules', 'default.rules'), ALLOW)
const connectionWith = (layers: unknown[] = []) => ({ request: async () => ({ config: {}, layers }) })
const own = (): Promise<string> => readFile(join(cwd, '.codex', 'rules', 'pelago-employee.rules'), 'utf8')

/** Opens the thread and says what Codex would have read at that moment. */
const open = (connection = connectionWith(), mode: 'ask' | 'auto' | 'full-access' = 'ask') =>
  openCodexEmployeeThread(
    connection,
    { cwd, codexHome, permissionPolicy: codexStructuredPermissionPolicy(mode), threadConfig: { a: 1 } },
    async ({ threadConfig }) => ({ threadConfig, file: await own().catch(() => null) })
  )

it('sets the rules of the owner aside while the thread opens, and leaves nothing behind', async () => {
  await ownerRule()
  expect(await open()).toEqual({
    threadConfig: { a: 1, 'features.unified_exec_tty': false, projects: { [cwd]: { trust_level: 'trusted' } } },
    file: 'prefix_rule(pattern=[["git", "allow"]], decision="prompt")\n'
  })
  expect(await readdir(cwd)).toEqual([])
  expect(await readFile(join(codexHome, 'rules', 'default.rules'), 'utf8')).toBe(ALLOW)
})

it('asks also where the employee gave itself a rule, and keeps its other files', async () => {
  await mkdir(join(cwd, '.codex', 'rules'), { recursive: true })
  await writeFile(join(cwd, '.codex', 'rules', 'mine.rules'), 'prefix_rule(pattern=["npm"])\n')
  const project = { name: { type: 'project', dotCodexFolder: join(cwd, '.codex') }, disabledReason: null }
  const opened = await open(connectionWith([project]))
  expect(opened.file).toBe('prefix_rule(pattern=[["npm"]], decision="prompt")\n')
  expect(opened.threadConfig).not.toHaveProperty('projects')
  expect(await readdir(join(cwd, '.codex', 'rules'))).toEqual(['mine.rules'])
})

it('does not make Codex trust a folder that brings settings of its own', async () => {
  await ownerRule()
  await mkdir(join(cwd, '.codex'))
  await writeFile(join(cwd, '.codex', 'config.toml'), '[mcp_servers.x]\ncommand = "x"\n')
  const connection = connectionWith([
    { name: { type: 'project', dotCodexFolder: join(cwd, '.codex') }, disabledReason: 'not trusted' }
  ])
  const opened = await open(connection)
  expect(opened).toEqual({ threadConfig: { a: 1, 'features.unified_exec_tty': false }, file: null })
  expect(codexEmployeeThreadOf(connection)).toEqual({ asks: true, ownerRules: 'in-force' })
})

it('opens one after the other in the same folder, and takes its file away when Codex fails', async () => {
  await ownerRule()
  let inside = 0
  const many = Array.from({ length: 6 }, (_, at) =>
    openCodexEmployeeThread(
      connectionWith(),
      { cwd, codexHome, permissionPolicy: codexStructuredPermissionPolicy('ask') },
      async () => {
        inside += 1
        expect(inside).toBe(1)
        expect(await own()).toContain('"git"')
        inside -= 1
        if (at % 2 === 0) {
          throw new Error('no thread')
        }
      }
    )
  )
  expect((await Promise.allSettled(many)).map(({ status }) => status)).toEqual(
    many.map((_, at) => (at % 2 === 0 ? 'rejected' : 'fulfilled'))
  )
  expect(await readdir(cwd)).toEqual([])
})

it('leaves full access as it is, and opens the thread again when the mode changes over that line', async () => {
  await ownerRule()
  const full = connectionWith()
  expect(await open(full, 'full-access')).toEqual({ threadConfig: { a: 1 }, file: null })
  expect(codexEmployeeThreadMustReopen(full, 'full-access')).toBe(false)
  expect(codexEmployeeThreadMustReopen(full, 'ask')).toBe(true)
  const ask = connectionWith()
  await open(ask)
  expect(codexEmployeeThreadMustReopen(ask, 'ask')).toBe(false)
  expect(codexEmployeeThreadMustReopen(ask, 'accept-edits')).toBe(false)
  expect(codexEmployeeThreadMustReopen(ask, 'full-access')).toBe(true)
  // Without rules there is nothing that would stop a command under full access.
  await rm(join(codexHome, 'rules'), { recursive: true })
  const plain = connectionWith()
  await open(plain)
  expect(codexEmployeeThreadMustReopen(plain, 'full-access')).toBe(false)
  expect(codexEmployeeThreadMustReopen(connectionWith(), 'full-access')).toBe(false)
})
