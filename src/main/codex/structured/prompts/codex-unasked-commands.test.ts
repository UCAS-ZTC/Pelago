// What an employee's commands on Codex leave in its record: commands Codex asks about, and commands it runs without a
// question.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { executeEmployeeFileUndo } from '../../../bots/pelago-org/pelago-employee-file-undo'
import { COMPANY_ENGINES } from '../../../employee-actions/employee-company.test-fixture'
import { createEmployeeChatBench, type EmployeeChatBench } from './codex-employee-chat.test-fixture'

let chats: EmployeeChatBench
let bench: EmployeeChatBench['bench']
let S: string
let home: string
let codexHome: string
const openChat: EmployeeChatBench['openChat'] = (...given) => chats.openChat(...given)
const record: EmployeeChatBench['record'] = () => chats.record()
const marks = (): number => chats.marks()
const older: EmployeeChatBench['older'] = (...paths) => chats.older(...paths)

beforeEach(async () => {
  chats = await createEmployeeChatBench()
  ;({ bench, S, home, codexHome } = chats)
})
afterEach(() => chats.close())

describe('a command Codex did not ask about, with no sandbox', () => {
  it.each(['notConfigured', 'updateRequired', 'unknown'] as const)(
    'is recorded with the files it made and changed (Codex says %s)',
    async (readiness) => {
      await writeFile(join(home, 'list.txt'), 'one')
      await writeFile(join(home, 'same.txt'), 'same')
      await older(join(home, 'list.txt'), join(home, 'same.txt'))
      const chat = await openChat(readiness)
      const command = 'echo two >> list.txt; echo new > made.txt'
      await chat.work({ command }, { command: 'ls' }, { command: 'cat list.txt' })
      await expect.poll(marks).toBe(1)
      expect(record()).toEqual([
        expect.objectContaining({
          command,
          isError: false,
          after: expect.objectContaining({
            workspaceChanges: expect.objectContaining({ created: ['made.txt'], modified: ['list.txt'] })
          })
        })
      ])
      expect(chat.told()).toEqual([])
    }
  )

  it('is recorded when it changed something and then failed', async () => {
    const chat = await openChat('notConfigured')
    await chat.work({ command: 'echo half > half.txt; exit 3' })
    await expect.poll(marks).toBe(1)
    expect(record()).toEqual([
      expect.objectContaining({
        isError: true,
        after: expect.objectContaining({
          workspaceChanges: expect.objectContaining({ created: ['half.txt'] })
        })
      })
    ])
  })

  it("tells the employee when a colleague's shared file changed, and says that no copy was saved", async () => {
    const bobs = join(S, 'bob.txt')
    await bench.tool('Pelago Direct', 'write_file', { path: bobs, content: 'from Bob' }, 'bob')
    await older(bobs)
    const chat = await openChat('notConfigured')
    await chat.work({ command: `echo mine > "${bobs}"` })
    await expect.poll(marks).toBe(1)
    // A file that was not there before is nobody else's. Apart from the first: two at once may see it half written.
    await chat.work({ command: `echo new > "${join(S, 'new.txt')}"` })
    expect(chat.told()).toEqual([expect.stringMatching(/while this ran, and no copy was saved: "bob\.txt"/)])
    expect(record()[0]!.after.sharedFolderWhileItRan).toEqual({
      changed: [],
      changedWithoutCopy: ['bob.txt']
    })
  })
})

describe('a command Codex asked about, with no sandbox', () => {
  it('is saved before it runs, recorded once and can be undone; a refused one leaves nothing', async () => {
    const report = join(S, 'report.txt')
    await bench.tool('Pelago Direct', 'write_file', { path: report, content: 'first' })
    bench.nextTurn()
    await writeFile(join(home, 'next.txt'), 'second')
    const chat = await openChat('notConfigured')
    await chat.work(
      { command: `cp next.txt "${report}"`, asks: true },
      { command: 'cat .env', asks: true }
    )
    await expect.poll(marks).toBe(1)
    expect(chat.notes().flatMap(({ decision }) => decision ?? [])).toEqual(['accept', 'decline'])
    expect(await readFile(report, 'utf8')).toBe('second')
    const files = bench.store.listFileAudits(20, 'report.txt')
    expect(files).toHaveLength(2)
    expect(JSON.parse(files[0]!.beforeJson!)).toMatchObject({ existed: true, blobId: expect.any(String) })
    expect(record().filter(({ command }) => command.startsWith('cp'))).toHaveLength(1)
    expect(record().filter(({ command }) => command.startsWith('cat'))).toEqual([])
    bench.nextTurn()
    await executeEmployeeFileUndo(bench.runtime, {
      sessionId: 'chat-alice',
      turnId: bench.turnId(),
      botId: 'alice',
      botName: 'Alice',
      rawPath: report,
      launchDirectory: home,
      writableAllowedDirs: [S]
    })
    expect(await readFile(report, 'utf8')).toBe('first')
  })

  it('answers plain commands by itself, and says how long that took', async () => {
    await writeFile(join(home, 'notes.md'), 'text')
    const chat = await openChat('notConfigured')
    const plain = ['ls', 'cat notes.md', 'git status', 'pelago bot list', 'echo x > own.txt']
    await chat.work(...Array.from({ length: 30 }, (_, at) => ({ command: plain[at % 5]!, asks: true })))
    const answers = chat.notes().filter(({ answered }) => answered !== undefined)
    expect(answers.map(({ decision }) => decision)).toEqual(Array(30).fill('accept'))
    expect(bench.sheets).toEqual([])
    const ms = answers.map((one) => one.ms!).sort((a, b) => a - b)
    console.log(`answer after ms: median ${ms[15]!.toFixed(1)}, slowest ${ms[29]!.toFixed(1)}`)
  })
})

describe('where nothing changes', () => {
  it('a command Codex ran unasked in its sandbox could only read, unless a rule of Codex let it out', async () => {
    const chat = await openChat('ready')
    await chat.work({ command: 'ls' })
    await chat.work({ command: 'echo a > a.txt' })
    await mkdir(join(codexHome, 'rules'))
    await writeFile(join(codexHome, 'rules', 'default.rules'), 'prefix_rule(pattern=["echo"], decision="allow")')
    await chat.work({ command: 'echo b > b.txt' })
    await expect.poll(() => record().map(({ command }) => command)).toEqual(['echo b > b.txt'])
    await rm(join(codexHome, 'rules'), { recursive: true })
  })

  it("the owner's own coding chat is neither asked about its sandbox nor recorded", async () => {
    const chat = await openChat('notConfigured', { isEmployee: false })
    await chat.work({ command: 'echo a > a.txt' })
    await chat.work({ command: 'echo b > b.txt' })
    expect(chat.notes().some(({ method }) => method === 'windowsSandbox/readiness')).toBe(false)
    expect(record()).toEqual([])
    expect(marks()).toBe(0)
  })
})

it.each(COMPANY_ENGINES)('a view saved to a new own file is in the record on %s', async (engine) => {
  const command = 'pelago bot list --json > bots.json'
  await bench.run(engine, command)
  await expect.poll(() => record().map((row) => row.command)).toEqual([command])
})
