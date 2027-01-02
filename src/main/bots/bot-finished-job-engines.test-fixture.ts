// Engine adapters as the app runs them, over stand-in engines that are real processes.
import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { acpLaunchSpecFor } from '../acp/launch/acp-launch-registry'
import type { AcpStructuredLaunch } from '../acp/launch/acp-structured-launch-resolution'
import { createAcpAgentConnection } from '../acp/process/acp-agent-connection'
import { acpStructuredAgentDefinition } from '../acp/session/acp-structured-agent-definitions'
import { AcpStructuredSessionAdapter } from '../acp/session/acp-structured-session-adapter'
import type { EmployeeActionDesk } from '../employee-actions/employee-action'
import { codexStructuredPermissionPolicy } from '../../shared/agent-launch/permissions/codex-permission-policy'
import { spawnCodexAppServerConnection } from '../codex/app-server/codex-app-server-connection'
import { CODEX_STRUCTURED_AGENT } from '../codex/structured/launch/codex-structured-agent-definition'
import { CodexStructuredSessionAdapter } from '../codex/structured/session-lifecycle/codex-structured-session-adapter'
import type { PelagoDirectSessionAdapter } from '../pelago-direct/pelago-direct-session-adapter'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import { PELAGO_DIRECT_AGENT } from '../pelago-direct/pelago-direct-agent-definition'
import { StructuredAgentRegistry } from '../native-chat/agent-session-wire/providers/structured-agent-registry'
import { StructuredAgentSessionAdapterRouter } from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter-router'
import type { AgentSessionRecordStore } from '../runtime/agent-session/records/agent-session-record-store'

const ENGINE = join(__dirname, '__fixtures__', 'stand-in-engine.mjs')
export type EngineNote = { event: string; pid: number; cwd: string; id?: string; text?: string; role?: string; service?: string }

/** What answers the questions of the engines about their commands; without it nobody is asked. Set before the company opens. */
export const standInRules: { current: EmployeeActionDesk | null } = { current: null }

