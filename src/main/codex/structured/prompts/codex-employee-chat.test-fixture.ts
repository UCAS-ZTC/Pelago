// A chat of an employee on Codex from the wire to the record: the real adapter over a stand-in app-server that is a real
// process and really runs commands, with real files and the real company database.
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { expect } from 'vitest'
import { getAppEnvironment, setAppEnvironment } from '../../../../shared/app-lifecycle/app-environment'
import type { AgentChatPermissionChoice } from '../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { codexStructuredPermissionPolicy } from '../../../../shared/agent-launch/permissions/codex-permission-policy'
import { createCompanyBench } from '../../../employee-actions/employee-company.test-fixture'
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
type Step = {
  command: string
  /** Whether Codex asks; 'rules': its rule files decide. */
  asks?: boolean | 'rules'
  /** Typed into the command while it runs, after what it shows. */
  type?: { shown: string; stdin: string }[]
}
type Note = {
  method?: string
  params?: { items?: { content: { text: string }[] }[]; config?: Record<string, unknown> }
  answered?: string
  decision?: string
  ms?: number
}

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

export type EmployeeChatBench = Awaited<ReturnType<typeof createEmployeeChatBench>>

export async function createEmployeeChatBench() {
  const bench = await createCompanyBench()
  // The helper that starts an engine lies in the project.
  setAppEnvironment({ ...getAppEnvironment(), getAppPath: () => process.cwd() })
  const S = bench.shared
  const home = bench.homes.alice
  const codexHome = join(bench.root, 'codex-home')
  await mkdir(codexHome, { recursive: true })
  const closers: (() => Promise<void>)[] = []

  /** Alice's chat, or with `isEmployee` false the owner's own coding chat in the same folder. */
  async function openChat(
    readiness: 'notConfigured' | 'updateRequired' | 'ready' | 'unknown',
    { isEmployee = true, permissionMode }: { isEmployee?: boolean; permissionMode?: AgentChatPermissionChoice } = {}
  ) {
    const notesFile = join(bench.root, `notes-${closers.length}.jsonl`)
    const chat = <T extends { sessionId: string }>(input: T): T => ({ ...input, sessionId: 'chat-alice' })
    const desk: EmployeeActionDesk = {
      covers: (id) => isEmployee && id === HOST_TEST_SESSION,
      answer: (request) => bench.desk.answer(chat(request)),
      ended: (result) => bench.desk.ended(chat(result)),
      typed: (input) => bench.desk.typed?.(chat(input))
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
            ...(isEmployee ? { isEmployee: true as const } : {}),
            permissionPolicy: codexStructuredPermissionPolicy(permissionMode === 'full-access' ? 'full-access' : 'ask'),
            env: { PATH: process.env.PATH ?? '', HOME: bench.root, CODEX_HOME: codexHome },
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
        await rig.send(
          JSON.stringify([
            ...steps.map(({ asks = false, ...step }) => (asks === 'rules' ? step : { ...step, asks })),
            { command: `touch "${mark}"`, asks: false }
          ])
        ).result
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

  return {
    bench,
    S,
    home,
    codexHome,
    openChat,
    record,
    marks,
    older,
    close: async () => {
      for (const close of closers.splice(0).toReversed()) {
        await close()
      }
      await bench.dispose()
    }
  }
}
