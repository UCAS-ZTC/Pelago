// What an employee's commands on Codex leave in its record, with a real stand-in app-server, real files and the real
// company database: commands Codex asks about, and commands it runs without a question.
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getAppEnvironment, setAppEnvironment } from '../../../../shared/app-lifecycle/app-environment'
import { executeEmployeeFileUndo } from '../../../bots/pelago-org/pelago-employee-file-undo'
import {
  COMPANY_ENGINES,
  createCompanyBench,
  type CompanyBench
} from '../../../employee-actions/employee-company.test-fixture'
import type { EmployeeActionDesk } from '../../../employee-actions/employee-action'
import { HOST_TEST_SESSION } from '../../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { createQueuedMessageTestRig } from '../../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import type { StructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { StructuredAgentRegistry } from '../../../native-chat/agent-session-wire/providers/structured-agent-registry'
import { StructuredAgentSessionAdapterRouter } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-router'
import { spawnCodexAppServerConnection } from '../../app-server/codex-app-server-connection'
import { CODEX_STRUCTURED_AGENT } from '../launch/codex-structured-agent-definition'
import { CodexStructuredSessionAdapter } from '../session-lifecycle/codex-structured-session-adapter'

const STAND_IN = join(__dirname, '..', '..', '__fixtures__', 'codex-app-server-commands.mjs')
type Step = { command: string; asks?: boolean }
type Note = {
  method?: string
  params?: { items?: { content: { text: string }[] }[] }
  answered?: string
  decision?: string
  ms?: number
}

let bench: CompanyBench
let S: string
let home: string
let codexHome: string
const closers: (() => Promise<void>)[] = []

beforeEach(async () => {
  bench = await createCompanyBench()
  // The helper that starts an engine lies in the project.
  setAppEnvironment({ ...getAppEnvironment(), getAppPath: () => process.cwd() })
  S = bench.shared
  home = bench.homes.alice
  codexHome = join(bench.root, 'codex-home')
  await mkdir(codexHome, { recursive: true })
})
afterEach(async () => {
  for (const close of closers.splice(0).toReversed()) {
    await close()
  }
  await bench.dispose()
})

/** The adapter as on Windows, where Codex has to be asked about its sandbox. */
function asOnWindows<T>(build: () => T): T {
  const real = Object.getOwnPropertyDescriptor(process, 'platform')!
  Object.defineProperty(process, 'platform', { ...real, value: 'win32' })
  try {
    return build()
  } finally {
    Object.defineProperty(process, 'platform', real)
  }
}

/** Alice's chat, or with `isEmployee` false the owner's own coding chat in the same folder. */
async function openChat(
  readiness: 'notConfigured' | 'updateRequired' | 'ready' | 'unknown',
  { isEmployee = true } = {}
) {
  const notesFile = join(bench.root, `notes-${closers.length}.jsonl`)
  const chat = <T extends { sessionId: string }>(input: T): T => ({ ...input, sessionId: 'chat-alice' })
  const desk: EmployeeActionDesk = {
    covers: (id) => isEmployee && id === HOST_TEST_SESSION,
    answer: (request) => bench.desk.answer(chat(request)),
    ended: (result) => bench.desk.ended(chat(result))
  }
  let host: StructuredAgentSessionHost | undefined
  const adapter = asOnWindows(
    () =>
      new CodexStructuredSessionAdapter({
        resolveLaunch: async () => ({
          command: process.execPath,
          args: [STAND_IN, notesFile, readiness],
          cwd: home,
          codexHome,
          resumeThreadId: null,
          env: { PATH: process.env.PATH ?? '', HOME: bench.root },
          envToDelete: []
        }),
        employeeActions: desk,
        openConnection: spawnCodexAppServerConnection,
        readProcessStartTime: async () => 1,
        onDispatchSettledLate: (settlement) => host?.settleLateDispatch(settlement)
      })
  )
  const agents = new StructuredAgentRegistry([{ definition: CODEX_STRUCTURED_AGENT, adapter }])
  const router = new StructuredAgentSessionAdapterRouter(agents, () => adapter.closeAll())
  const rig = await createQueuedMessageTestRig({
    attach: {
      provider: 'codex',
      agent: 'codex',
      providerHandle: undefined,
      accountHome: { variable: 'CODEX_HOME', path: codexHome }
    },
    hostDeps: { agents, adapter: router }
  })
  host = rig.host
  closers.push(async () => {
    await router.closeAll()
    await rig.dispose()
  })
  const notes = (): Note[] =>
    existsSync(notesFile)
      ? readFileSync(notesFile, 'utf8').trim().split('\n').map((line): Note => JSON.parse(line))
      : []
  let turns = 0
  const work = async (...steps: Step[]): Promise<void> => {
    turns += 1
    const mark = join(bench.root, `done-${closers.length}-${turns}`)
    expect(
      await rig.send(JSON.stringify([...steps, { command: `touch "${mark}"` }])).result
    ).toMatchObject({ ok: true })
    await expect.poll(() => existsSync(mark), { timeout: 20_000 }).toBe(true)
  }
  const told = (): string[] =>
    notes()
      .filter(({ method }) => method === 'thread/inject_items')
      .map(({ params }) => params?.items?.[0]?.content[0]?.text ?? '')
  return { work, notes, told }
}

type Row = { command: string; isError?: boolean; after: Record<string, unknown> }
/** Alice's commands in the record, without the mark that ends each turn. */
const record = (): Row[] =>
  bench.store
    .listAudits(200)
    .filter(({ action, actorBotId }) => action === 'exec.shell' && actorBotId === 'alice')
    .map(({ afterJson }) => JSON.parse(afterJson ?? '{}') as Record<string, unknown>)
    .map((after) => ({ command: String(after.command), isError: after.isError === true, after }))
    .filter(({ command }) => !command.startsWith('touch "'))
    .toReversed()
const marks = (): number =>
  bench.store.listAudits(200).filter(({ afterJson }) => afterJson?.includes('touch \\"')).length

/** Files are older than a command only once the clock has gone on. */
async function older(...paths: string[]): Promise<void> {
  const born = await Promise.all(paths.map(async (path) => (await stat(path)).ctimeMs))
  await expect.poll(() => Date.now() - Math.max(...born), { timeout: 10_000 }).toBeGreaterThan(1_500)
}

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
    await chat.work({ command: `echo mine > "${bobs}"` }, { command: `echo new > "${join(S, 'new.txt')}"` })
    await expect.poll(marks).toBe(1)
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
