// What the owner once allowed "always" in their own Codex never lets an employee's command pass Pelago, and what an
// employee types into a running program is in its record.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { onlyForThisTime } from './codex-employee-card'
import { createEmployeeChatBench, type EmployeeChatBench } from './codex-employee-chat.test-fixture'
import { codexApprovalOptions } from './codex-structured-prompt-items'

// None of these does harm where it runs, should a rule let it pass: nothing here can be reached or published.
const COMMANDS = [
  'git push origin main',
  'git status',
  'npm publish',
  'npm install ./not-there',
  'pip install ./not-there',
  'gh pr create --title x --body y',
  'curl -X POST https://shop.invalid/orders -d n=1',
  'curl https://shop.invalid/',
  'ssh me@server.invalid uptime',
  'scp notes.md me@server.invalid:/srv/',
  'winget install not-there',
  'setx NAME value',
  'docker ps',
  'cat .env',
  'cat notes.md',
  'echo done',
  'mkdir out',
  'cp notes.md copy.md',
  'pelago bot tools add box npx box-mcp',
  'git status && git push'
]

let chats: EmployeeChatBench
beforeEach(async () => {
  chats = await createEmployeeChatBench()
  await writeFile(join(chats.home, 'notes.md'), 'text')
  chats.bench.setAnswer('rejected')
})
afterEach(() => chats.close())

const ownerAllows = async (programs: readonly string[]): Promise<string> => {
  const text = programs
    .map((name) => `prefix_rule(pattern=[${JSON.stringify(name)}], decision="allow")\n`)
    .join('')
  await mkdir(join(chats.codexHome, 'rules'), { recursive: true })
  await writeFile(join(chats.codexHome, 'rules', 'default.rules'), text)
  return text
}
const PROGRAMS = [...new Set(COMMANDS.map((command) => command.split(' ')[0]!))]
type Chat = Awaited<ReturnType<EmployeeChatBench['openChat']>>
const answers = (chat: Chat): [string, string | undefined][] =>
  chat.notes().flatMap(({ answered, decision }) => (answered ? [[answered, decision]] : []))

describe("rules of the owner's own Codex", () => {
  it('free none of twenty commands for an employee: each gets the answer it gets without rules', async () => {
    const before = await chats.openChat('notConfigured')
    await before.work(...COMMANDS.map((command) => ({ command, asks: true })))
    const withoutRules = answers(before)
    expect(withoutRules.map(([command]) => command)).toEqual(COMMANDS)
    expect(new Set(withoutRules.map(([, decision]) => decision))).toEqual(new Set(['accept', 'decline']))

    const rules = await ownerAllows(PROGRAMS)
    chats.bench.nextTurn()
    const chat = await chats.openChat('notConfigured')
    await chat.work(...COMMANDS.map((command) => ({ command, asks: 'rules' as const })))
    expect(answers(chat)).toEqual(withoutRules)
    expect(await readFile(join(chats.codexHome, 'rules', 'default.rules'), 'utf8')).toBe(rules)
    expect(await readdir(chats.home)).not.toContain('.codex')
  })

  it("still free commands in the owner's own coding chat in the same folder", async () => {
    await ownerAllows(['echo'])
    const chat = await chats.openChat('notConfigured', { isEmployee: false })
    await chat.work({ command: 'echo done', asks: 'rules' })
    expect(answers(chat)).toEqual([])
    const config = chat.notes().find(({ method }) => method === 'thread/start')?.params?.config ?? {}
    expect(Object.keys(config).filter((key) => /^(?:projects|features)/.test(key))).toEqual([])
  })

  it('free nothing either when a file computes its rules', async () => {
    await ownerAllows(['echo'])
    await writeFile(
      join(chats.codexHome, 'rules', 'more.rules'),
      'for (const name of ["cat"]) { prefix_rule(pattern=[name]) }\n'
    )
    const chat = await chats.openChat('notConfigured')
    await chat.work({ command: 'echo done', asks: 'rules' }, { command: 'cat notes.md', asks: 'rules' })
    expect(answers(chat).map(([command]) => command)).toEqual(['echo done', 'cat notes.md'])
  })
})

it('a card in an employee\u2019s chat offers an answer for this time only', () => {
  const ask = (params: Record<string, unknown>, method = 'item/commandExecution/requestApproval') =>
    onlyForThisTime({ id: 1, method, params }).params
  const ids = (params: unknown): string[] => codexApprovalOptions(params).map(({ id }) => id)
  expect(ids(ask({ command: 'x' }))).toEqual(['accept', 'decline', 'cancel'])
  expect(
    ids(ask({ availableDecisions: ['accept', 'acceptForSession', { acceptWithExecpolicyAmendment: {} }, 'cancel'] }))
  ).toEqual(['accept', 'cancel'])
  expect(
    ask({ _meta: { codex_approval_kind: 'mcp_tool_call', persist: ['session', 'always'] } }, 'mcpServer/elicitation/request')
  ).toEqual({ _meta: { codex_approval_kind: 'mcp_tool_call', persist: null } })
  expect(ask({ questions: [] }, 'item/tool/requestUserInput')).toEqual({ questions: [] })
})

it('what is typed into a running program is in the record, a password and a key are not', async () => {
  const key = ['sk', 'proj', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4'].join('-')
  const chat = await chats.openChat('notConfigured')
  await chat.work({
    command: 'echo start',
    asks: true,
    type: [
      { shown: '$ ', stdin: 'git push\n' },
      { shown: "Password for 'me': ", stdin: 'correct horse\n' },
      { shown: '$ ', stdin: `export KEY=${key}\n` },
      { shown: '', stdin: '' },
      { shown: '$ ', stdin: '\u0003' }
    ]
  })
  await expect.poll(chats.marks).toBe(1)
  const typed = chats.record().filter(({ after }) => after.typedInto === 'echo start')
  expect(typed.map(({ command }) => command).slice(0, 2)).toEqual(['git push', '(a password, left out)'])
  expect(typed).toHaveLength(3)
  const all = JSON.stringify(chats.bench.store.listAudits(200))
  expect(all).not.toContain('correct horse')
  expect(all).not.toContain(key)
  const start = chat.notes().find(({ method }) => method === 'thread/start')
  expect(start?.params?.config).toMatchObject({ 'features.unified_exec_tty': false })
})
