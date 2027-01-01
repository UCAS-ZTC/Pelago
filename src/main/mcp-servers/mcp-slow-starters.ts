// Programs of this computer's list that take long to start. An engine of another maker would hold its turn up for one or
// give it up (Codex after ten seconds), so Pelago starts it once, keeps it running for a while and hands the engines its
// address. Pelago Direct waits in the background instead and needs none of this.
import type { BotToolServer } from '../../shared/bot-tools'
import { isPackageRunnerServer } from '../../shared/mcp-servers/mcp-package-runner'
import { companyToolStates } from '../bots/pelago-company-tools/pelago-company-tool-state'
import {
  ID_PATTERN,
  mcpCommandServers,
  sharedMcpProcessServers,
  type McpCommandServer
} from './mcp-shared-process-servers'

/** Below what Codex waits for a server of its own. */
const SLOW_START_MS = 8_000
/** After this nobody holds it any more but the chats that use it. */
const KEEP_RUNNING_MS = 30 * 60_000

type Listed = { id: string | null; server: BotToolServer }

/** The ids in `entries` of those whose last start took long. The first start of a package fetches it; later ones do not. */
export async function slowStarterIds(entries: readonly Listed[]): Promise<ReadonlySet<string>> {
  const ids = entries.flatMap(({ id, server }) =>
    id && ID_PATTERN.test(id) && !('url' in server) && !isPackageRunnerServer(server) ? [id] : []
  )
  const times = await companyToolStates().startTimesOf(ids.map((id) => ({ kind: 'tool_server', id })))
  return new Set(ids.filter((_id, index) => (times[index] ?? 0) >= SLOW_START_MS))
}

/** Ids whose address an engine has since this app runs: it stays good, also when a later start is quick. */
const givenOut = new Set<string>()

export const giveOutSlowStarter = (id: string): void => void givenOut.add(id)

/** Whether the calls of the engines to it come through Pelago. */
export const isGivenOut = (id: string | null): boolean => id !== null && givenOut.has(id)

/** The servers Pelago runs once for all, by id: those that are set to, and those that start slowly. */
export async function serversRunOnce(listFolder: string): Promise<ReadonlyMap<string, McpCommandServer>> {
  const [shared, all] = await Promise.all([sharedMcpProcessServers(listFolder), mcpCommandServers(listFolder)])
  const slow = await slowStarterIds([...all].map(([id, server]) => ({ id, server })))
  const added = [...all].filter(([id]) => !shared.has(id) && (slow.has(id) || givenOut.has(id)))
  return added.length === 0 ? shared : new Map([...shared, ...added])
}

const starting = new Map<string, Promise<boolean>>()

async function startAndKeep(id: string, server: BotToolServer, listFolder: string): Promise<boolean> {
  // Loaded when used: connecting reaches back into the modules that launch a chat.
  const { connectPelagoDirectMcpServer } = await import('../pelago-direct/pelago-direct-mcp-client')
  const { connectTimeoutOf } = await import('../pelago-direct/pelago-direct-mcp-connect-parts')
  const tool = { kind: 'tool_server' as const, id }
  companyToolStates().setStarting(tool, true)
  try {
    const handle = await connectPelagoDirectMcpServer({
      server,
      serverId: id,
      source: 'host',
      digest: '',
      hostFolder: listFolder,
      sharedProcessId: id,
      connectTimeoutMs: connectTimeoutOf(server)
    })
    setTimeout(() => void handle.close().catch(() => undefined), KEEP_RUNNING_MS).unref()
    return true
  } catch {
    // Why it failed was noted where it was started.
    return false
  } finally {
    companyToolStates().setStarting(tool, false)
  }
}

/** Starts it once for everybody who wants it; answers whether it is there now. */
export function startSlowStarter(id: string, server: BotToolServer, listFolder: string): Promise<boolean> {
  const key = `${listFolder}\0${id}`
  const running = starting.get(key)
  if (running) {
    return running
  }
  const start = startAndKeep(id, server, listFolder).finally(() => starting.delete(key))
  starting.set(key, start)
  return start
}
