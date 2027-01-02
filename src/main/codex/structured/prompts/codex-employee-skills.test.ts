// The real adapter over a stand-in app-server, which lists the skills in the home folder as Codex does.
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { createCodexStructuredLaunchResolver } from '../../../runtime/agent-session/launch/structured-agent-launch-composition.test-support'
import { isEmployeeSession } from '../../../runtime/agent-session/launch/structured-employee-skills'
import { createEmployeeChatBench, type EmployeeChatBench } from './codex-employee-chat.test-fixture'

let chats: EmployeeChatBench
beforeEach(async () => void (chats = await createEmployeeChatBench()))
afterEach(() => chats.close())

const personal = (name: string): string => join(chats.bench.root, '.agents', 'skills', name)
type Chat = Awaited<ReturnType<EmployeeChatBench['openChat']>>
const threadConfig = (chat: Chat): unknown =>
  chat.notes().find(({ method }) => method === 'thread/start')?.params?.config

it("opens an employee's thread without the owner's personal skills, and the owner's own with them", async () => {
  for (const name of ['diary', 'given']) {
    await mkdir(personal(name), { recursive: true })
    await writeFile(join(personal(name), 'SKILL.md'), `---\nname: ${name}\ndescription: ${name}\n---\n`)
  }
  const own = join(chats.home, '.agents', 'skills')
  await mkdir(own, { recursive: true })
  await symlink(personal('given'), join(own, 'ztc-shared-given'), 'dir')

  const employee = await chats.openChat('notConfigured')
  await employee.work()
  expect(threadConfig(employee)).toMatchObject({
    'skills.config': [{ path: join(personal('diary'), 'SKILL.md'), enabled: false }]
  })

  const owner = await chats.openChat('notConfigured', { isEmployee: false })
  await owner.work()
  expect(threadConfig(owner) ?? {}).not.toHaveProperty('skills.config')
  expect(owner.notes().find(({ method }) => method === 'thread/start')).toBeDefined()
})

it('starts a chat in an employee\'s folder as an employee\'s, and one in a project as the owner\'s', async () => {
  const launchOf = async (workspaceId: string) => {
    const record = {
      schemaVersion: 2,
      sessionId: 's1',
      provider: 'codex',
      location: {
        executionHostId: LOCAL_EXECUTION_HOST_ID,
        wslDistro: null,
        workspaceId,
        workspaceKind: 'folder'
      },
      accountHome: { variable: 'CODEX_HOME', path: chats.codexHome },
      providerHandleChain: []
    } as unknown as AgentSessionRecord
    const resolve = createCodexStructuredLaunchResolver({
      store: { getRecord: () => record, pinLaunchDirectory: async () => record },
      resolveWorkspacePath: async () => chats.home,
      resolveLaunchArgs: () => [],
      resolveCommand: () => ({ command: process.execPath, prefixArgs: [] }),
      isEmployeeSession: (one) => isEmployeeSession({ isBotHome: (id) => id === 'alice-home' }, one)
    })
    return resolve({ identity: { sessionId: 's1' } as never })
  }
  expect((await launchOf('alice-home')).isEmployee).toBe(true)
  expect((await launchOf('project')).isEmployee).toBeUndefined()
})
