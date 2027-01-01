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
import { spawnCodexAppServerConnection } from '../codex/app-server/codex-app-server-connection'
import { CODEX_STRUCTURED_AGENT } from '../codex/structured/launch/codex-structured-agent-definition'
import { CodexStructuredSessionAdapter } from '../codex/structured/session-lifecycle/codex-structured-session-adapter'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import { StructuredAgentRegistry } from '../native-chat/agent-session-wire/providers/structured-agent-registry'
import { StructuredAgentSessionAdapterRouter } from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter-router'
import type { AgentSessionRecordStore } from '../runtime/agent-session/records/agent-session-record-store'

const ENGINE = join(__dirname, '__fixtures__', 'stand-in-engine.mjs')
export type EngineNote = { event: string; pid: number; cwd: string; id?: string; text?: string; role?: string }

export function openStandInEngines({
  folder,
  store,
  botIdOf,
  homeOf,
  serversPerEngine,
  host
}: {
  folder: string
  store: Pick<AgentSessionRecordStore, 'getRecord'>
  botIdOf: (sessionId: string) => string
  homeOf: (sessionId: string) => string
  serversPerEngine: number
  host: () => StructuredAgentSessionHost
}) {
  const engineOf = (sessionId: string, mode: 'acp' | 'app-server') => ({
    command: process.execPath,
    args: [ENGINE, mode, folder],
    cwd: homeOf(sessionId),
    env: {
      PATH: process.env.PATH ?? '',
      HOME: folder,
      STAND_IN_ROLE: botIdOf(sessionId),
      STAND_IN_SERVERS: String(serversPerEngine)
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
    onDispatchSettledLate: (settlement) => host().settleLateDispatch(settlement),
    onEvent: (event) => host().handleAdapterEvent(event)
  })
  const codex = new CodexStructuredSessionAdapter({
    resolveLaunch: async ({ identity }) => ({
      ...engineOf(identity.sessionId, 'app-server'),
      codexHome: folder,
      resumeThreadId: handleOf(identity.sessionId)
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
  const agents = new StructuredAgentRegistry([
    { definition: CODEX_STRUCTURED_AGENT, adapter: codex },
    { definition: acpStructuredAgentDefinition(spec), adapter: agy }
  ])
  const router = new StructuredAgentSessionAdapterRouter(agents, async () => {
    await Promise.all([agy.closeAll(), codex.closeAll()])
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
  return { agents, router, notes, processes }
}