export function openStandInEngines({
  folder,
  store,
  botIdOf,
  homeOf,
  serversPerEngine,
  host,
  DirectAdapter
}: {
  folder: string
  store: Pick<AgentSessionRecordStore, 'getRecord'>
  botIdOf: (sessionId: string) => string
  homeOf: (sessionId: string) => string
  serversPerEngine: number
  host: () => StructuredAgentSessionHost
  /** Handed in by the company, which loads it after the runtime it is part of. */
  DirectAdapter: typeof PelagoDirectSessionAdapter
}) {
  const engineOf = (sessionId: string, mode: 'acp' | 'app-server') => ({
    command: process.execPath,
    args: [ENGINE, mode, folder],
    cwd: homeOf(sessionId),
    env: {
      PATH: process.env.PATH ?? '',
      HOME: folder,
      STAND_IN_ROLE: botIdOf(sessionId),
      STAND_IN_SERVERS: String(serversPerEngine),
      STAND_IN_SERVICE: store.getRecord(sessionId)?.modelFabric?.providerId ?? '',
      STAND_IN_MODEL: store.getRecord(sessionId)?.modelFabric?.modelId ?? ''
    },
    envToDelete: []
  })
  const handleOf = (sessionId: string): string | null =>
    store.getRecord(sessionId)?.providerHandleChain.at(-1)?.handle.nativeId ?? null
  const spec = { ...acpLaunchSpecFor('antigravity')!, launchGate: undefined, launchAccount: undefined, sharedServer: undefined, hostBackend: undefined }
  const acpLaunch = async (sessionId: string): Promise<AcpStructuredLaunch> => {
    const resumed = handleOf(sessionId)
    return {
      ...engineOf(sessionId, 'acp'),
      spec,
      prefixArgs: [],
      fullAccess: false,
      resume: resumed
        ? { sessionId: resumed, key: resumed, mayBeUnsaved: async () => false, lossKeys: [] }
        : null
    }
  }
  const agy = new AcpStructuredSessionAdapter({
    spec,
    dataDirectory: folder,
    resolveLaunch: ({ identity }) => acpLaunch(identity.sessionId),
    readLaunch: (identity) => acpLaunch(identity.sessionId),
    connect: createAcpAgentConnection,
    readProcessStartTime: async () => 1,
    ...(standInRules.current ? { employeeActions: standInRules.current } : {}),
    onDispatchSettledLate: (settlement) => host().settleLateDispatch(settlement),
    onInputFree: (sessionId) => host().wakeQueuedMessages(sessionId),
    onWordsUnread: (unread) => host().keepUnreadWords(unread),
    onEvent: (event) => host().handleAdapterEvent(event)
  })
  const codex = new CodexStructuredSessionAdapter({
    ...(standInRules.current ? { employeeActions: standInRules.current } : {}),
    resolveLaunch: async ({ identity }) => ({
      ...engineOf(identity.sessionId, 'app-server'),
      codexHome: folder,
      resumeThreadId: handleOf(identity.sessionId),
      ...(standInRules.current ? { permissionPolicy: codexStructuredPermissionPolicy('ask') } : {})
    }),
    openConnection: spawnCodexAppServerConnection,
    readProcessStartTime: async () => 1,
    onDispatchSettledLate: (settlement) => host().settleLateDispatch(settlement),
    onEvent: (event) => {
      if (
        event.type === 'options-reported' ||
        event.type === 'retiring' ||
        (event.type === 'ended' && 'fence' in event)
      ) {
        host().handleAdapterEvent(event)
      }
    }
  })
  // Pelago's own engine runs in this process; what its commands start are real processes all the same.
  const direct = new DirectAdapter({
    sources: {
      resolveWorkspacePath: async () => folder,
      resolveBaseEnvironment: async () => ({}),
      resolveAgentEnvironment: async () => ({}),
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a folder chat asks the store for nothing.
      store: {} as never
    },
    reads: (sessionId) => ({
      contextFloor: async () => (await host().journalReads(sessionId)).contextFloor(),
      visitItems: async (...args) => (await host().journalReads(sessionId)).visitItems(...args),
      cursor: async () => (await host().journalReads(sessionId)).cursor()
    }),
    readRecord: (sessionId) => store.getRecord(sessionId),
    readSessionActsForOwner: () => true,
    isBotHome: () => false,
    onLifecycle: (event) => host().handleAdapterEvent(event)
  })
  const acquireDirect = direct.acquire.bind(direct)
  direct.acquire = async (input) => {
    const acquired = await acquireDirect(input)
    // Nobody is there to answer a question about a command, so each one was allowed before.
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a field of the adapter's own session.
    const { sessions } = direct as unknown as { sessions: Map<string, { alwaysAllowed: Set<string> }> }
    sessions.get(input.identity.sessionId)!.alwaysAllowed.has = () => true
    return acquired
  }
  const agents = new StructuredAgentRegistry([
    { definition: CODEX_STRUCTURED_AGENT, adapter: codex },
    { definition: acpStructuredAgentDefinition(spec), adapter: agy },
    { definition: PELAGO_DIRECT_AGENT, adapter: direct }
  ])
  const router = new StructuredAgentSessionAdapterRouter(agents, async () => {
    await Promise.all([agy.closeAll(), codex.closeAll(), direct.closeAll()])
  })
  const notes = (): EngineNote[] => {
    const file = join(folder, 'engines.jsonl')
    return existsSync(file)
      ? readFileSync(file, 'utf8').trim().split('\n').map((line): EngineNote => JSON.parse(line))
      : []
  }
  /** Every process of this company that the system itself lists: engines, their wrappers and command servers. */
  const processes = async (): Promise<number> => {
    const { stdout } = await promisify(execFile)('ps', ['-axo', 'pid=,args='], { maxBuffer: 32 * 1024 * 1024 })
    return stdout.split('\n').filter((line) => line.includes(folder)).length
  }
  /** Commands that engines started: those that still wait to write their file, and those that look something up. */
  const commands = async (role: 'writer' | 'waiter'): Promise<number> => {
    const { stdout } = await promisify(execFile)('ps', ['-axo', 'pid=,args='], { maxBuffer: 32 * 1024 * 1024 })
    return stdout.split('\n').filter((line) => new RegExp(`stand-in-engine\\.mjs"? ${role}`).test(line) && !/\bsh\b -/.test(line) && line.includes(folder)).length
  }
  return { agents, router, notes, processes, writers: () => commands('writer'), waiters: () => commands('waiter') }
}
