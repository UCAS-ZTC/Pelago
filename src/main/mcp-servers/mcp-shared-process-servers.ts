// Which of the host list's command servers Orca runs once on the host for every session, read
// without writing: a launch points its agent at them, the relay starts them.
import type { BotToolServer } from '../../shared/bot-tools'
import { botToolEntries, botToolsPath, readBotToolsSnapshot } from '../bots/bot-tools-file'
import {
  createIntegrationStateFileCache,
  type IntegrationStateFileCache
} from '../credentials/integration-state-file-cache'
import type { BotToolEntry } from '../bots/bot-tool-entry-extras'
import { hasToolServerVaultRefs } from '../../shared/ztc-bots/pelago-tool-server-refs'
import { mcpHostListFolder } from './mcp-host-list-folder'

/** A host list entry's id; also what names a shared server on the relay. */
export const ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/

/** A command server, as the host list keeps it. */
export type McpCommandServer = Extract<BotToolServer, { command: string }>

/** A launch's servers, and which of them are command servers Orca runs once, by name to their id. */
export type McpLaunchServers = {
  servers: BotToolServer[]
  sharedProcesses: ReadonlyMap<string, string>
}

const sharedId = ({ server, extras }: BotToolEntry): string | null =>
  !('url' in server) &&
  // With a saved key it always is: only Orca puts the key in, so no agent starts it by itself. With a folder of its
  // own too: not every agent can start a server elsewhere than where the agent works.
  (extras.sharedProcess === true || server.cwd !== undefined || hasToolServerVaultRefs(server)) &&
  typeof extras.id === 'string' &&
  ID_PATTERN.test(extras.id)
    ? extras.id
    : null

const entriesOf = async (folder: string): Promise<BotToolEntry[]> =>
  botToolEntries(await readBotToolsSnapshot(folder))

/**
 * The shared command servers in the whole list `entries`, by name to their id. An id two entries
 * hold (an edit outside Orca) names neither, so no lookup can run one entry's command for the other.
 */
export function sharedIds(entries: readonly BotToolEntry[]): Map<string, string> {
  const holders = new Map<unknown, number>()
  for (const { extras } of entries) {
    holders.set(extras.id, (holders.get(extras.id) ?? 0) + 1)
  }
  const ids = new Map<string, string>()
  for (const entry of entries) {
    const id = sharedId(entry)
    if (id && holders.get(id) === 1) {
      ids.set(entry.server.name, id)
    }
  }
  return ids
}

/** The host list's shared command servers, by name to their id. */
export async function sharedMcpProcessIds(folder: string): Promise<Map<string, string>> {
  return sharedIds(await entriesOf(folder))
}

async function readSharedServers(folder: string): Promise<ReadonlyMap<string, McpCommandServer>> {
  const entries = await entriesOf(folder)
  const byName = new Map(entries.map(({ server }) => [server.name, server]))
  const servers = new Map<string, McpCommandServer>()
  for (const [name, id] of sharedIds(entries)) {
    const server = byName.get(name)
    if (server && !('url' in server)) {
      servers.set(id, server)
    }
  }
  return servers
}

/** Every command server of the list, by id; an id two entries hold names neither. */
async function readCommandServers(folder: string): Promise<ReadonlyMap<string, McpCommandServer>> {
  const servers = new Map<string, McpCommandServer>()
  const twice = new Set<string>()
  for (const { server, extras } of await entriesOf(folder)) {
    if (typeof extras.id !== 'string' || !ID_PATTERN.test(extras.id)) {
      continue
    }
    if (servers.has(extras.id)) {
      twice.add(extras.id)
    } else if (!('url' in server)) {
      servers.set(extras.id, server)
    }
  }
  return new Map([...servers].filter(([id]) => !twice.has(id)))
}

type ServersRead = (folder?: string) => Promise<ReadonlyMap<string, McpCommandServer>>

/** Every relay request asks, so the list is read again only once its file changes. Kept for one folder, the host
 *  list's in practice: another folder's read replaces it. */
function readOncePerChange(readFromDisk: (folder: string) => Promise<ReadonlyMap<string, McpCommandServer>>): ServersRead {
  let kept: { folder: string; cache: IntegrationStateFileCache<ReadonlyMap<string, McpCommandServer>> } | null = null
  return (folder = mcpHostListFolder()) => {
    if (kept?.folder !== folder) {
      kept = {
        folder,
        cache: createIntegrationStateFileCache({
          filePath: () => botToolsPath(folder),
          readFromDisk: () => readFromDisk(folder)
        })
      }
    }
    return kept.cache.get()
  }
}

/** The host list's shared command servers, by id. */
export const sharedMcpProcessServers = readOncePerChange(readSharedServers)
export const mcpCommandServers = readOncePerChange(readCommandServers)

/** The command server with `id` while it's set to share one process; null otherwise. */
export async function sharedMcpProcessServer(
  id: string,
  folder = mcpHostListFolder()
): Promise<McpCommandServer | null> {
  return (await sharedMcpProcessServers(folder)).get(id) ?? null
}
